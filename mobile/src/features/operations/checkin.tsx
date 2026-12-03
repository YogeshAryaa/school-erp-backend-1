import React, { useState } from 'react';
import { View } from 'react-native';
import { api } from '../../api/client';
import type { CustomScreenProps } from '../../engine/types';
import { formatDate, humanize } from '../../lib/format';
import { Badge, Button, Card, EmptyState, ErrorBanner, KeyValue, Loading, Screen, SectionTitle, T, alertError, useAsync } from '../../ui';

export type AttendanceRow = { _id?: string; id?: string; workDate?: string; checkInAt?: string; checkOutAt?: string | null; status?: string; lateMinutes?: number; workedMinutes?: number | null };

export const timeOf = (iso?: string | null): string => {
  if (!iso) return '—';
  const d = new Date(iso); if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
};
export const minutesText = (m?: number | null): string => (typeof m === 'number' && m >= 0 ? `${Math.floor(m / 60)}h ${m % 60}m` : '—');

/** The signed-in staff member checks in and out. The SERVER stamps the time (no client clock is sent), so it cannot be backdated from the phone. */
export function MyAttendanceScreen(_: CustomScreenProps) {
  const state = useAsync(async () => (await api.get<{ attendance: AttendanceRow[]; currentlyCheckedIn: boolean }>('/staff-attendance/mine')).data, []);
  const [busy, setBusy] = useState(false);
  const act = async (out: boolean) => {
    setBusy(true);
    try { if (out) await api.post('/staff-attendance/check-out', {}); else await api.post('/staff-attendance/check-in', {}); state.reload(); } catch (e) { alertError(e); } finally { setBusy(false); }
  };
  const rows = state.data?.attendance ?? [];
  const checkedIn = !!state.data?.currentlyCheckedIn;
  return (
    <Screen onRefresh={state.reload} refreshing={state.refreshing}>
      {state.error ? <ErrorBanner error={state.error} onRetry={state.reload} /> : null}
      {state.loading ? <Loading /> : (
        <>
          <Card>
            <T variant="h2">{checkedIn ? 'You are checked in' : 'You are not checked in'}</T>
            <T tone="muted">The time is recorded by the school server when you tap.</T>
            <View style={{ marginTop: 12 }}>
              {checkedIn ? <Button title="Check out" onPress={() => act(true)} loading={busy} variant="secondary" icon="log-out-outline" /> : <Button title="Check in" onPress={() => act(false)} loading={busy} icon="log-in-outline" />}
            </View>
          </Card>
          <SectionTitle>Recent days</SectionTitle>
          {rows.length === 0 && !state.error ? <EmptyState icon="time-outline" title="No attendance yet" message="Your check-ins will appear here." /> : rows.map((r, i) => (
            <Card key={String(r._id ?? r.id ?? i)}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}><T bold>{formatDate(r.workDate)}</T>{r.status ? <Badge text={humanize(r.status)} tone={r.status === 'absent' ? 'danger' : r.status === 'late' || r.status === 'half_day' ? 'warning' : 'success'} /> : null}</View>
              <KeyValue label="In" value={timeOf(r.checkInAt)} />
              <KeyValue label="Out" value={timeOf(r.checkOutAt)} />
              <KeyValue label="Worked" value={minutesText(r.workedMinutes)} last />
            </Card>
          ))}
        </>
      )}
    </Screen>
  );
}
