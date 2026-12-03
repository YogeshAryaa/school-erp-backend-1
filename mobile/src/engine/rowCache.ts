/** Remembers the rows a list screen last showed, for resources whose API has no "get one" route (detail is drawn from the list row). */
const rows = new Map<string, Map<string, any>>();
const key = (moduleKey: string, screenId: string) => `${moduleKey}/${screenId}`;
export function rememberRows(moduleKey: string, screenId: string, items: any[]): void {
  const m = rows.get(key(moduleKey, screenId)) ?? new Map<string, any>();
  for (const r of items) { const id = String(r?.id ?? r?._id ?? ''); if (id) m.set(id, r); }
  rows.set(key(moduleKey, screenId), m);
}
export const recallRow = (moduleKey: string, screenId: string, id: string): any => rows.get(key(moduleKey, screenId))?.get(id);
export const clearRowCache = (): void => rows.clear();
