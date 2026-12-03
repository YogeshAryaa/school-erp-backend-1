import React, { useEffect } from 'react';
import { useAccess } from '../auth/useAccess';
import { findModule, findScreen } from '../registry';
import { useAppNav } from '../nav/useAppNav';
import { Badge, Card, EmptyState, ListItem, Screen, T } from '../ui';
import { FormScreenHost } from './FormScreen';
import { ReportScreenHost } from './ReportScreen';
import { ResourceDetailScreen } from './ResourceDetail';
import { ResourceListScreen } from './ResourceList';
import { visibleScreens } from './visibility';

type R = { params: any };
const P = (route: R) => (route.params ?? {}) as any;

/** Route 'Screen': renders whichever kind of screen the registry says (list / report / custom / placeholder). */
export function ScreenHost({ route, navigation }: { route: R; navigation: any }) {
  const { moduleKey, screenId, params = {} } = P(route);
  const screen = findScreen(moduleKey, screenId);
  useEffect(() => { if (screen) navigation.setOptions({ title: screen.title }); }, [screen, navigation]);
  if (!screen) return <EmptyState title="Screen not found" message="This screen is not part of this version of the app." />;
  switch (screen.kind) {
    case 'resource': return <ResourceListScreen moduleKey={moduleKey} screenId={screenId} params={params} />;
    case 'report': return <ReportScreenHost moduleKey={moduleKey} screenId={screenId} params={params} />;
    case 'custom': { const C = screen.component; return <C moduleKey={moduleKey} screenId={screenId} params={params} />; }
    case 'placeholder': return <PlaceholderCard title={screen.title} reason={screen.reason} />;
    default: return null;
  }
}

export function DetailHost({ route }: { route: R }) {
  const { moduleKey, screenId, id, params = {} } = P(route);
  return <ResourceDetailScreen moduleKey={moduleKey} screenId={screenId} id={id} params={params} />;
}

export function FormHost({ route, navigation }: { route: R; navigation: any }) {
  const { moduleKey, screenId, mode, id, actionKey, params = {} } = P(route);
  const form = findScreen(moduleKey, screenId);
  useEffect(() => { navigation.setOptions({ title: mode === 'create' ? `New · ${form?.title ?? ''}` : mode === 'edit' ? 'Edit' : 'Action' }); }, [mode, form, navigation]);
  return <FormScreenHost moduleKey={moduleKey} screenId={screenId} mode={mode} id={id} actionKey={actionKey} params={params} />;
}

export function PlaceholderCard({ title, reason }: { title: string; reason: string }) {
  return (
    <Screen>
      <Card>
        <Badge text="Not available yet" tone="neutral" />
        <T variant="h2" style={{ marginTop: 10 }}>{title}</T>
        <T tone="muted" style={{ marginTop: 6 }}>{reason}</T>
      </Card>
    </Screen>
  );
}

/** Route 'Module': the menu of screens the user may open inside a module. */
export function ModuleHost({ route, navigation }: { route: R; navigation: any }) {
  const { moduleKey } = P(route);
  const mod = findModule(moduleKey);
  const access = useAccess();
  const nav = useAppNav();
  useEffect(() => { if (mod) navigation.setOptions({ title: mod.title }); }, [mod, navigation]);
  if (!mod) return <EmptyState title="Module not found" />;
  const screens = visibleScreens(mod, access).filter((s) => !s.hidden);
  return (
    <Screen>
      {mod.blurb ? <T tone="muted" style={{ marginBottom: 12 }}>{mod.blurb}</T> : null}
      {screens.length === 0 ? <EmptyState title="Nothing available" message="You don't have access to any screens in this area." /> : screens.map((s) => (
        <ListItem key={s.id} icon={s.icon ?? mod.icon} title={s.title} subtitle={s.blurb} onPress={() => nav.openScreen(moduleKey, s.id)} />
      ))}
    </Screen>
  );
}
