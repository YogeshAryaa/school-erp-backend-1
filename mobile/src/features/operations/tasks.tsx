import React, { useState } from 'react';
import { View } from 'react-native';
import { api } from '../../api/client';
import type { CustomScreenProps } from '../../engine/types';
import { FormBody } from '../../engine/FormScreen';
import { formatDate, humanize, statusTone } from '../../lib/format';
import { buildFormData, pickFile } from '../../lib/files';
import { useAppNav } from '../../nav/useAppNav';
import { Badge, Button, Card, EmptyState, ErrorBanner, KeyValue, ListItem, Loading, Screen, SectionTitle, SwitchRow, T, TextField, alertError, alertInfo, confirmAsync, useAsync } from '../../ui';
import { type Task, checklistBody, nextSteps } from './taskLogic';
import { reportProblemForm } from './taskForms';

const rowOf = (t: any, claimable: boolean) => ({ id: String(t?._id ?? t?.id), title: t?.title ?? 'Task', subtitle: `${humanize(t?.category ?? '')} · due ${formatDate(t?.dueAt)}`, status: claimable ? 'claimable' : t?.status, priority: t?.priority });

/** The signed-in staff member's own tasks, plus open tasks in their department that anyone can claim. */
export function MyTasksScreen({ moduleKey }: CustomScreenProps) {
  const nav = useAppNav();
  const state = useAsync(async () => (await api.get<{ assigned: any[]; claimable: any[] }>('/tasks/mine')).data, []);
  const assigned = state.data?.assigned ?? []; const claimable = state.data?.claimable ?? [];
  const open = (id: string) => nav.openScreen(moduleKey, 'task', { id });
  const show = (rows: any[], claim: boolean) => rows.map((t) => { const r = rowOf(t, claim); return <ListItem key={r.id} title={r.title} subtitle={r.subtitle} badge={r.status ? { text: humanize(r.status), tone: statusTone(r.status) } : undefined} meta={r.priority && r.priority !== 'normal' ? `${humanize(r.priority)} priority` : undefined} onPress={() => open(r.id)} />; });
  return (
    <Screen onRefresh={state.reload} refreshing={state.refreshing}>
      {state.error ? <ErrorBanner error={state.error} onRetry={state.reload} /> : null}
      {state.loading ? <Loading /> : (
        <>
          <SectionTitle>Assigned to me</SectionTitle>
          {assigned.length ? show(assigned, false) : !state.error ? <EmptyState icon="checkmark-done-outline" title="Nothing assigned" message="Tasks given to you will appear here." /> : null}
          {claimable.length ? <><SectionTitle>Open in my department</SectionTitle>{show(claimable, true)}</> : null}
        </>
      )}
    </Screen>
  );
}

/** One task for the person doing it: checklist, start / pause / complete, evidence photo. */
export function TaskScreen({ params }: CustomScreenProps) {
  const id = params.id;
  const nav = useAppNav();
  const state = useAsync(async () => (await api.get<{ task: Task & Record<string, any>; events: any[]; evidence: any[] }>(`/tasks/${id}`)).data, [id]);
  const [busy, setBusy] = useState(false);
  const [notes, setNotes] = useState('');
  const task = state.data?.task; const evidence = state.data?.evidence ?? [];
  const steps = task ? nextSteps(task, evidence.length) : null;

  const run = async (fn: () => Promise<unknown>) => { setBusy(true); try { await fn(); state.reload(); } catch (e) { alertError(e); } finally { setBusy(false); } };
  const toggle = (index: number, done: boolean) => run(() => api.put(`/tasks/${id}/checklist`, checklistBody(index, done)));
  const addPhoto = () => run(async () => {
    const file = await pickFile('image'); if (!file) return;
    await api.upload(`/tasks/${id}/evidence`, buildFormData({}, 'file', file));
  });
  const complete = async () => {
    if (steps?.completeBlockedBy) { alertInfo('Not yet', steps.completeBlockedBy); return; }
    if (!(await confirmAsync('Mark as complete?', task?.requiresVerification ? 'A supervisor will verify it.' : undefined, 'Complete'))) return;
    await run(() => api.post(`/tasks/${id}/complete`, notes.trim() ? { notes: notes.trim() } : {}));
  };

  if (state.loading) return <Screen><Loading /></Screen>;
  if (state.error || !task || !steps) return <Screen><ErrorBanner error={state.error ?? new Error('Task not found')} onRetry={state.reload} /></Screen>;
  const editable = task.status === 'in_progress';
  return (
    <Screen onRefresh={state.reload} refreshing={state.refreshing}>
      <Card>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}><T variant="h2" style={{ flex: 1 }}>{task.title}</T><Badge text={humanize(task.status ?? '')} tone={statusTone(task.status)} /></View>
        {task.description ? <T tone="muted">{task.description}</T> : null}
        <KeyValue label="Due" value={formatDate(task.dueAt)} />
        <KeyValue label="Priority" value={humanize(task.priority ?? 'normal')} last />
        {task.verificationResult === 'fail' ? <T tone="danger">Sent back after verification{task.verificationNotes ? `: ${task.verificationNotes}` : ''}</T> : null}
      </Card>
      {(task.checklist ?? []).length ? (
        <>
          <SectionTitle>Checklist</SectionTitle>
          {(task.checklist ?? []).map((c, i) => <Card key={i}><SwitchRow label={`${c.label ?? 'Item'}${c.required === false ? ' (optional)' : ''}`} value={!!c.done} onValueChange={(v) => { if (editable && !busy) void toggle(i, v); }} /></Card>)}
          {!editable ? <T variant="caption">Start the task to tick items off.</T> : null}
        </>
      ) : null}
      <SectionTitle>Evidence {task.evidenceRequired ? '(required)' : ''}</SectionTitle>
      <T tone="muted">{evidence.length ? `${evidence.length} file${evidence.length === 1 ? '' : 's'} added` : 'No photos or files yet'}</T>
      {steps.evidence ? <View style={{ marginTop: 8 }}><Button title="Add a photo" icon="camera-outline" variant="secondary" small onPress={addPhoto} disabled={busy} /></View> : null}
      <View style={{ height: 16 }} />
      {steps.claim ? <Button title="Take this task" onPress={() => run(() => api.post(`/tasks/${id}/claim`))} loading={busy} /> : null}
      {steps.start ? <Button title="Start" icon="play-outline" onPress={() => run(() => api.post(`/tasks/${id}/start`))} loading={busy} /> : null}
      {steps.resume ? <Button title="Resume" icon="play-outline" onPress={() => run(() => api.post(`/tasks/${id}/resume`))} loading={busy} /> : null}
      {steps.pause ? <View style={{ marginBottom: 8 }}><Button title="Pause" icon="pause-outline" variant="secondary" onPress={() => run(() => api.post(`/tasks/${id}/pause`))} loading={busy} /></View> : null}
      {steps.complete ? (
        <>
          <TextField label="Completion notes (optional)" value={notes} onChangeText={setNotes} multiline />
          {steps.completeBlockedBy ? <T tone="warning">{steps.completeBlockedBy}</T> : null}
          <Button title="Complete task" icon="checkmark-circle-outline" onPress={complete} loading={busy} disabled={!!steps.completeBlockedBy} />
        </>
      ) : null}
      <View style={{ height: 24 }} />
      <Button title="Back" variant="secondary" onPress={() => nav.goBack()} />
    </Screen>
  );
}

/** Anyone with the report permission can flag a problem (spill, broken fitting ...). It becomes a task. */
export function ReportProblemScreen(_: CustomScreenProps) {
  const nav = useAppNav();
  return <FormBody target={{ form: reportProblemForm, method: 'POST', path: '/tasks/reports', idempotent: false, successText: 'Thanks, the problem has been reported.' } as any} ctx={{ params: {} }} onDone={() => nav.goBack()} />;
}
