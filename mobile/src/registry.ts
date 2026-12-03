import type { ModuleDef, ScreenDef } from './engine/types';
import { modules as admin } from './features/admin';
import { modules as people } from './features/people';
import { modules as learning } from './features/learning';
import { modules as finance } from './features/finance';
import { modules as operations } from './features/operations';
import { modules as portal } from './features/portal';
import { modules as ledger } from './features/ledger';
import { modules as fieldops } from './features/fieldops';
import { modules as roadmap } from './features/roadmap';

/**
 * Several feature groups may contribute screens to the same navigation module (e.g. `academics` = configuration screens +
 * timetable). Definitions sharing a `key` are merged: the first one's title/icon/blurb win, screens are concatenated.
 */
export function mergeModules(defs: ModuleDef[]): ModuleDef[] {
  const byKey = new Map<string, ModuleDef>();
  for (const d of defs) {
    const existing = byKey.get(d.key);
    if (!existing) { byKey.set(d.key, { ...d, screens: [...d.screens] }); continue; }
    const seen = new Set(existing.screens.map((s) => s.id));
    for (const s of d.screens) {
      if (seen.has(s.id)) throw new Error(`Duplicate screen id "${s.id}" in module "${d.key}"`);
      existing.screens.push(s);
    }
    existing.featured = existing.featured || d.featured;
  }
  return [...byKey.values()];
}

/** Feature groups, in display priority order. Tests can load a subset (FEATURES=admin,people). */
export const FEATURE_GROUPS: Record<string, ModuleDef[]> = { portal, learning, people, finance, ledger, operations, fieldops, admin, roadmap };

export const MODULES: ModuleDef[] = mergeModules(Object.values(FEATURE_GROUPS).flat());

export const findModule = (key: string): ModuleDef | undefined => MODULES.find((m) => m.key === key);
export const findScreen = (moduleKey: string, screenId: string): ScreenDef | undefined =>
  findModule(moduleKey)?.screens.find((s) => s.id === screenId);
