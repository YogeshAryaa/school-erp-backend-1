#!/usr/bin/env node
/**
 * Extracts the backend's real route table from its source (no server needed):
 *   { method, path, permissions[], body: {file,name}|null, query: {file,name}|null, params: ..., inline: bool, file }
 * Mount prefixes come from src/app.js, permission codes from guard(...), schemas from v({ body/query/params }).
 *
 *   node scripts/route-map.mjs [--print]    # writes scripts/.cache/route-map.json and prints coverage
 * The backend directory defaults to ../../server (override with BACKEND_DIR).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const BACKEND = path.resolve(process.env.BACKEND_DIR ?? path.join(here, '..', '..', 'server'));
const SRC = path.join(BACKEND, 'src');

const read = (f) => fs.readFileSync(f, 'utf8');

/** local name -> { file, exportName } for `import X from`, `import { A as B } from`, `import * as ns from` */
function parseImports(file, code) {
  const out = {};
  const dir = path.dirname(file);
  for (const m of code.matchAll(/import\s+([^;]+?)\s+from\s+'(\.[^']+)'/g)) {
    const target = path.resolve(dir, m[2]);
    const clause = m[1].trim();
    const star = /^\*\s+as\s+(\w+)$/.exec(clause);
    if (star) { out[star[1]] = { file: target, exportName: '*' }; continue; }
    const def = /^(\w+)\s*(?:,|$)/.exec(clause);
    if (def && !clause.startsWith('{')) out[def[1]] = { file: target, exportName: 'default' };
    const named = /\{([^}]*)\}/.exec(clause);
    if (named) {
      for (const part of named[1].split(',')) {
        const p = part.trim(); if (!p) continue;
        const [orig, alias] = p.split(/\s+as\s+/);
        out[(alias ?? orig).trim()] = { file: target, exportName: orig.trim() };
      }
    }
  }
  return out;
}

/** For one routes file: which exported router names exist, and which local identifiers refer to which router const. */
function parseRouterFile(file) {
  const code = read(file);
  const routers = new Set();            // Router() consts
  const alias = {};                     // local -> router const
  for (const m of code.matchAll(/(?:export\s+)?const\s+(\w+)\s*=\s*Router\(/g)) routers.add(m[1]);
  for (const m of code.matchAll(/const\s+(\w+)\s*=\s*(\w+)\s*;/g)) if (routers.has(m[2])) alias[m[1]] = m[2];
  for (const r of routers) alias[r] = r;
  const exportsMap = {};                // exportName -> router const
  for (const m of code.matchAll(/export\s+const\s+(\w+)\s*=\s*Router\(/g)) exportsMap[m[1]] = m[1];
  const def = /export\s+default\s+(\w+)\s*;/.exec(code);
  if (def) exportsMap.default = alias[def[1]] ?? def[1];
  for (const m of code.matchAll(/export\s*\{([^}]+)\}/g)) {
    for (const part of m[1].split(',')) { const [orig, al] = part.trim().split(/\s+as\s+/); if (alias[orig]) exportsMap[(al ?? orig).trim()] = alias[orig]; }
  }
  return { code, alias, exportsMap, imports: parseImports(file, code) };
}

function resolveSchema(info, spec, validationFileGuess) {
  // spec: "val.createBody" | "createBody" (imported) | "z.object(...)" (inline)
  if (!spec) return null;
  const dot = /^(\w+)\.(\w+)$/.exec(spec);
  if (dot) {
    const imp = info.imports[dot[1]];
    if (imp && imp.exportName === '*') return { file: imp.file.endsWith('.js') ? imp.file : `${imp.file}.js`, name: dot[2] };
    return null;
  }
  const id = /^(\w+)$/.exec(spec);
  if (id) {
    const imp = info.imports[id[1]];
    if (imp) return { file: imp.file.endsWith('.js') ? imp.file : `${imp.file}.js`, name: imp.exportName };
    return { file: validationFileGuess, name: id[1], local: true };
  }
  return null;
}

/** Pulls "body: X", "query: X", "params: X" out of the v({...}) call on a route line. */
function schemasOf(rest) {
  const grab = (key) => {
    const m = new RegExp(`${key}:\\s*([\\w.]+(?:\\([^)]*\\))?)`).exec(rest);
    return m ? m[1] : null;
  };
  const vcall = /\b(?:v|validateRequest)\(\s*(\{[^]*?\})\s*\)/.exec(rest);
  const inner = vcall ? vcall[1] : '';
  const idSpread = /\.\.\.id\b/.test(inner);
  return { body: grab('body') && new RegExp('body:').test(inner) ? (/body:\s*([\w.]+)/.exec(inner)?.[1] ?? null) : null, query: /query:\s*([\w.]+)/.exec(inner)?.[1] ?? null, params: /params:\s*([\w.]+)/.exec(inner)?.[1] ?? (idSpread ? 'idParams' : null), inlineBody: /body:\s*z\./.test(inner) };
}


/** Returns the source text of the call starting at the "(" at `openIdx`, up to its balanced ")". */
function balanced(code, openIdx) {
  let depth = 0; let q = null;
  for (let i = openIdx; i < code.length; i++) {
    const ch = code[i];
    if (q) { if (ch === '\\') i++; else if (ch === q) q = null; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { q = ch; continue; }
    if (ch === '(') depth++;
    else if (ch === ')') { depth--; if (depth === 0) return code.slice(openIdx, i + 1); }
  }
  return code.slice(openIdx);
}

/** `/:id/${path}` inside `for (const [path, x] of [['approve', ...], ...])` -> the concrete sub-paths. */
function expandTemplate(code, idx, quote, text) {
  if (quote !== '`' || !text.includes('${')) return [text];
  const v = /\$\{(\w+)\}/.exec(text)[1];
  const before = code.slice(Math.max(0, idx - 600), idx);
  const loop = [...before.matchAll(/for\s*\(const\s*\[(\w+)[^\]]*\]\s*of\s*(\[[^\n]*\])\)/g)].pop();
  if (!loop || loop[1] !== v) return [text];
  const firsts = [...loop[2].matchAll(/\[\s*'([^']+)'/g)].map((x) => x[1]);
  return firsts.length ? firsts.map((f) => text.replace(/\$\{\w+\}/, f)) : [text];
}

export function buildRouteMap() {
  const app = read(path.join(SRC, 'app.js'));
  const appImports = parseImports(path.join(SRC, 'app.js'), app);
  const mounts = [];
  for (const m of app.matchAll(/api\.use\('([^']+)'\s*,\s*([\w]+)\s*\)/g)) mounts.push({ prefix: m[1], local: m[2] });

  const routes = [];
  const parsedFiles = {};
  for (const { prefix, local } of mounts) {
    const imp = appImports[local];
    if (!imp) continue;
    const file = imp.file.endsWith('.js') ? imp.file : `${imp.file}.js`;
    if (!fs.existsSync(file)) continue;
    const info = (parsedFiles[file] ??= parseRouterFile(file));
    const routerConst = info.exportsMap[imp.exportName];
    if (!routerConst) continue;
    const validationGuess = path.join(path.dirname(file), 'validation.js');
    // all local identifiers that point at this router const
    const idents = Object.entries(info.alias).filter(([, rc]) => rc === routerConst).map(([k]) => k);
    const re = new RegExp(`^\\s*(${idents.join('|')})\\.(get|post|put|patch|delete)\\(\\s*(['\`])`, 'gm');
    for (const m of info.code.matchAll(re)) {
      const stmt = balanced(info.code, m.index + m[0].indexOf('('));
      const pm = /\(\s*(['`])([^'`]*)\1/.exec(stmt);
      if (!pm) continue;
      const rest = stmt.slice(pm[0].length);
      const perms = [...(/guard\(([^)]*)\)/.exec(rest)?.[1] ?? '').matchAll(/'([^']+)'/g)].map((x) => x[1]);
      const s2 = schemasOf(rest);
      const subs = expandTemplate(info.code, m.index, pm[1], pm[2]);
      for (const subRaw of subs) {
        const sub = subRaw === '/' ? '' : subRaw;
        const full = `${prefix}${sub}`.replace(/\/+$/, '') || '/';
        routes.push({
          method: m[2].toUpperCase(),
          path: full.replace(/:(\w+)/g, '{$1}'),
          permissions: perms,
          body: resolveSchema(info, s2.body, validationGuess),
          query: resolveSchema(info, s2.query, validationGuess),
          inlineBody: s2.inlineBody,
          file: path.relative(BACKEND, file),
        });
      }
    }
    // Routes registered through a local helper: fileRoute(router, '/:id/documents', writePermission, readPermission, ...)
    const fre = new RegExp(`fileRoute\\(\\s*(${idents.join('|')})\\s*,\\s*'([^']+)'\\s*,\\s*'([^']+)'\\s*,\\s*'([^']+)'`, 'g');
    for (const m of info.code.matchAll(fre)) {
      const full = `${prefix}${m[2]}`.replace(/:(\w+)/g, '{$1}');
      const file2 = path.relative(BACKEND, file);
      routes.push({ method: 'GET', path: full, permissions: [m[4]], body: null, query: null, inlineBody: false, file: file2 });
      routes.push({ method: 'POST', path: full, permissions: [m[3]], body: resolveSchema(info, 'val.fileBody', validationGuess), query: null, inlineBody: false, file: file2 });
    }
  }
  return routes;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const routes = buildRouteMap();
  const out = path.join(here, '.cache');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'route-map.json'), JSON.stringify(routes, null, 1));
  const oa = JSON.parse(read(path.join(BACKEND, 'docs', 'api', 'openapi.json')));
  const oaOps = new Set();
  for (const [p, ops] of Object.entries(oa.paths)) for (const m of Object.keys(ops)) if (['get', 'post', 'put', 'patch', 'delete'].includes(m)) oaOps.add(`${m.toUpperCase()} ${p.replace(/:(\w+)/g, '{$1}')}`);
  const mine = new Set(routes.map((r) => `${r.method} ${r.path}`));
  const missing = [...oaOps].filter((k) => !mine.has(k) && !k.includes('/health'));
  console.log(`routes extracted: ${routes.length}; openapi operations: ${oaOps.size}`);
  console.log(`in openapi but not extracted (${missing.length}):`, missing.slice(0, 30).join(' | '));
  const extra = [...mine].filter((k) => !oaOps.has(k));
  console.log(`extracted but not in openapi (${extra.length}):`, extra.slice(0, 30).join(' | '));
  const withBody = routes.filter((r) => r.body).length;
  const unresolved = routes.filter((r) => !r.body && ['POST', 'PUT', 'PATCH'].includes(r.method) && !r.inlineBody).length;
  console.log(`routes with resolved body schema: ${withBody}; POST/PUT/PATCH without one (body-less or unparsed): ${unresolved}`);
  if (process.argv.includes('--print')) console.log(JSON.stringify(routes.slice(0, 5), null, 1));
}
