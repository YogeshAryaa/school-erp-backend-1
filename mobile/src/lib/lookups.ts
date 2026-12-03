import { list } from '../api/client';
import { getId } from './format';

/** Small in-memory cache for reference data that rarely changes during a session (classes, sections). Cleared on sign-out via resetLookupCache(). */
let classNames: Promise<Map<string, string>> | null = null;
export const resetLookupCache = (): void => { classNames = null; resetNameCaches(); };

async function loadClassNames(): Promise<Map<string, string>> {
  const { items } = await list('/classes', { limit: 100 });
  return new Map(items.map((c: any) => [getId(c), String(c?.name ?? '')]));
}
export function getClassNames(): Promise<Map<string, string>> {
  if (!classNames) classNames = loadClassNames().catch((e) => { classNames = null; throw e; });
  return classNames;
}

/** Adds `className` to section rows so pickers can show "Class 5 · A" instead of a bare "A". */
export async function withClassNames(rows: any[]): Promise<any[]> {
  const names = await getClassNames().catch(() => new Map<string, string>());
  return rows.map((r) => ({ ...r, className: names.get(String(r?.classId ?? '')) ?? undefined }));
}
export const sectionLabel = (r: any): string => [r?.className, r?.name].filter(Boolean).join(' · ') || 'Section';

let subjectNames: Promise<Map<string, string>> | null = null;
let sectionLabels: Promise<Map<string, string>> | null = null;
export const resetNameCaches = (): void => { classNames = null; subjectNames = null; sectionLabels = null; };
export function getSubjectNames(): Promise<Map<string, string>> {
  if (!subjectNames) subjectNames = list('/subjects', { limit: 100 }).then(({ items }) => new Map<string, string>(items.map((s: any) => [getId(s), String(s?.name ?? '')]))).catch((e) => { subjectNames = null; throw e; });
  return subjectNames;
}
export function getSectionLabels(): Promise<Map<string, string>> {
  if (!sectionLabels) sectionLabels = list('/sections', { limit: 100 }).then(async ({ items }) => new Map<string, string>((await withClassNames(items)).map((s: any) => [getId(s), sectionLabel(s)]))).catch((e) => { sectionLabels = null; throw e; });
  return sectionLabels;
}
