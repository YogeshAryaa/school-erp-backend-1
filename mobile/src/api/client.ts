/**
 * HTTP client for the School ERP API (`/api/v1`).
 *
 * Contract (see the backend's docs/FRONTEND_INTEGRATION.md):
 *  - success: `{ success: true, data, meta }`  error: `{ success: false, error: { code, message, details[] }, meta: { requestId } }`
 *  - `Authorization: Bearer <accessToken>` on every call; the token is kept in memory only.
 *  - On 401 the client calls `POST /auth/refresh` ONCE (the refresh credential is an httpOnly cookie that the phone's
 *    cookie store sends automatically, hence `credentials: 'include'`) and retries the original request.
 *  - Money-moving POSTs take an `Idempotency-Key` header.
 */
import { toQuery } from '../lib/format';

export type ApiErrorDetail = { location?: string; path?: string; message: string };
export type PageMeta = { page?: number; limit?: number; total?: number; totalPages?: number; requestId?: string; [k: string]: unknown };
export type ApiResult<T> = { data: T; meta: PageMeta };
export type Query = Record<string, unknown>;

export class ApiError extends Error {
  status: number;
  code: string;
  details: ApiErrorDetail[];
  requestId?: string;
  constructor(status: number, code: string, message: string, details: ApiErrorDetail[] = [], requestId?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }
  /** Map of dotted field path -> message, for showing errors next to form fields. */
  get fieldErrors(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const d of this.details) if (d.path && !out[d.path]) out[d.path] = d.message;
    return out;
  }
  get isNetwork() { return this.status === 0; }
  /** 409 codes that mean "someone else changed it — reload and retry". */
  get isConflict() { return this.status === 409; }
}

type FetchLike = (input: string, init?: any) => Promise<any>;

type Config = {
  baseUrl: string;
  fetchImpl: FetchLike;
  timeoutMs: number;
  onAuthLost: (() => void) | null;
};

const config: Config = {
  baseUrl: 'http://localhost:4000/api/v1',
  fetchImpl: (input, init) => (globalThis as any).fetch(input, init),
  timeoutMs: 30000,
  onAuthLost: null,
};

let accessToken: string | null = null;
let refreshing: Promise<boolean> | null = null;

export const normalizeBaseUrl = (url: string): string => url.trim().replace(/\/+$/, '');

export function configureApi(patch: Partial<Config>) {
  if (patch.baseUrl !== undefined) config.baseUrl = normalizeBaseUrl(patch.baseUrl);
  if (patch.fetchImpl) config.fetchImpl = patch.fetchImpl;
  if (patch.timeoutMs !== undefined) config.timeoutMs = patch.timeoutMs;
  if (patch.onAuthLost !== undefined) config.onAuthLost = patch.onAuthLost;
}
export const getBaseUrl = () => config.baseUrl;
export const setAccessToken = (t: string | null) => { accessToken = t; };
export const getAccessToken = () => accessToken;

/** Server-origin (scheme://host[:port]) without the /api/v1 suffix, handy for building absolute links. */
export const getServerOrigin = () => config.baseUrl.replace(/\/api\/v\d+$/, '');

/** 8-64 chars of letters, digits, `_`, `-`. Reuse the same key when retrying the SAME action. */
export function newIdempotencyKey(): string {
  const rand = () => Math.random().toString(36).slice(2, 10);
  return `m_${Date.now().toString(36)}_${rand()}${rand()}`;
}

type SendOptions = {
  query?: Query;
  body?: unknown;
  formData?: any;
  headers?: Record<string, string>;
  idempotencyKey?: string;
  auth?: boolean;
  signal?: AbortSignal;
};

function buildError(status: number, json: any, fallbackText: string): ApiError {
  const e = json?.error;
  return new ApiError(
    status,
    e?.code ?? (status === 401 ? 'UNAUTHENTICATED' : status === 403 ? 'FORBIDDEN' : status === 404 ? 'NOT_FOUND' : 'HTTP_ERROR'),
    e?.message ?? (fallbackText || `Request failed (${status}).`),
    Array.isArray(e?.details) ? e.details : [],
    json?.meta?.requestId,
  );
}

async function doFetch(method: string, path: string, o: SendOptions): Promise<any> {
  const headers: Record<string, string> = { Accept: 'application/json', ...(o.headers ?? {}) };
  if (o.auth !== false && accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (o.idempotencyKey) headers['Idempotency-Key'] = o.idempotencyKey;
  let body: any;
  if (o.formData) body = o.formData; // let the runtime set the multipart boundary
  else if (o.body !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(o.body); }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), config.timeoutMs) : null;
  if (o.signal && controller) o.signal.addEventListener?.('abort', () => controller.abort());
  try {
    return await config.fetchImpl(`${config.baseUrl}${path}${toQuery(o.query)}`, {
      method, headers, body, credentials: 'include', signal: controller?.signal,
    });
  } catch (err: any) {
    const aborted = err?.name === 'AbortError';
    throw new ApiError(0, aborted ? 'TIMEOUT' : 'NETWORK_ERROR', aborted ? 'The server took too long to respond. Try again.' : 'Cannot reach the server. Check your connection and the server address.');
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Single-flight token refresh. Resolves true when a new access token is installed. */
export function refreshSession(): Promise<boolean> {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    try {
      const res = await doFetch('POST', '/auth/refresh', { auth: false });
      const json = await safeJson(res);
      if (res.ok && json?.success && json.data?.accessToken) {
        accessToken = json.data.accessToken as string;
        return true;
      }
      return false;
    } catch {
      return false;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

async function safeJson(res: any): Promise<any> {
  try {
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

const NO_REFRESH = new Set(['/auth/login', '/auth/refresh', '/auth/forgot-password', '/auth/reset-password']);

/** Sends a request, transparently refreshing the session once on 401. Returns the raw Response. */
export async function sendRaw(method: string, path: string, o: SendOptions = {}): Promise<any> {
  let res = await doFetch(method, path, o);
  if (res.status === 401 && o.auth !== false && !NO_REFRESH.has(path)) {
    const ok = await refreshSession();
    if (!ok) {
      accessToken = null;
      config.onAuthLost?.();
      return res;
    }
    res = await doFetch(method, path, o);
  }
  return res;
}

export async function request<T = any>(method: string, path: string, o: SendOptions = {}): Promise<ApiResult<T>> {
  const res = await sendRaw(method, path, o);
  const json = await safeJson(res);
  if (!res.ok || json?.success === false) throw buildError(res.status, json, json ? '' : `Unexpected response from server (${res.status}).`);
  if (json === null) {
    if (res.status === 204) return { data: undefined as T, meta: {} };
    throw new ApiError(res.status, 'BAD_RESPONSE', 'The server returned an unreadable response.');
  }
  return { data: json.data as T, meta: (json.meta ?? {}) as PageMeta };
}

export const api = {
  get: <T = any>(path: string, query?: Query, o: SendOptions = {}) => request<T>('GET', path, { ...o, query }),
  post: <T = any>(path: string, body?: unknown, o: SendOptions = {}) => request<T>('POST', path, { ...o, body }),
  put: <T = any>(path: string, body?: unknown, o: SendOptions = {}) => request<T>('PUT', path, { ...o, body }),
  patch: <T = any>(path: string, body?: unknown, o: SendOptions = {}) => request<T>('PATCH', path, { ...o, body }),
  delete: <T = any>(path: string, body?: unknown, o: SendOptions = {}) => request<T>('DELETE', path, { ...o, body }),
  upload: <T = any>(path: string, formData: any, o: SendOptions = {}) => request<T>('POST', path, { ...o, formData }),
  uploadPut: <T = any>(path: string, formData: any, o: SendOptions = {}) => request<T>('PUT', path, { ...o, formData }),
};

/**
 * GET a collection. The API returns the array as `data` and paging in `meta`; a few endpoints wrap rows in an object
 * (`{ items: [...] }` or a single array-valued key) — both shapes are normalised to `items`.
 */
export async function list<T = any>(path: string, query?: Query): Promise<{ items: T[]; meta: PageMeta; raw: any }> {
  const { data, meta } = await api.get<any>(path, query);
  return { items: extractItems<T>(data), meta, raw: data };
}

export function extractItems<T = any>(data: any): T[] {
  if (Array.isArray(data)) return data as T[];
  if (data && typeof data === 'object') {
    if (Array.isArray(data.items)) return data.items as T[];
    const arrays = Object.values(data).filter(Array.isArray) as T[][];
    if (arrays.length === 1) return arrays[0];
  }
  return [];
}

/** Fetches a binary resource (PDF, image) with the Authorization header. Throws ApiError on failure. */
export async function fetchBinary(path: string, query?: Query): Promise<{ response: any; contentType: string; filename?: string }> {
  const res = await sendRaw('GET', path, { query, headers: { Accept: '*/*' } });
  if (!res.ok) {
    const json = await safeJson(res);
    throw buildError(res.status, json, `Download failed (${res.status}).`);
  }
  const disposition: string = res.headers?.get?.('content-disposition') ?? '';
  const m = /filename="?([^";]+)"?/i.exec(disposition);
  return { response: res, contentType: res.headers?.get?.('content-type') ?? 'application/octet-stream', filename: m?.[1] };
}
