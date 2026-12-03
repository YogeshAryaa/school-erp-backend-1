/**
 * Walks module definitions and yields every concrete API call the UI would make, with sample inputs, so contract tests
 * can check each against the backend's real routes and schemas.
 */
import type { ActionDef, Ctx, FieldDef, FormDef, ListDef, ModuleDef, ScreenDef } from '../../src/engine/types';
import { buildBody, buildQuery, initialValues } from '../../src/engine/formData';
import { SAMPLE_ID } from './backend';

/** A value that behaves like a record whose every property is a record/ID (for path builders & row mappers). */
export function deepSample(): any {
  const handler: ProxyHandler<any> = {
    get(_t, k) {
      if (k === Symbol.toPrimitive) return () => SAMPLE_ID;
      if (k === 'toString' || k === 'valueOf' || k === 'toJSON') return () => SAMPLE_ID;
      if (k === Symbol.iterator) return function* () { /* empty */ };
      if (k === 'length') return 0;
      if (typeof k === 'symbol') return undefined;
      return proxy;
    },
    apply() { return proxy; },
  };
  const proxy: any = new Proxy(function sample() {}, handler);
  return proxy;
}

export const sampleCtx = (): Ctx => ({ params: new Proxy({} as Record<string, string>, { get: (_t, k) => (typeof k === 'string' ? SAMPLE_ID : undefined) }), item: deepSample() });

const pick = (f: FieldDef): any => {
  switch (f.kind) {
    case 'text': case 'textarea': return 'Sample text';
    case 'email': return 'sample@example.com';
    case 'phone': return '+919999999999';
    case 'password': return 'Sample-pass-123';
    case 'time': return '09:00';
    case 'number': case 'integer': return String(Math.max(f.min ?? 1, 1));
    case 'money': return '100';
    case 'date': return '2026-04-01';
    case 'datetime': return '2026-04-01 09:00';
    case 'switch': return true;
    case 'select': return f.options[0]?.value ?? '';
    case 'multiselect': return f.options.slice(0, 1).map((o) => o.value);
    case 'lookup': return SAMPLE_ID;
    case 'lookupMulti': return [SAMPLE_ID];
    case 'lines': return Array.from({ length: Math.max(f.minItems ?? 1, 1) }, () => sampleValues(f.item));
    case 'file': return { uri: 'file:///x.pdf', name: 'x.pdf', type: 'application/pdf' };
  }
};

export function sampleValues(fields: FieldDef[]): Record<string, any> {
  const v: Record<string, any> = initialValues(fields);
  for (const f of fields) v[f.name] = pick(f);
  return v;
}

/** Variants of sample values where ONE select field takes each of its options (to verify every option is an accepted enum value). */
export function selectVariants(fields: FieldDef[], base: Record<string, any>): { field: string; option: string; values: Record<string, any> }[] {
  const out: { field: string; option: string; values: Record<string, any> }[] = [];
  for (const f of fields) {
    if (f.kind !== 'select') continue;
    for (const o of f.options) out.push({ field: f.name, option: o.value, values: { ...base, [f.name]: o.value } });
  }
  return out;
}

export type Call = {
  where: string;
  method: string;
  path: string;
  permission?: string;
  /** body to send (non-GET) */
  form?: FormDef;
  query?: Record<string, any>;
  filters?: FieldDef[];
  searchable?: boolean;
  unpaged?: boolean;
  multipart?: boolean;
};

const qOf = (l: ListDef, ctx: Ctx) => (typeof l.query === 'function' ? l.query(ctx) : l.query ?? {});
const pathOf = (p: string | ((c: Ctx) => string), ctx: Ctx) => (typeof p === 'function' ? p(ctx) : p);

function listCall(where: string, l: ListDef, ctx: Ctx, permission?: string): Call {
  return { where, method: 'GET', path: pathOf(l.path, ctx), permission, query: qOf(l, ctx), filters: l.filters, searchable: l.searchable, unpaged: l.unpaged };
}

function actionCall(where: string, a: ActionDef, ctx: Ctx): Call {
  return { where: `${where} action "${a.key}"`, method: a.method, path: a.path(ctx.item, ctx), permission: a.permission, form: a.form, multipart: a.form?.multipart };
}

export function* callsOf(mod: ModuleDef): Generator<Call> {
  for (const s of mod.screens) yield* screenCalls(`${mod.key}/${s.id}`, s);
}

/** Every lookup / multi-lookup in a field list (also inside `lines`): the picker fetches its choices from `source.path`. */
function* lookupCalls(where: string, fields: FieldDef[] | undefined, ctx: Ctx): Generator<Call> {
  for (const f of fields ?? []) {
    if (f.kind === 'lines') yield* lookupCalls(where, f.item, ctx);
    if (f.kind !== 'lookup' && f.kind !== 'lookupMulti') continue;
    const src = f.source;
    const query: Record<string, any> = { ...(src.query ?? {}) };
    if (!src.noLimit) query.limit = 30;
    if (src.searchParam !== false) query[src.searchParam ?? 'q'] = 'abc';
    yield { where: `${where} lookup "${f.name}"`, method: 'GET', path: typeof src.path === 'function' ? src.path(ctx) : src.path, query, unpaged: true };
  }
}

export function* screenCalls(where: string, s: ScreenDef): Generator<Call> {
  const ctx = sampleCtx();
  if (s.kind === 'resource') {
    const forms = [s.create?.form, s.detail?.edit?.form, ...(s.detail?.actions ?? []).map((a) => a.form)];
    for (const f of forms) if (f) yield* lookupCalls(where, f.fields, ctx);
    yield* lookupCalls(where, s.list.filters, ctx);
  } else if (s.kind === 'report') yield* lookupCalls(where, s.params, ctx);
  if (s.kind === 'resource') {
    yield listCall(`${where} list`, s.list, ctx, s.permission);
    if (s.create) yield { where: `${where} create`, method: s.create.method ?? 'POST', path: pathOf(s.create.path, ctx), permission: s.create.permission, form: s.create.form, multipart: s.create.form.multipart };
    const d = s.detail;
    if (d) {
      if (!d.fromList) yield { where: `${where} detail`, method: 'GET', path: d.path(SAMPLE_ID, ctx), permission: s.permission };
      if (d.edit) yield { where: `${where} edit`, method: d.edit.method ?? 'PATCH', path: d.edit.path(ctx.item, ctx), permission: d.edit.permission, form: d.edit.form, multipart: d.edit.form.multipart };
      for (const a of d.actions ?? []) yield actionCall(`${where} detail`, a, ctx);
      for (const r of d.related ?? []) yield listCall(`${where} related "${r.title}"`, r.list, ctx, r.permission);
      for (const p of d.pdf ?? []) yield { where: `${where} pdf "${p.label}"`, method: 'GET', path: p.path(ctx.item, ctx), permission: p.permission };
    }
  } else if (s.kind === 'report') {
    const params = s.params ?? [];
    yield { where: `${where} report`, method: 'GET', path: pathOf(s.path, ctx), permission: s.permission, filters: params, unpaged: true };
  }
}

/** Convenience used by contract tests: the JSON body the UI would send for a form with sample input. */
export const bodyFor = (form: FormDef, overrides: Record<string, any> = {}) => {
  const values = { ...sampleValues(form.fields), ...overrides };
  return { values, body: buildBody(form, values, deepSample()) };
};
export const queryFor = (filters: FieldDef[]) => buildQuery(filters, sampleValues(filters));
