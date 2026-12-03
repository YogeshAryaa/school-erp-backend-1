import React, { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { api, list } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import type { CustomScreenProps } from '../../engine/types';
import { downloadAndShare } from '../../lib/files';
import { formatDate, getId, humanize, statusTone } from '../../lib/format';
import { getSectionLabels, getSubjectNames } from '../../lib/lookups';
import { useAppNav } from '../../nav/useAppNav';
import { Badge, Button, Card, Chip, ChipRow, EmptyState, ErrorBanner, KeyValue, ListItem, Loading, Screen, SectionTitle, T, TextField, alertError, alertInfo, confirmAsync, useAsync } from '../../ui';
import { MARK_STATUSES, buildDecisionPayload, buildMarksPayload, buildResultCorrection, buildReviewPayload, marksProblem, type MarkEntry, type MarkStatus } from './examPayloads';

type Paper = { _id?: string; id?: string; examId?: string; sectionId?: string; subjectId?: string; maxMarks?: number; passMarks?: number; examDate?: string; status?: string; reviewNote?: string };
const names = () => Promise.all([getSubjectNames().catch(() => new Map<string, string>()), getSectionLabels().catch(() => new Map<string, string>())]);

export function PapersScreen({ moduleKey }: CustomScreenProps) {
  const nav = useAppNav();
  const { access } = useAuth();
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<Paper[]>([]);
  const [more, setMore] = useState(false);
  const [maps, setMaps] = useState<[Map<string, string>, Map<string, string>]>([new Map(), new Map()]);
  const state = useAsync(async () => {
    const [m, res] = await Promise.all([names(), list('/exam-subjects', { page, limit: 20, ...(status ? { status } : {}) })]);
    setMaps(m);
    setRows((prev) => (page === 1 ? res.items : [...prev, ...res.items]));
    setMore(!!res.meta && page < (res.meta.totalPages ?? 0));
    return true;
  }, [page, status]);
  const filters = access.can('marks.review') ? ['', 'draft', 'submitted', 'approved'] : ['', 'draft', 'submitted'];
  return (
    <Screen onRefresh={() => (page === 1 ? state.reload() : setPage(1))} refreshing={state.refreshing}>
      <ChipRow>{filters.map((v) => <Chip key={v || 'all'} label={v ? humanize(v) : 'All'} selected={status === v} onPress={() => { setStatus(v); setPage(1); }} />)}</ChipRow>
      {state.error ? <ErrorBanner error={state.error} onRetry={state.reload} /> : null}
      {rows.length === 0 && !state.loading && !state.error ? <EmptyState title="No exam papers" message="Papers appear once an exam has a schedule." /> : null}
      {rows.map((p) => (
        <ListItem key={getId(p)} icon="document-text-outline" title={`${maps[0].get(String(p.subjectId)) || 'Subject'} · ${maps[1].get(String(p.sectionId)) || 'Section'}`} subtitle={`${formatDate(p.examDate)} · out of ${p.maxMarks ?? '—'}`} badge={p.status ? { text: humanize(p.status), tone: statusTone(p.status) } : undefined} onPress={() => nav.openScreen(moduleKey, 'marks', { paperId: getId(p) })} />
      ))}
      {state.loading ? <Loading /> : null}
      {more && !state.loading ? <Button title="Load more" variant="secondary" onPress={() => setPage(page + 1)} /> : null}
    </Screen>
  );
}

type MarkRow = { studentId: string; name?: string; admissionNumber?: string; mark?: { status?: MarkStatus; marks?: number | null } | null };

export function MarksEntryScreen({ params }: CustomScreenProps) {
  const { access } = useAuth();
  const id = params.paperId;
  const state = useAsync(async () => (await api.get<{ paper: Paper; roster: MarkRow[] }>(`/exam-subjects/${id}/marks`)).data, [id]);
  const [entries, setEntries] = useState<Record<string, MarkEntry | undefined>>({});
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [label, setLabel] = useState('');
  const roster = state.data?.roster ?? [];
  const paper = state.data?.paper;
  const order = useMemo(() => roster.map((r) => r.studentId), [roster]);
  const max = paper?.maxMarks ?? 0;
  useEffect(() => {
    const init: Record<string, MarkEntry | undefined> = {};
    for (const r of roster) if (r.mark?.status) init[r.studentId] = { status: r.mark.status, marks: r.mark.marks === null || r.mark.marks === undefined ? '' : String(r.mark.marks) };
    setEntries(init); setDirty(false);
  }, [state.data]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { names().then(([s, sec]) => setLabel(`${s.get(String(paper?.subjectId)) ?? 'Paper'} · ${sec.get(String(paper?.sectionId)) ?? ''}`)); }, [paper?.subjectId, paper?.sectionId]);

  const draft = paper?.status === 'draft';
  const set = (sid: string, patch: Partial<MarkEntry>) => { setEntries((e) => ({ ...e, [sid]: { status: 'present', ...(e[sid] ?? {}), ...patch } })); setDirty(true); };
  const problems = order.map((sid) => ({ sid, p: marksProblem(entries[sid], max) })).filter((x) => x.p);

  const save = async () => { await api.put(`/exam-subjects/${id}/marks`, buildMarksPayload(order, entries)); setDirty(false); };
  const onSave = async () => {
    const bad = problems.filter((x) => x.p !== 'Not marked'); if (bad.length) { alertInfo('Check the marks', `${bad.length} entr${bad.length === 1 ? 'y needs' : 'ies need'} attention.`); return; }
    setBusy(true); try { await save(); alertInfo('Saved'); await state.reload(); } catch (e) { alertError(e); } finally { setBusy(false); }
  };
  const onSubmit = async () => {
    if (problems.length) { alertInfo('Not ready', 'Every student needs a valid entry before you submit.'); return; }
    if (!(await confirmAsync('Submit marks?', 'Submitted marks are locked until a reviewer returns them.', 'Submit'))) return;
    setBusy(true); try { if (dirty) await save(); await api.post(`/exam-subjects/${id}/submit-marks`); await state.reload(); } catch (e) { alertError(e); } finally { setBusy(false); }
  };
  const review = async (decision: 'approve' | 'return') => {
    if (decision === 'return' && note.trim().length < 3) { alertInfo('Add a note', 'Tell the teacher what to fix (at least 3 characters).'); return; }
    setBusy(true); try { await api.post(`/exam-subjects/${id}/review`, buildReviewPayload(decision, note)); setNote(''); await state.reload(); } catch (e) { alertError(e); } finally { setBusy(false); }
  };

  return (
    <Screen onRefresh={state.reload} refreshing={state.refreshing}>
      {state.error ? <ErrorBanner error={state.error} onRetry={state.reload} /> : null}
      {state.loading ? <Loading /> : paper ? (
        <View>
          <Card>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><T bold style={{ flex: 1 }}>{label}</T><Badge text={humanize(paper.status ?? '')} tone={statusTone(paper.status)} /></View>
            <T variant="caption">{formatDate(paper.examDate)} · out of {max} · pass {paper.passMarks ?? '—'}</T>
            {paper.reviewNote ? <KeyValue label="Reviewer note" value={paper.reviewNote} last /> : null}
          </Card>
          {roster.map((r) => {
            const e = entries[r.studentId]; const p = marksProblem(e, max);
            return (
              <Card key={r.studentId}>
                <T bold>{r.name ?? 'Student'}</T><T variant="caption">{r.admissionNumber ?? ''}</T>
                {draft ? (
                  <View>
                    <ChipRow>{MARK_STATUSES.map((s) => <Chip key={s} label={humanize(s)} selected={e?.status === s} onPress={() => set(r.studentId, { status: s })} />)}</ChipRow>
                    {e?.status === 'present' ? <TextField label={`Marks (out of ${max})`} value={e.marks ?? ''} onChangeText={(v) => set(r.studentId, { marks: v })} keyboardType="numbers-and-punctuation" error={p && p !== 'Not marked' ? p : undefined} /> : null}
                  </View>
                ) : <T style={{ marginTop: 4 }}>{r.mark?.status === 'present' ? `${r.mark.marks ?? '—'} / ${max}` : humanize(r.mark?.status ?? 'not marked')}</T>}
              </Card>
            );
          })}
          {draft && access.can('marks.enter') ? <View><Button title="Save" variant="secondary" onPress={onSave} loading={busy} disabled={!dirty} /><View style={{ height: 8 }} /><Button title="Submit for review" onPress={onSubmit} loading={busy} /></View> : null}
          {paper.status === 'submitted' && access.can('marks.review') ? (
            <View>
              <SectionTitle>Review</SectionTitle>
              <TextField label="Note (needed when returning)" value={note} onChangeText={setNote} maxLength={300} />
              <Button title="Approve marks" onPress={() => review('approve')} loading={busy} />
              <View style={{ height: 8 }} /><Button title="Return to teacher" variant="secondary" onPress={() => review('return')} loading={busy} />
            </View>
          ) : null}
        </View>
      ) : null}
    </Screen>
  );
}

// ------------------------------------------------------------------ published results (staff)
type ExamRow = { _id?: string; id?: string; name?: string; status?: string };
type Student = { _id?: string; id?: string; firstName?: string; lastName?: string; admissionNumber?: string };
type ResultRow = { _id?: string; id?: string; studentId?: string; percentage?: number; grade?: string; resultStatus?: string; subjects?: { subjectId?: string; status?: MarkStatus; marks?: number | null; maxMarks?: number }[] };
type Correction = { _id?: string; id?: string; subjectId?: string; status?: string; after?: any; reason?: string; createdAt?: string };

export function ResultsScreen() {
  const { access } = useAuth();
  const exams = useAsync(async () => (await list('/exams', { status: 'results_published', limit: 50 })).items as ExamRow[], []);
  const sections = useAsync(async () => { const m = await getSectionLabels(); return [...m.entries()].map(([id, label]) => ({ id, label })); }, []);
  const [examId, setExamId] = useState(''); const [sectionId, setSectionId] = useState('');
  const [picked, setPicked] = useState<ResultRow | null>(null);
  const data = useAsync(async () => {
    const [res, studs, subj] = await Promise.all([list('/exam-results', { examId, sectionId, limit: 100 }), list('/students', { sectionId, limit: 100 }), getSubjectNames().catch(() => new Map<string, string>())]);
    return { results: res.items as ResultRow[], students: new Map((studs.items as Student[]).map((s) => [getId(s), s])), subj };
  }, [examId, sectionId], !!examId && !!sectionId);
  const nameOf = (sid?: string) => { const s = data.data?.students.get(String(sid)); return s ? `${[s.firstName, s.lastName].filter(Boolean).join(' ')}${s.admissionNumber ? ` · ${s.admissionNumber}` : ''}` : 'Student'; };

  // corrections panel
  const hist = useAsync(async () => (await api.get<{ currentVersion: number; corrections: Correction[] }>(`/exam-results/${getId(picked)}/history`)).data, [picked ? getId(picked) : ''], !!picked && access.can('results.correct'));
  const [subjectId, setSubjectId] = useState(''); const [cstatus, setCstatus] = useState<MarkStatus>('present'); const [cmarks, setCmarks] = useState(''); const [reason, setReason] = useState(''); const [decNote, setDecNote] = useState('');
  const [busy, setBusy] = useState(false);
  const requestCorrection = async () => {
    setBusy(true);
    try { await api.post(`/exam-results/${getId(picked)}/corrections`, buildResultCorrection(subjectId, cstatus, cmarks, reason)); setReason(''); setCmarks(''); await hist.reload(); alertInfo('Correction requested'); } catch (e) { alertError(e); } finally { setBusy(false); }
  };
  const decide = async (c: Correction, d: 'approve' | 'reject') => {
    setBusy(true);
    try { const body = buildDecisionPayload(decNote); if (d === 'approve') await api.post(`/exam-results/${getId(picked)}/corrections/${getId(c)}/approve`, body); else await api.post(`/exam-results/${getId(picked)}/corrections/${getId(c)}/reject`, body); setDecNote(''); await Promise.all([hist.reload(), data.reload()]); } catch (e) { alertError(e); } finally { setBusy(false); }
  };

  if (picked) {
    return (
      <Screen>
        <Button title="← Back to results" variant="ghost" small onPress={() => setPicked(null)} />
        <Card>
          <T variant="h2">{nameOf(picked.studentId)}</T>
          <T>{picked.percentage !== undefined ? `${picked.percentage}%` : '—'}{picked.grade ? ` · Grade ${picked.grade}` : ''}</T>
          {(picked.subjects ?? []).map((s, i) => <KeyValue key={i} label={data.data?.subj.get(String(s.subjectId)) ?? 'Subject'} value={s.status === 'present' ? `${s.marks ?? '—'} / ${s.maxMarks ?? '—'}` : humanize(s.status ?? '')} last={i === (picked.subjects ?? []).length - 1} />)}
        </Card>
        <Button title="Report card (PDF)" variant="secondary" onPress={async () => { try { await downloadAndShare('/report-cards/pdf', { query: { examId, studentId: String(picked.studentId) }, filename: 'report-card' }); } catch (e) { alertError(e); } }} />
        {access.can('results.correct') ? (
          <View>
            <SectionTitle>Request a correction</SectionTitle>
            <Card>
              <ChipRow>{(picked.subjects ?? []).map((s) => <Chip key={String(s.subjectId)} label={data.data?.subj.get(String(s.subjectId)) ?? 'Subject'} selected={subjectId === String(s.subjectId)} onPress={() => setSubjectId(String(s.subjectId))} />)}</ChipRow>
              <ChipRow>{MARK_STATUSES.map((s) => <Chip key={s} label={humanize(s)} selected={cstatus === s} onPress={() => setCstatus(s)} />)}</ChipRow>
              {cstatus === 'present' ? <TextField label="Correct marks" value={cmarks} onChangeText={setCmarks} keyboardType="numbers-and-punctuation" /> : null}
              <TextField label="Reason" value={reason} onChangeText={setReason} maxLength={300} />
              <Button title="Request correction" onPress={requestCorrection} loading={busy} disabled={!subjectId || reason.trim().length < 5 || (cstatus === 'present' && cmarks.trim() === '')} />
            </Card>
            <SectionTitle>History</SectionTitle>
            {hist.loading ? <Loading /> : hist.error ? <ErrorBanner error={hist.error} onRetry={hist.reload} /> : (hist.data?.corrections ?? []).length === 0 ? <T variant="caption">No corrections yet.</T> : (
              <View>
                <TextField label="Note for approve / reject (optional)" value={decNote} onChangeText={setDecNote} maxLength={300} />
                {(hist.data?.corrections ?? []).map((c) => (
                  <Card key={getId(c)}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><T bold style={{ flex: 1 }}>{data.data?.subj.get(String(c.subjectId)) ?? 'Subject'}</T><Badge text={humanize(c.status ?? '')} tone={statusTone(c.status)} /></View>
                    <T variant="caption">{c.reason}</T>
                    {c.status === 'pending' ? <ChipRow><Chip label="Approve" onPress={() => decide(c, 'approve')} /><Chip label="Reject" onPress={() => decide(c, 'reject')} /></ChipRow> : null}
                  </Card>
                ))}
              </View>
            )}
          </View>
        ) : null}
      </Screen>
    );
  }
  return (
    <Screen onRefresh={data.reload} refreshing={data.refreshing}>
      <T variant="label">Exam</T>
      {exams.loading ? <Loading /> : <ChipRow>{(exams.data ?? []).map((e) => <Chip key={getId(e)} label={e.name ?? 'Exam'} selected={examId === getId(e)} onPress={() => setExamId(getId(e))} />)}</ChipRow>}
      {!exams.loading && (exams.data ?? []).length === 0 ? <T variant="caption">No exam has published results yet.</T> : null}
      <View style={{ height: 8 }} /><T variant="label">Class section</T>
      <ChipRow>{(sections.data ?? []).map((s) => <Chip key={s.id} label={s.label} selected={sectionId === s.id} onPress={() => setSectionId(s.id)} />)}</ChipRow>
      {data.error ? <ErrorBanner error={data.error} onRetry={data.reload} /> : null}
      {examId && sectionId ? (data.loading ? <Loading /> : (data.data?.results ?? []).length === 0 ? <EmptyState title="No results" message="No published results for this section." /> : (data.data?.results ?? []).map((r) => (
        <ListItem key={getId(r)} icon="ribbon-outline" title={nameOf(r.studentId)} subtitle={r.percentage !== undefined ? `${r.percentage}%${r.grade ? ` · Grade ${r.grade}` : ''}` : undefined} badge={r.resultStatus ? { text: humanize(r.resultStatus), tone: statusTone(r.resultStatus) } : undefined} onPress={() => setPicked(r)} />
      ))) : <T variant="caption" style={{ marginTop: 12 }}>Choose an exam and a class section.</T>}
    </Screen>
  );
}
