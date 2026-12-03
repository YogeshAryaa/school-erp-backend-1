/**
 * Contract test: every call any module definition would make is checked against the backend source of truth.
 *   - the method+path exists in the API
 *   - permission codes are real, and (when stated) are among the ones the route accepts
 *   - request bodies (create/edit/action forms) use only fields the route's Zod schema knows, include every required field,
 *     and every `select` option is an accepted enum value
 *   - list filters / report params / fixed query keys exist in the route's query schema
 *   - row/detail mappers never throw on empty or arbitrary records
 * Skips when the backend source is not available (set BACKEND_DIR).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { FEATURE_GROUPS, mergeModules } from '../../src/registry';
import { BACKEND, backendAvailable, contractIssues, findRoute, loadSchema, permissionCodes, schemaKeys } from '../helpers/backend';
import { bodyFor, callsOf, deepSample, selectVariants, sampleValues, type Call } from '../helpers/walk';
import { buildBody } from '../../src/engine/formData';

const suite = backendAvailable ? describe : describe.skip;

// FEATURES=admin,people runs the checks for just those groups (parallel workers use this to stay independent).
const wanted = (process.env.FEATURES ?? '').split(',').map((x) => x.trim()).filter(Boolean);
const MODULES = mergeModules((wanted.length ? wanted.map((g) => FEATURE_GROUPS[g] ?? []) : Object.values(FEATURE_GROUPS)).flat());
const allCalls: (Call & { module: string })[] = [];
for (const m of MODULES) for (const c of callsOf(m)) allCalls.push({ ...c, module: m.key });

suite(`registry contract (${allCalls.length} calls across ${MODULES.length} modules)`, () => {
  it('has unique module keys and screen ids', () => {
    const keys = MODULES.map((m) => m.key);
    assert.equal(new Set(keys).size, keys.length);
    for (const m of MODULES) assert.equal(new Set(m.screens.map((s) => s.id)).size, m.screens.length, `duplicate screen id in ${m.key}`);
  });

  it('module keys are real navigation modules', async () => {
    const mod = await import(pathToFileURL(path.join(BACKEND, 'src', 'shared', 'permissions', 'catalogue.js')).href);
    const valid = new Set<string>(mod.NAVIGATION_MODULES.map((m: any) => m.key));
    const synthetic = new Set(['roadmap']); // client-only modules with no backend navigation entry
    const bad = MODULES.filter((m) => !valid.has(m.key) && !synthetic.has(m.key)).map((m) => m.key);
    assert.deepEqual(bad, [], `Unknown navigation module key(s): ${bad.join(', ')}`);
  });

  it('every call targets a real route', () => {
    const missing = allCalls.filter((c) => !findRoute(c.method, c.path)).map((c) => `${c.where}: ${c.method} ${c.path}`);
    assert.deepEqual(missing, [], `Unknown endpoints:\n${missing.join('\n')}`);
  });

  it('permission codes exist and match the route guard', async () => {
    const valid = await permissionCodes();
    const problems: string[] = [];
    for (const c of allCalls) {
      if (!c.permission) continue;
      if (!valid.has(c.permission)) { problems.push(`${c.where}: "${c.permission}" is not in the permission catalogue`); continue; }
      const r = findRoute(c.method, c.path);
      // Several routes accept ANY of a list of codes; a UI gate must be one of them (or the route has no guard we could parse).
      if (r && r.permissions.length && !r.permissions.includes(c.permission)) problems.push(`${c.where}: gate "${c.permission}" is not accepted by ${c.method} ${r.path} (accepts: ${r.permissions.join(', ')})`);
    }
    assert.deepEqual(problems, [], problems.join('\n'));
  });

  it('form bodies match the backend schemas', async () => {
    const problems: string[] = [];
    const unverified: string[] = [];
    for (const c of allCalls) {
      if (!c.form) continue;
      const r = findRoute(c.method, c.path);
      if (!r) continue; // reported by the route test
      const schema = await loadSchema(r.body);
      const { values, body } = bodyFor(c.form);
      if (!schema) { if (Object.keys(body).length) unverified.push(`${c.where}: ${c.method} ${r.path} (no parsed body schema; verify by hand)`); continue; }
      // multipart bodies are validated by the service, not Zod; skip the schema check but keep the route check
      if (c.multipart) continue;
      for (const i of contractIssues(schema, body)) problems.push(`${c.where}: ${c.method} ${r.path} -> ${i.path || '(body)'}: ${i.message}`);
      for (const v of selectVariants(c.form.fields, values)) {
        const vb = buildBody(c.form, v.values, deepSample());
        for (const i of contractIssues(schema, vb)) if (i.code === 'invalid_enum_value' && i.path === v.field) problems.push(`${c.where}: select "${v.field}" option "${v.option}" -> ${i.message}`);
      }
    }
    if (unverified.length) console.log(`  [note] ${unverified.length} form(s) could not be auto-verified:\n   - ${unverified.join('\n   - ')}`);
    assert.deepEqual(problems, [], problems.join('\n'));
  });

  it('list filters, fixed queries and report params exist in the route query schema', async () => {
    const problems: string[] = [];
    for (const c of allCalls) {
      if (c.method !== 'GET') continue;
      const r = findRoute(c.method, c.path);
      if (!r || !r.query) continue;
      const schema = await loadSchema(r.query);
      const keys = schema ? schemaKeys(schema) : null;
      if (!keys) continue;
      const used = new Set<string>([...Object.keys(c.query ?? {}), ...(c.filters ?? []).map((f) => f.name)]);
      if (c.searchable) used.add('q');
      if (!c.unpaged) { /* page/limit/sort are sent by the engine; make sure the endpoint takes them */ for (const k of ['page', 'limit']) if (!keys.includes(k)) problems.push(`${c.where}: ${r.path} does not accept "${k}" (mark the list unpaged: true)`); }
      for (const k of used) if (!keys.includes(k)) problems.push(`${c.where}: ${r.path} does not accept query key "${k}" (accepts: ${keys.join(', ')})`);
    }
    assert.deepEqual(problems, [], problems.join('\n'));
  });

  it('row, detail and report mappers tolerate empty and arbitrary records', () => {
    const problems: string[] = [];
    const attempt = (where: string, fn: (rec: any) => unknown) => { for (const rec of [{}, deepSample()]) { try { fn(rec); } catch (e: any) { problems.push(`${where}: ${e.message}`); } } };
    for (const m of MODULES) for (const s of m.screens) {
      const w = `${m.key}/${s.id}`;
      if (s.kind !== 'resource') continue;
      const rowOf = (l: typeof s.list) => (rec: any) => { l.row.title(rec); l.row.subtitle?.(rec); l.row.meta?.(rec); l.row.badge?.(rec); l.row.amount?.(rec); };
      attempt(`${w} row`, rowOf(s.list));
      if (s.list.pickRows) attempt(`${w} list pickRows`, s.list.pickRows);
      const d = s.detail;
      if (d) {
        if (d.select) attempt(`${w} detail select`, d.select);
        attempt(`${w} detail header`, ((rec: any) => { d.title(rec); d.subtitle?.(rec); d.badge?.(rec); }));
        for (const sec of d.sections ?? []) for (const f of sec.fields) attempt(`${w} detail "${f.label}"`, f.value);
        for (const a of d.actions ?? []) { attempt(`${w} action "${a.key}" when`, (a.when ?? (() => true))); if (a.body) attempt(`${w} action "${a.key}" body`, a.body); }
        for (const r of d.related ?? []) attempt(`${w} related "${r.title}" row`, rowOf(r.list));
      }
    }
    assert.deepEqual(problems, [], problems.join('\n'));
  });

  it('create/edit forms prefill without throwing', () => {
    const problems: string[] = [];
    for (const m of MODULES) for (const s of m.screens) {
      if (s.kind !== 'resource') continue;
      const forms = [s.create?.form, s.detail?.edit?.form, ...(s.detail?.actions ?? []).map((a) => a.form)].filter(Boolean) as import('../../src/engine/types').FormDef[];
      for (const f of forms) { try { f.initial?.(deepSample()); sampleValues(f.fields); } catch (e: any) { problems.push(`${m.key}/${s.id} form "${f.title}": ${e.message}`); } }
    }
    assert.deepEqual(problems, [], problems.join('\n'));
  });
});
