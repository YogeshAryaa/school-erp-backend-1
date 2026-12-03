import React, { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { api, list } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import type { CustomScreenProps } from '../../engine/types';
import { formatDate, getId, humanize, isDateOnly, statusTone, todayISO } from '../../lib/format';
import { sectionLabel, withClassNames } from '../../lib/lookups';
import { useAppNav } from '../../nav/useAppNav';
import { Badge, Button, Card, Chip, ChipRow, EmptyState, ErrorBanner, ListItem, Loading, Screen, SectionTitle, T, TextField, alertError, alertInfo, confirmAsync, useAsync } from '../../ui';
import { ATTENDANCE_STATUSES, STATUS_SHORT, buildCorrectionPayload, buildMarkPayload, buildOpenSessionPayload, countMarked, unmarkedIds, type AttStatus, type Mark } from './attendancePayloads';

type SectionRow = { id?: string; _id?: string; name?: string; className?: string; classId?: string };
const useSections = () => useAsync(async () => {
  const { items } = await list('/sections', { status: 'active', limit: 100 });
  return (await withClassNames(items)) as SectionRow[];
}, []);

/** Pick a class section and a date, open (or resume) that day's register. */
export function MarkAttendanceScreen({ moduleKey }: CustomScreenProps) {
  const nav = useAppNav();
  const sections = useSections();
  const [sectionId, setSectionId] = useState('');
  const [date, setDate] = useState('');
  const [busy, setBusy] = useState(false);
  const open = async () => {
    if (!sectionId) { alertInfo('Choose a class section first'); return; }
    if (date.trim() && !isDateOnly(date.trim())) { alertInfo('Date must look like 2026-04-15'); return; }
    setBusy(true);
    try {
      const { data } = await api.post<{ session: { _id?: string; id?: string }; created: boolean }>('/attendance/sessions', buildOpenSessionPayload(sectionId, date));
      nav.openScreen(moduleKey, 'session', { sessionId: getId(data.session) });
    } catch (e) { alertError(e); } finally { setBusy(false); }
  };
  return (
    <Screen onRefresh={sections.reload} refreshing={sections.refreshing}>
      {sections.error ? <ErrorBanner error={sections.error} onRetry={sections.reload} /> : null}
      {sections.loading ? <Loading /> : (
        <View>
          <T variant="label">Class section</T>
          <ChipRow>{(sections.data ?? []).map((s) => <Chip key={getId(s)} label={sectionLabel(s)} selected={sectionId === getId(s)} onPress={() => setSectionId(getId(s))} />)}</ChipRow>
          <View style={{ height: 12 }} />
          <TextField label="Date (leave blank for today)" value={date} onChangeText={setDate} placeholder={todayISO()} keyboardType="numbers-and-punctuation" />
          <Button title="Open register" onPress={open} loading={busy} />
        </View>
      )}
    </Screen>
  );
}

type RosterRow = { studentId: string; name?: string; admissionNumber?: string; rollNumber?: number | string | null; record?: { _id?: string; id?: string; status?: AttStatus; arrivalTime?: string; remarks?: string } | null };
type Session = { _id?: string; id?: string; status?: string; date?: string; summary?: Record<string, number> };

function StatusChips({ value, onPick }: { value?: AttStatus; onPick: (s: AttStatus) => void }) {
  return <ChipRow>{ATTENDANCE_STATUSES.map((s) => <Chip key={s} label={STATUS_SHORT[s]} selected={value === s} onPress={() => onPick(s)} />)}</ChipRow>;
}

export function AttendanceSessionScreen({ params }: CustomScreenProps) {
  const { access } = useAuth();
  const id = params.sessionId;
  const state = useAsync(async () => (await api.get<{ session: Session; roster: RosterRow[] }>(`/attendance/sessions/${id}`)).data, [id]);
  const [marks, setMarks] = useState<Record<string, Mark | undefined>>({});
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fixing, setFixing] = useState<string | null>(null);
  const [fix, setFix] = useState<Mark>({ status: 'present' });
  const [reason, setReason] = useState('');

  const roster = state.data?.roster ?? [];
  const order = useMemo(() => roster.map((r) => r.studentId), [roster]);
  useEffect(() => {
    const init: Record<string, Mark | undefined> = {};
    for (const r of roster) if (r.record?.status) init[r.studentId] = { status: r.record.status, arrivalTime: r.record.arrivalTime, remarks: r.record.remarks };
    setMarks(init); setDirty(false);
  }, [state.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const status = state.data?.session?.status;
  const draft = status === 'draft';
  const setMark = (sid: string, s: AttStatus) => { setMarks((m) => ({ ...m, [sid]: { ...(m[sid] ?? {}), status: s } })); setDirty(true); };
  const allPresent = () => { setMarks((m) => { const n = { ...m }; for (const sid of order) if (!n[sid]) n[sid] = { status: 'present' }; return n; }); setDirty(true); };

  const save = async (): Promise<boolean> => {
    const body = buildMarkPayload(order, marks);
    if (!body.records.length) { alertInfo('Mark at least one student'); return false; }
    await api.put(`/attendance/sessions/${id}/records`, body); setDirty(false); return true;
  };
  const onSave = async () => { setBusy(true); try { if (await save()) { alertInfo('Saved', 'You can keep editing until you submit.'); await state.reload(); } } catch (e) { alertError(e); } finally { setBusy(false); } };
  const onSubmit = async () => {
    const missing = unmarkedIds(order, marks).length;
    if (missing) { alertInfo('Some students are not marked', `${missing} student(s) still need a status.`); return; }
    if (!(await confirmAsync('Submit attendance?', 'After submitting you can only make corrections with a reason.', 'Submit'))) return;
    setBusy(true);
    try { if (dirty) await save(); await api.post(`/attendance/sessions/${id}/submit`); await state.reload(); } catch (e) { alertError(e); } finally { setBusy(false); }
  };
  const onLock = async () => {
    if (!(await confirmAsync('Lock this register?', 'Locked registers cannot be changed by teachers.', 'Lock', true))) return;
    setBusy(true); try { await api.post(`/attendance/sessions/${id}/lock`); await state.reload(); } catch (e) { alertError(e); } finally { setBusy(false); }
  };
  const onCorrect = async (r: RosterRow) => {
    const recId = r.record?._id ?? r.record?.id;
    if (!recId) return;
    setBusy(true);
    try { await api.post(`/attendance/records/${recId}/corrections`, buildCorrectionPayload(fix, reason)); setFixing(null); setReason(''); await state.reload(); } catch (e) { alertError(e); } finally { setBusy(false); }
  };

  const s = state.data?.session;
  const total = roster.length;
  return (
    <Screen onRefresh={state.reload} refreshing={state.refreshing}>
      {state.error ? <ErrorBanner error={state.error} onRetry={state.reload} /> : null}
      {state.loading ? <Loading /> : s ? (
        <View>
          <Card>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><T bold>{formatDate(s.date)}</T><Badge text={humanize(status ?? '')} tone={statusTone(status)} /></View>
            <T variant="caption">{draft ? `${countMarked(order, marks)} of ${total} marked` : `${s.summary?.present ?? 0} present · ${s.summary?.late ?? 0} late · ${s.summary?.absent ?? 0} absent`}</T>
          </Card>
          {draft ? <View style={{ marginBottom: 8 }}><Button title="Mark all unmarked as present" variant="secondary" small onPress={allPresent} /></View> : null}
          {roster.length === 0 ? <EmptyState title="No students" message="This section has no enrolled students." /> : roster.map((r) => {
            const m = marks[r.studentId]; const canFix = !draft && access.can('attendance.correct') && status !== 'locked' && !!r.record;
            return (
              <Card key={r.studentId}>
                <T bold>{r.rollNumber ? `${r.rollNumber}. ` : ''}{r.name ?? 'Student'}</T>
                <T variant="caption">{r.admissionNumber ?? ''}</T>
                {draft ? <StatusChips value={m?.status} onPick={(st) => setMark(r.studentId, st)} /> : <View style={{ marginTop: 6 }}><Badge text={humanize(m?.status ?? 'not marked')} tone={statusTone(m?.status)} /></View>}
                {canFix && fixing !== r.studentId ? <View style={{ marginTop: 8 }}><Button title="Correct" variant="ghost" small onPress={() => { setFixing(r.studentId); setFix({ status: m?.status ?? 'present' }); setReason(''); }} /></View> : null}
                {fixing === r.studentId ? (
                  <View style={{ marginTop: 8 }}>
                    <StatusChips value={fix.status} onPick={(st) => setFix({ ...fix, status: st })} />
                    <TextField label="Reason for correction" value={reason} onChangeText={setReason} maxLength={300} />
                    <Button title="Save correction" onPress={() => onCorrect(r)} loading={busy} disabled={reason.trim().length < 5} />
                    <Button title="Cancel" variant="ghost" onPress={() => setFixing(null)} />
                  </View>
                ) : null}
              </Card>
            );
          })}
          {draft ? <View><Button title="Save" variant="secondary" onPress={onSave} loading={busy} disabled={!dirty} /><View style={{ height: 8 }} /><Button title="Submit attendance" onPress={onSubmit} loading={busy} /></View> : null}
          {status === 'submitted' && access.can('attendance.lock') ? <Button title="Lock register" variant="secondary" onPress={onLock} loading={busy} /> : null}
        </View>
      ) : null}
    </Screen>
  );
}

type SessionRow = { _id?: string; id?: string; date?: string; status?: string; summary?: Record<string, number>; sectionId?: string };
export function SessionsListScreen({ moduleKey }: CustomScreenProps) {
  const nav = useAppNav();
  const sections = useSections();
  const [sectionId, setSectionId] = useState('');
  const [statusF, setStatusF] = useState('');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<SessionRow[]>([]);
  const [more, setMore] = useState(false);
  const state = useAsync(async () => {
    const q: Record<string, unknown> = { page, limit: 20 };
    if (sectionId) q.sectionId = sectionId; if (statusF) q.status = statusF;
    const res = await list('/attendance/sessions', q);
    setRows((prev) => (page === 1 ? res.items : [...prev, ...res.items]));
    setMore(!!res.meta && page < (res.meta.totalPages ?? 0));
    return true;
  }, [page, sectionId, statusF]);
  const names = new Map((sections.data ?? []).map((s) => [getId(s), sectionLabel(s)]));
  const reset = (fn: () => void) => { fn(); setPage(1); };
  return (
    <Screen onRefresh={() => (page === 1 ? state.reload() : setPage(1))} refreshing={state.refreshing}>
      <ChipRow><Chip label="All sections" selected={!sectionId} onPress={() => reset(() => setSectionId(''))} />{(sections.data ?? []).map((s) => <Chip key={getId(s)} label={sectionLabel(s)} selected={sectionId === getId(s)} onPress={() => reset(() => setSectionId(getId(s)))} />)}</ChipRow>
      <View style={{ height: 8 }} />
      <ChipRow>{['', 'draft', 'submitted', 'locked'].map((v) => <Chip key={v || 'any'} label={v ? humanize(v) : 'Any status'} selected={statusF === v} onPress={() => reset(() => setStatusF(v))} />)}</ChipRow>
      {state.error ? <ErrorBanner error={state.error} onRetry={state.reload} /> : null}
      {rows.length === 0 && !state.loading && !state.error ? <EmptyState title="No registers" message="Nothing matches these filters." /> : null}
      {rows.map((r) => <ListItem key={getId(r)} icon="clipboard-outline" title={`${formatDate(r.date)} · ${names.get(String(r.sectionId)) ?? 'Section'}`} subtitle={r.summary ? `${r.summary.present ?? 0} present · ${r.summary.absent ?? 0} absent · ${r.summary.late ?? 0} late` : undefined} badge={r.status ? { text: humanize(r.status), tone: statusTone(r.status) } : undefined} onPress={() => nav.openScreen(moduleKey, 'session', { sessionId: getId(r) })} />)}
      {state.loading ? <Loading /> : null}
      {more && !state.loading ? <Button title="Load more" variant="secondary" onPress={() => setPage(page + 1)} /> : null}
    </Screen>
  );
}
