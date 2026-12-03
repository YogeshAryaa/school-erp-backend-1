/**
 * Tiny key-value store for NON-secret app settings (server URL, school code, last identifier).
 * Backed by expo-secure-store when present; falls back to memory so the app (and unit tests) never crash.
 * Tokens are NOT stored here: the access token lives in memory only and the refresh credential is an
 * httpOnly cookie managed by the operating system's cookie store.
 */
type SecureStoreLike = {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
};

let secure: SecureStoreLike | null | undefined;
const memory = new Map<string, string>();

function load(): SecureStoreLike | null {
  if (secure !== undefined) return secure;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    secure = require('expo-secure-store') as SecureStoreLike;
  } catch {
    secure = null;
  }
  return secure;
}

export const storage = {
  async get(key: string): Promise<string | null> {
    try {
      const s = load();
      if (s) return await s.getItemAsync(key);
    } catch { /* fall through to memory */ }
    return memory.get(key) ?? null;
  },
  async set(key: string, value: string): Promise<void> {
    memory.set(key, value);
    try { await load()?.setItemAsync(key, value); } catch { /* memory copy is enough for this session */ }
  },
  async remove(key: string): Promise<void> {
    memory.delete(key);
    try { await load()?.deleteItemAsync(key); } catch { /* ignore */ }
  },
};

export const KEYS = {
  apiUrl: 'erp.apiUrl',
  schoolCode: 'erp.schoolCode',
  identifier: 'erp.identifier',
  hadSession: 'erp.hadSession',
} as const;
