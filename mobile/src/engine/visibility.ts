import type { Access, ModuleDef, ScreenDef } from './types';

/** A screen is shown when the user holds its read permission (or any of `anyPermission`). The server still enforces everything. */
export function screenVisible(s: ScreenDef, a: Access): boolean {
  if (s.permission && !a.can(s.permission)) return false;
  if (s.anyPermission && !a.canAny(s.anyPermission)) return false;
  return true;
}

export const visibleScreens = (m: ModuleDef, a: Access): ScreenDef[] => m.screens.filter((s) => screenVisible(s, a));

/** A module is shown when the navigation says so (or its own rule does) AND at least one of its screens is usable. */
export function moduleVisible(m: ModuleDef, a: Access): boolean {
  const navOk = m.visible ? m.visible(a) : a.hasModule(m.key);
  return navOk && visibleScreens(m, a).some((s) => !s.hidden);
}

export const visibleModules = (modules: ModuleDef[], a: Access): ModuleDef[] => modules.filter((m) => moduleVisible(m, a));
