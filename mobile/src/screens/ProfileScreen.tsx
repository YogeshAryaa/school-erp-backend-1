import React, { useState } from 'react';
import { View } from 'react-native';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { formatDateTime } from '../lib/format';
import { passwordProblem } from '../lib/validators';
import { Badge, Button, Card, ChipRow, Chip, ErrorBanner, KeyValue, Loading, Screen, SectionTitle, SwitchRow, T, TextField, alertError, alertInfo, confirmAsync, useAsync } from '../ui';

type Session = { id: string; userAgent?: string; ip?: string; lastUsedAt?: string; createdAt?: string; current?: boolean };

function ChangePassword() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(undefined);
  const submit = async () => {
    const problem = passwordProblem(next);
    if (!current || problem) { setError(new Error(problem ?? 'Enter your current password.')); return; }
    setBusy(true); setError(undefined);
    try { await api.post('/auth/change-password', { currentPassword: current, newPassword: next }); setCurrent(''); setNext(''); alertInfo('Password changed'); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  return (
    <Card>
      {error ? <ErrorBanner error={error} /> : null}
      <TextField label="Current password" value={current} onChangeText={setCurrent} secure />
      <TextField label="New password" value={next} onChangeText={setNext} secure help="At least 10 characters, with letters and digits." />
      <Button title="Change password" onPress={submit} loading={busy} />
    </Card>
  );
}

function Preferences() {
  const state = useAsync(async () => (await api.get<{ preferences: { inApp: boolean; email: boolean; sms: boolean } }>('/notifications/preferences')).data.preferences, []);
  const set = async (key: 'inApp' | 'email' | 'sms', value: boolean) => {
    const prev = state.data;
    if (prev) state.setData({ ...prev, [key]: value });
    try { const { data } = await api.put<{ preferences: typeof prev }>('/notifications/preferences', { [key]: value }); state.setData(data.preferences); } catch (e) { state.setData(prev); alertError(e); }
  };
  if (state.loading) return <Loading />;
  if (state.error) return <ErrorBanner error={state.error} onRetry={state.reload} />;
  const p = state.data;
  return (
    <Card>
      <SwitchRow label="In-app notifications" value={!!p?.inApp} onValueChange={(v) => set('inApp', v)} />
      <SwitchRow label="Email" value={!!p?.email} onValueChange={(v) => set('email', v)} />
      <SwitchRow label="SMS" value={!!p?.sms} onValueChange={(v) => set('sms', v)} help="Only sent if your school has SMS switched on." />
    </Card>
  );
}

function Sessions() {
  const { signOut } = useAuth();
  const state = useAsync(async () => (await api.get<{ sessions: Session[] }>('/auth/sessions')).data.sessions, []);
  const everywhere = async () => {
    if (!(await confirmAsync('Sign out everywhere?', 'You will be signed out on all devices, including this one.', 'Sign out all', true))) return;
    try { await api.post('/auth/logout-all'); await signOut(); } catch (e) { alertError(e); }
  };
  if (state.loading) return <Loading />;
  if (state.error) return <ErrorBanner error={state.error} onRetry={state.reload} />;
  return (
    <View>
      {(state.data ?? []).map((s) => (
        <Card key={s.id}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><T bold numberOfLines={1} style={{ flex: 1 }}>{s.userAgent?.slice(0, 48) || 'Device'}</T>{s.current ? <Badge text="This device" tone="success" /> : null}</View>
          <T variant="caption" style={{ marginTop: 4 }}>Last used {formatDateTime(s.lastUsedAt)}{s.ip ? ` · ${s.ip}` : ''}</T>
        </Card>
      ))}
      <Button title="Sign out of all devices" variant="secondary" small onPress={everywhere} />
    </View>
  );
}

export function ProfileScreen({ navigation }: { navigation: any }) {
  const { user, roles, signOut, updateUser, apiUrl } = useAuth();
  const [name, setName] = useState(user?.name ?? '');
  const [lang, setLang] = useState<string>((user?.preferredLanguage as string) ?? 'en');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<'' | 'password' | 'prefs' | 'sessions'>('');
  const dirty = name.trim() !== (user?.name ?? '') || lang !== ((user?.preferredLanguage as string) ?? 'en');

  const save = async () => {
    setBusy(true);
    try {
      const body: Record<string, string> = {};
      if (name.trim() !== user?.name) body.name = name.trim();
      if (lang !== user?.preferredLanguage) body.preferredLanguage = lang;
      const { data } = await api.patch<{ user: any }>('/auth/me', body);
      updateUser(data.user);
    } catch (e) { alertError(e); } finally { setBusy(false); }
  };

  const toggle = (k: typeof open) => setOpen(open === k ? '' : k);
  return (
    <Screen>
      <Card>
        <T variant="h2">{user?.name}</T>
        <T tone="muted">{user?.email ?? user?.username ?? ''}</T>
        <View style={{ marginTop: 8 }}><ChipRow>{roles.map((r) => <Chip key={r.key} label={r.name ?? r.key} selected />)}</ChipRow></View>
      </Card>
      <SectionTitle>Profile</SectionTitle>
      <Card>
        <TextField label="Name" value={name} onChangeText={setName} autoCapitalize="words" />
        <T variant="label" style={{ marginBottom: 6 }}>Language</T>
        <ChipRow><Chip label="English" selected={lang === 'en'} onPress={() => setLang('en')} /><Chip label="हिन्दी" selected={lang === 'hi'} onPress={() => setLang('hi')} /></ChipRow>
        {dirty ? <Button title="Save changes" onPress={save} loading={busy} /> : null}
      </Card>
      <SectionTitle>Account</SectionTitle>
      <Button title="Change password" variant="secondary" onPress={() => toggle('password')} style={{ marginBottom: 8 }} />
      {open === 'password' ? <ChangePassword /> : null}
      <Button title="Notification preferences" variant="secondary" onPress={() => toggle('prefs')} style={{ marginBottom: 8 }} />
      {open === 'prefs' ? <Preferences /> : null}
      <Button title="Active sessions" variant="secondary" onPress={() => toggle('sessions')} style={{ marginBottom: 8 }} />
      {open === 'sessions' ? <Sessions /> : null}
      <SectionTitle>App</SectionTitle>
      <KeyValue label="Server" value={apiUrl} last />
      <View style={{ marginTop: 16 }}><Button title="Sign out" variant="danger" onPress={async () => { if (await confirmAsync('Sign out?', undefined, 'Sign out', true)) await signOut(); }} /></View>
    </Screen>
  );
}
