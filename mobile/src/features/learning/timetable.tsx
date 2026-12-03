import React from 'react';
import { View } from 'react-native';
import { api } from '../../api/client';
import type { CustomScreenProps } from '../../engine/types';
import { getId } from '../../lib/format';
import { getSectionLabels, getSubjectNames } from '../../lib/lookups';
import { dayName } from '../portal/payloads';
import { Card, EmptyState, ErrorBanner, Loading, Screen, SectionTitle, T, useAsync } from '../../ui';

type Entry = { dayOfWeek?: number; periodId?: string; subjectId?: string; sectionId?: string };
type Period = { _id?: string; id?: string; name?: string; order?: number; startTime?: string; endTime?: string; isBreak?: boolean };

/** A teacher's own weekly timetable (published versions only). */
export function MyTimetableScreen(_: CustomScreenProps) {
  const state = useAsync(async () => {
    const [mine, periods, subj, sec] = await Promise.all([
      api.get<{ entries: Entry[] }>('/timetable/mine'), api.get<{ periods: Period[] }>('/periods'),
      getSubjectNames().catch(() => new Map<string, string>()), getSectionLabels().catch(() => new Map<string, string>()),
    ]);
    const pById = new Map((periods.data.periods ?? []).map((p) => [getId(p), p]));
    const rows = (mine.data.entries ?? []).map((e) => ({ ...e, period: pById.get(String(e.periodId)), subject: subj.get(String(e.subjectId)), section: sec.get(String(e.sectionId)) }))
      .sort((a, b) => (a.dayOfWeek ?? 0) - (b.dayOfWeek ?? 0) || (a.period?.order ?? 0) - (b.period?.order ?? 0));
    return rows;
  }, []);
  const byDay = new Map<number, typeof state.data>();
  for (const r of state.data ?? []) { const d = r.dayOfWeek ?? 0; byDay.set(d, [...(byDay.get(d) ?? []), r] as any); }
  return (
    <Screen onRefresh={state.reload} refreshing={state.refreshing}>
      {state.error ? <ErrorBanner error={state.error} onRetry={state.reload} /> : null}
      {state.loading ? <Loading /> : (state.data ?? []).length === 0 && !state.error ? <EmptyState icon="time-outline" title="No periods assigned" message="Your published timetable is empty." /> : [...byDay.entries()].map(([d, rows]) => (
        <View key={d}>
          <SectionTitle>{dayName(d)}</SectionTitle>
          {(rows ?? []).map((r, i) => (
            <Card key={i}><T bold>{r.period?.name ?? 'Period'} · {r.period?.startTime ?? ''}–{r.period?.endTime ?? ''}</T><T tone="muted">{r.subject ?? 'Subject'} · {r.section ?? 'Section'}</T></Card>
          ))}
        </View>
      ))}
    </Screen>
  );
}
