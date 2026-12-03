/**
 * Access to the real backend contract for tests: the extracted route table, the permission catalogue, and the Zod schemas
 * of every route. Set BACKEND_DIR to the backend's `server` folder (default ../../server, the sibling folder in the combined project). When the backend is not
 * present, `backendAvailable` is false and contract tests skip.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const BACKEND = path.resolve(process.env.BACKEND_DIR ?? path.join(__dirname, '..', '..', '..', 'server'));
export const backendAvailable = fs.existsSync(path.join(BACKEND, 'src', 'app.js'));

export type SchemaRef = { file: string; name: string; local?: boolean } | null;
export type Route = { method: string; path: string; permissions: string[]; body: SchemaRef; query: SchemaRef; inlineBody: boolean; file: string };

let routesCache: Route[] | null = null;
export function routes(): Route[] {
  if (routesCache) return routesCache;
  const cache = path.join(__dirname, '..', '..', 'scripts', '.cache', 'route-map.json');
  if (!fs.existsSync(cache)) {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    require('node:child_process').execFileSync('node', [path.join(__dirname, '..', '..', 'scripts', 'route-map.mjs')], { env: { ...process.env, BACKEND_DIR: BACKEND } });
  }
  routesCache = JSON.parse(fs.readFileSync(cache, 'utf8')) as Route[];
  return routesCache;
}

const segs = (p: string) => p.split('?')[0].split('/').filter(Boolean);

/** Finds the route for a concrete or templated path. Literal segments beat `{param}` segments. */
export function findRoute(method: string, concretePath: string): Route | undefined {
  const want = segs(concretePath);
  let best: { r: Route; score: number } | undefined;
  for (const r of routes()) {
    if (r.method !== method.toUpperCase()) continue;
    const have = segs(r.path);
    if (have.length !== want.length) continue;
    let score = 0; let ok = true;
    for (let i = 0; i < have.length; i++) {
      const isParam = have[i].startsWith('{');
      if (isParam) continue;
      if (have[i] !== want[i]) { ok = false; break; }
      score++;
    }
    if (ok && (!best || score > best.score)) best = { r, score };
  }
  return best?.r;
}

export const SAMPLE_ID = '507f1f77bcf86cd799439011';

let catalogue: Set<string> | null = null;
export async function permissionCodes(): Promise<Set<string>> {
  if (catalogue) return catalogue;
  const mod = await import(pathToFileURL(path.join(BACKEND, 'src', 'shared', 'permissions', 'catalogue.js')).href);
  catalogue = new Set<string>(mod.PERMISSION_CODES);
  return catalogue;
}

const schemaCache = new Map<string, any>();
export async function loadSchema(ref: SchemaRef): Promise<any | null> {
  if (!ref) return null;
  const key = `${ref.file}#${ref.name}`;
  if (schemaCache.has(key)) return schemaCache.get(key);
  let schema: any = null;
  try {
    const mod = await import(pathToFileURL(ref.file).href);
    schema = mod[ref.name] ?? null;
  } catch { schema = null; }
  schemaCache.set(key, schema);
  return schema;
}

/** Keys a (possibly refined/strict) Zod object accepts. */
export function schemaKeys(schema: any): string[] | null {
  let s = schema;
  for (let i = 0; i < 6 && s; i++) {
    if (s.shape) return Object.keys(typeof s.shape === 'function' ? s.shape() : s.shape);
    if (s._def?.shape) return Object.keys(typeof s._def.shape === 'function' ? s._def.shape() : s._def.shape);
    s = s._def?.schema ?? s._def?.innerType ?? null; // ZodEffects / Optional
  }
  return null;
}

export type Finding = { path: string; code: string; message: string };

/**
 * Parses `value` with the route's real schema and returns only the issues that indicate a CONTRACT mistake:
 * unknown keys, missing required keys, wrong primitive types, enum values the server does not accept.
 * Semantic rules (regexes, ranges, cross-field refinements) depend on sample data, so they are ignored.
 */
export function contractIssues(schema: any, value: unknown): Finding[] {
  const res = schema.safeParse(value);
  if (res.success) return [];
  const out: Finding[] = [];
  for (const i of res.error.issues as any[]) {
    const p = i.path.join('.');
    if (i.code === 'unrecognized_keys') out.push({ path: p, code: i.code, message: `unknown field(s): ${(i.keys ?? []).join(', ')}` });
    else if (i.code === 'invalid_type') out.push({ path: p, code: i.code, message: i.received === 'undefined' ? 'required field is missing' : `expected ${i.expected}, got ${i.received}` });
    else if (i.code === 'invalid_enum_value') out.push({ path: p, code: i.code, message: `value not accepted (expected one of: ${(i.options ?? []).join(', ')})` });
    else if (i.code === 'invalid_literal') out.push({ path: p, code: i.code, message: 'literal mismatch' });
  }
  return out;
}
