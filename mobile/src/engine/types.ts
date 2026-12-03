/**
 * Declarative description of a module. The engine (ResourceList / ResourceDetail / FormScreen / ReportScreen) renders
 * these, so most back-office modules are just data. Anything that needs bespoke UI is a `custom` screen.
 *
 * Rules every definition MUST follow (the backend rejects unknown fields with 400 — every body is a strict Zod schema):
 *  - send ONLY the fields the endpoint's validation.js lists; optional empty fields are dropped automatically
 *  - money is integer PAISE (use field kind 'money': the user types rupees, the engine submits paise)
 *  - date-only fields are YYYY-MM-DD ('date'), instants are ISO-8601 ('datetime')
 *  - `permission` strings are real codes from server/src/shared/permissions/catalogue.js
 */
import type { ComponentType } from 'react';
import type { Tone } from '../lib/format';

export type IconName = string; // an @expo/vector-icons Ionicons name, e.g. 'people-outline'

/** Runtime context passed to path builders: navigation params (e.g. a child id) and, for related lists/actions, the loaded record. */
export type Ctx = { params: Record<string, string>; item?: any };

export type Option = { value: string; label: string };

export type LookupSource = {
  /** GET collection endpoint, e.g. '/classes'. */
  path: string | ((ctx: Ctx) => string);
  query?: Record<string, string | number | boolean | undefined>;
  /** default: row.id ?? row._id */
  value?: (row: any) => string;
  label: (row: any) => string;
  /** query-string key used for server-side search; default 'q'. Set false to disable searching. */
  searchParam?: string | false;
  /** search-only endpoints: nothing is fetched until the typed text has at least this many characters */
  minSearch?: number;
  /** do not send `limit` (for strict search-only endpoints) */
  noLimit?: boolean;
  /** adds derived fields to the fetched rows before `label`/`value` run (e.g. class names for sections) */
  enrich?: (rows: any[]) => Promise<any[]>;
};

type FieldBase = {
  /** Body/query key. Use dots for nested objects ('address.city'). */
  name: string;
  label: string;
  required?: boolean;
  help?: string;
  placeholder?: string;
  /** Hide the field unless this returns true (receives all current values). */
  showWhen?: (values: Record<string, any>) => boolean;
};

export type FieldDef =
  | (FieldBase & { kind: 'text' | 'textarea' | 'email' | 'phone' | 'password' | 'time'; maxLength?: number; minLength?: number; /** regular-expression source the value must match */ pattern?: string; patternMessage?: string; default?: string })
  | (FieldBase & { kind: 'number' | 'integer'; min?: number; max?: number; default?: number })
  /** User types rupees; the engine submits integer paise. */
  | (FieldBase & { kind: 'money'; allowNegative?: boolean; default?: number })
  | (FieldBase & { kind: 'date' | 'datetime'; default?: string | 'today' })
  | (FieldBase & { kind: 'switch'; default?: boolean })
  | (FieldBase & { kind: 'select'; options: Option[]; default?: string })
  | (FieldBase & { kind: 'multiselect'; options: Option[]; default?: string[] })
  | (FieldBase & { kind: 'lookup'; source: LookupSource; default?: string })
  | (FieldBase & { kind: 'lookupMulti'; source: LookupSource })
  /** Repeating group, submitted as an array of objects (voucher lines, PO lines, checklist rows ...). */
  | (FieldBase & { kind: 'lines'; item: FieldDef[]; minItems?: number; itemLabel?: string })
  /** A file picked from the device, for multipart endpoints (see FormDef.multipart). */
  | (FieldBase & { kind: 'file'; accept?: 'image' | 'pdf' | 'any' });

export type FormDef = {
  title: string;
  fields: FieldDef[];
  submitLabel?: string;
  /** Edit/action forms: initial values from the loaded record. */
  initial?: (item: any) => Record<string, any>;
  /**
   * Final shaping of the body after the engine's default coercion (empties dropped, money -> paise, numbers parsed).
   * Use it to nest/rename values to match the endpoint exactly.
   */
  toBody?: (values: Record<string, any>, item?: any) => any;
  /** Send as multipart/form-data (file uploads). Text values become form fields; the 'file' field is attached by its `name`. */
  multipart?: boolean;
  /** A line of live feedback shown under the fields while the person types (e.g. running totals). Must not throw on partial values. */
  liveNote?: (values: Record<string, any>) => { text: string; tone?: 'neutral' | 'success' | 'danger' } | undefined;
  /** Checked on submit after field validation; a returned message stops the submit and is shown to the person. */
  check?: (values: Record<string, any>) => string | undefined;
};

export type Badge = { text: string; tone?: Tone };

export type RowDef = {
  title: (r: any) => string;
  subtitle?: (r: any) => string | undefined;
  /** small grey line under the subtitle */
  meta?: (r: any) => string | undefined;
  badge?: (r: any) => Badge | undefined;
  /** integer paise shown right-aligned */
  amount?: (r: any) => number | undefined;
};

export type ListDef = {
  path: string | ((ctx: Ctx) => string);
  /** fixed query params */
  query?: Record<string, string | number | boolean | undefined> | ((ctx: Ctx) => Record<string, any>);
  /** user-adjustable filters, mapped 1:1 to query-string keys (the server rejects unknown keys!) */
  filters?: FieldDef[];
  /** show a search box that sends ?q= (only if the endpoint's query schema allows `q`) */
  searchable?: boolean;
  row: RowDef;
  /** the endpoint returns the whole list at once (no page/limit params) */
  unpaged?: boolean;
  /** pick the array out of `data` when it is nested in a way extractItems() can't guess */
  select?: (data: any) => any[];
  /** for responses holding several arrays (e.g. `{ assigned, claimable }`): build the rows from the whole `data` */
  pickRows?: (data: any) => any[];
  emptyText?: string;
  /** adds derived fields to each loaded page of rows (e.g. names for ids the API returns bare). Must not throw; failures should leave rows unchanged. */
  enrich?: (rows: any[]) => Promise<any[]>;
};

export type DetailField = {
  label: string;
  value: (d: any) => any;
  /** how to render value; default 'text'. 'money' expects paise. */
  format?: 'text' | 'money' | 'date' | 'datetime' | 'status' | 'list' | 'bool';
};
export type DetailSection = { title?: string; fields: DetailField[] };

export type ActionDef = {
  key: string;
  label: string;
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: (item: any, ctx: Ctx) => string;
  /** show only in matching states (e.g. d => d.status === 'submitted') */
  when?: (item: any) => boolean;
  /** hide unless the user holds this permission code */
  permission?: string;
  tone?: 'primary' | 'secondary' | 'danger';
  confirm?: string;
  /** collects the body; omit for body-less actions */
  form?: FormDef;
  /** static body for form-less actions */
  body?: (item: any) => any;
  /** add an Idempotency-Key header (money-moving POSTs) */
  idempotent?: boolean;
  /** after success: 'reload' (default), 'back' (leave the screen, e.g. after delete) */
  after?: 'reload' | 'back';
  successText?: string;
};

export type RelatedList = { title: string; list: ListDef; permission?: string };

export type PdfLink = { label: string; path: (d: any, ctx: Ctx) => string; filename: (d: any) => string; permission?: string };

export type DetailDef = {
  path: (id: string, ctx: Ctx) => string;
  /** The API has no "get one" route: draw the detail from the row the list showed (path is ignored). After an action the app returns to the list, which reloads. */
  fromList?: boolean;
  /** unwrap when the record sits under a key (e.g. data.invoice) */
  select?: (data: any) => any;
  title: (d: any) => string;
  subtitle?: (d: any) => string | undefined;
  badge?: (d: any) => Badge | undefined;
  /** omit to auto-render every field of the record */
  sections?: DetailSection[];
  actions?: ActionDef[];
  related?: RelatedList[];
  pdf?: PdfLink[];
  /** PATCH (or other) edit form */
  edit?: { form: FormDef; method?: 'PATCH' | 'PUT'; path: (item: any, ctx: Ctx) => string; permission?: string; /** show the Edit button only for matching records (e.g. drafts) */ when?: (item: any) => boolean };
};

export type CreateDef = {
  form: FormDef;
  path: string | ((ctx: Ctx) => string);
  method?: 'POST' | 'PUT';
  permission?: string;
  idempotent?: boolean;
  label?: string;
};

type ScreenBase = {
  /** unique within the module */
  id: string;
  title: string;
  icon?: IconName;
  /** one-line help under the title in the module menu */
  blurb?: string;
  /** hide unless the user holds this permission code (use the READ code) */
  permission?: string;
  /** hide unless the user holds ANY of these */
  anyPermission?: string[];
  /** not listed in the module menu; reached only by navigation (e.g. a child's attendance, opened from the child hub) */
  hidden?: boolean;
};

export type ResourceScreen = ScreenBase & { kind: 'resource'; list: ListDef; detail?: DetailDef; create?: CreateDef };

export type ReportColumn = { label: string; value: (r: any) => any; format?: 'text' | 'money' | 'date' | 'datetime' | 'status' | 'number' };
export type ReportDef = ScreenBase & {
  kind: 'report';
  path: string | ((ctx: Ctx) => string);
  /** inputs sent as query params */
  params?: FieldDef[];
  /** headline numbers */
  summary?: (data: any) => { label: string; value: any; format?: 'text' | 'money' | 'number' }[];
  tables?: { title: string; rows: (data: any) => any[]; columns: ReportColumn[] }[];
  /** notice shown above results, e.g. "Format checked only — confirm on the official portal" */
  note?: string;
  /** ask for params before the first load (default true when params exist) */
  manual?: boolean;
};

/** Bespoke React screen. Receives navigation params. Use useAppNav() to open other screens. */
export type CustomScreen = ScreenBase & { kind: 'custom'; component: ComponentType<CustomScreenProps> };
export type CustomScreenProps = { moduleKey: string; screenId: string; params: Record<string, string> };

/** Capability the backend does not have yet. Rendered as a clearly-labelled "Not available yet" card, never calling an API. */
export type PlaceholderScreen = ScreenBase & { kind: 'placeholder'; reason: string };

export type ScreenDef = ResourceScreen | ReportDef | CustomScreen | PlaceholderScreen;

export type Access = {
  can: (code: string) => boolean;
  canAny: (codes: string[]) => boolean;
  hasModule: (key: string) => boolean;
  roles: string[];
};

export type ModuleDef = {
  /** Navigation module key from /auth/me/navigation (administration, academics, fees, parentPortal ...). */
  key: string;
  title: string;
  icon: IconName;
  blurb?: string;
  /** shown on Home as a quick tile (role dashboards pick the first few) */
  featured?: boolean;
  /** Extra visibility rule. Default: the user's navigation contains `key`. */
  visible?: (a: Access) => boolean;
  screens: ScreenDef[];
};

/** Utility: build a select Option[] from a list of string values with humanised labels. */
export const opts = (values: string[], labels: Record<string, string> = {}): Option[] =>
  values.map((v) => ({ value: v, label: labels[v] ?? (v.charAt(0).toUpperCase() + v.slice(1).replace(/[_-]+/g, ' ')) }));
