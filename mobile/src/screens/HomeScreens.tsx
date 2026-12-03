import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { visibleModules } from '../engine/visibility';
import { formatDateTime } from '../lib/format';
import { useAppNav } from '../nav/useAppNav';
import { MODULES } from '../registry';
import { Badge, Button, Card, EmptyState, ErrorBanner, ListItem, Loading, Screen, SectionTitle, T, alertError, useAsync, useTheme } from '../ui';
import { radius, space } from '../ui/theme';

/** The AI Assistant is intentionally visible but disabled: no input, no requests, exact status text. */
export function AiAssistantCard() {
  const { c } = useTheme();
  const { capabilities } = useAuth();
  if (capabilities && capabilities.aiAssistant && capabilities.aiAssistant.visible === false) return null;
  return (
    <View accessible accessibilityLabel="AI Assistant, coming soon, not available" style={{ opacity: 0.6, backgroundColor: c.surface, borderRadius: radius.md, borderWidth: 1, borderStyle: 'dashed', borderColor: c.line, padding: space.lg, flexDirection: 'row', alignItems: 'center', marginBottom: space.md }}>
      <Ionicons name="sparkles-outline" size={22} color={c.muted} />
      <View style={{ flex: 1, marginLeft: 12 }}>
        <Text style={{ color: c.ink, fontWeight: '600', fontSize: 15.5 }}>AI Assistant</Text>
      </View>
      <Badge text="COMING SOON" />
    </View>
  );
}

function Tile({ icon, title, onPress }: { icon: string; title: string; onPress: () => void }) {
  const { c } = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={title} onPress={onPress} style={({ pressed }: { pressed: boolean }) => ({ width: '48%', backgroundColor: c.surface, borderRadius: radius.md, borderWidth: 1, borderColor: c.line, padding: space.lg, marginBottom: space.md, opacity: pressed ? 0.85 : 1 })}>
      <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: c.primarySoft, alignItems: 'center', justifyContent: 'center', marginBottom: 10 }}>
        <Ionicons name={icon as any} size={22} color={c.primary} />
      </View>
      <Text numberOfLines={2} style={{ color: c.ink, fontWeight: '600', fontSize: 15 }}>{title}</Text>
    </Pressable>
  );
}

export function HomeScreen({ navigation }: { navigation: any }) {
  const { user, roles, access } = useAuth();
  const nav = useAppNav();
  const mods = visibleModules(MODULES, access);
  const featured = mods.filter((m) => m.featured);
  const tiles = (featured.length ? featured : mods).slice(0, 6);
  const unread = useAsync(async () => (await api.get<{ unreadCount: number }>('/notifications', { limit: 1 })).data?.unreadCount ?? 0, []);

  return (
    <Screen onRefresh={unread.reload} refreshing={unread.refreshing}>
      <T variant="title">Hello, {user?.name?.split(' ')[0] ?? 'there'}</T>
      <T tone="muted" style={{ marginTop: 2, marginBottom: 14 }}>{roles.map((r) => r.name ?? r.key).join(' · ') || 'Welcome'}</T>
      {unread.data ? (
        <Card onPress={() => navigation.navigate('Alerts')}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Ionicons name="notifications-outline" size={22} color="#0E7C66" />
            <T style={{ marginLeft: 10, flex: 1 }} bold>{unread.data} unread notification{unread.data === 1 ? '' : 's'}</T>
            <Ionicons name="chevron-forward" size={18} color="#8899AA" />
          </View>
        </Card>
      ) : null}
      {mods.length === 0 ? <EmptyState title="No modules yet" message="Your account doesn't have access to any areas. Ask your school administrator." /> : (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' }}>
          {tiles.map((m) => <Tile key={m.key} icon={m.icon} title={m.title} onPress={() => nav.openModule(m.key)} />)}
        </View>
      )}
      {mods.length > tiles.length ? <Button title="See all modules" variant="secondary" onPress={() => navigation.navigate('Modules')} /> : null}
      <SectionTitle>Coming later</SectionTitle>
      <AiAssistantCard />
    </Screen>
  );
}

export function ModulesScreen() {
  const { access } = useAuth();
  const nav = useAppNav();
  const mods = visibleModules(MODULES, access);
  return (
    <Screen>
      {mods.length === 0 ? <EmptyState title="No modules available" message="Your account has no assigned areas yet." /> : mods.map((m) => (
        <ListItem key={m.key} icon={m.icon} title={m.title} subtitle={m.blurb} onPress={() => nav.openModule(m.key)} />
      ))}
      <SectionTitle>Coming later</SectionTitle>
      <AiAssistantCard />
    </Screen>
  );
}

type Note = { id: string; title: string; body?: string; readAt?: string | null; createdAt?: string; type?: string };

export function NotificationsScreen() {
  const state = useAsync(async () => {
    const { data } = await api.get<{ notifications: Note[]; unreadCount: number }>('/notifications', { limit: 50 });
    return data;
  }, []);
  const mark = async (n: Note) => {
    if (n.readAt) return;
    try { await api.post(`/notifications/${n.id}/read`); await state.reload(); } catch (e) { alertError(e); }
  };
  const markAll = async () => { try { await api.post('/notifications/read-all'); await state.reload(); } catch (e) { alertError(e); } };
  const items = state.data?.notifications ?? [];
  return (
    <Screen onRefresh={state.reload} refreshing={state.refreshing}>
      {state.error ? <ErrorBanner error={state.error} onRetry={state.reload} /> : null}
      {state.loading ? <Loading /> : (
        <View>
          {state.data?.unreadCount ? <View style={{ marginBottom: 12 }}><Button title={`Mark all as read (${state.data.unreadCount})`} variant="secondary" small onPress={markAll} /></View> : null}
          {items.length === 0 && !state.error ? <EmptyState icon="notifications-off-outline" title="No notifications" message="You're all caught up." /> : items.map((n) => (
            <ListItem key={n.id} title={n.title} subtitle={n.body} meta={formatDateTime(n.createdAt)} badge={n.readAt ? undefined : { text: 'New', tone: 'info' }} onPress={() => mark(n)} />
          ))}
        </View>
      )}
    </Screen>
  );
}
