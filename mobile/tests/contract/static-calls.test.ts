/**
 * Static scan of the hand-written screens: every `api.<verb>('/path')`, `list('/path')`, `downloadAndShare('/path')` and
 * `fetchBinary('/path')` found in src/** must be a real route (method-aware). Template placeholders `${...}` become sample ids.
 * Only literal/template paths can be checked; build dynamic paths with a template string so they stay checkable.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { backendAvailable, findRoute, permissionCodes, SAMPLE_ID } from '../helpers/backend';

const SRC = path.join(__dirname, '..', '..', 'src');
const files: string[] = [];
(function walk(d: string) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.(ts|tsx)$/.test(e.name)) files.push(p); } })(SRC);

const wanted = (process.env.FEATURES ?? '').split(',').map((x) => x.trim()).filter(Boolean);
const inScope = (f: string) => !wanted.length || wanted.some((g) => f.includes(`${path.sep}features${path.sep}${g}${path.sep}`)) ;

const VERB = /\b(?:api\.(get|post|put|patch|delete|upload|uploadPut)|(list)|(downloadAndShare)|(fetchBinary))\s*(?:<[^>(]*>)?\(\s*([`'"])(\/[^`'"]*)\5/g;
const METHOD: Record<string, string> = { get: 'GET', post: 'POST', put: 'PUT', patch: 'PATCH', delete: 'DELETE', upload: 'POST', uploadPut: 'PUT' };

const suite = backendAvailable ? describe : describe.skip;
suite('hand-written API calls match real routes', () => {
  it('every literal api call targets an existing route', () => {
    const bad: string[] = [];
    let checked = 0;
    for (const f of files) {
      if (!inScope(f) || f.includes(`${path.sep}engine${path.sep}`)) continue;
      const code = fs.readFileSync(f, 'utf8');
      for (const m of code.matchAll(VERB)) {
        const method = m[1] ? METHOD[m[1]] : 'GET';
        const p = m[6].replace(/\$\{[^}]*\}/g, SAMPLE_ID).split('?')[0];
        checked++;
        if (!findRoute(method, p)) bad.push(`${path.relative(SRC, f)}: ${method} ${m[6]}`);
      }
    }
    assert.deepEqual(bad, [], `Unknown endpoints (${bad.length}):\n${bad.join('\n')}`);
    console.log(`  [note] ${checked} direct API call(s) verified`);
  });

  it('permission codes referenced in hand-written screens are real', async () => {
    const valid = await permissionCodes();
    const bad: string[] = [];
    for (const f of files) {
      if (!inScope(f)) continue;
      const code = fs.readFileSync(f, 'utf8');
      for (const m of code.matchAll(/\b(?:can|canAny)\(\s*\[?\s*((?:'[^']+'\s*,?\s*)+)\]?\s*\)/g)) {
        for (const c of m[1].matchAll(/'([^']+)'/g)) if (!valid.has(c[1])) bad.push(`${path.relative(SRC, f)}: "${c[1]}"`);
      }
    }
    assert.deepEqual(bad, [], bad.join('\n'));
  });
});
