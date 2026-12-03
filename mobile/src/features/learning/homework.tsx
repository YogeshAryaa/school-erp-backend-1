import React, { useState } from 'react';
import { View } from 'react-native';
import { api, list } from '../../api/client';
import type { CustomScreenProps } from '../../engine/types';
import { formatDateTime, getId, humanize, statusTone } from '../../lib/format';
import { Badge, Button, Card, Chip, ChipRow, EmptyState, ErrorBanner, KeyValue, Loading, Screen, SectionTitle, T, TextField, alertError, alertInfo, useAsync } from '../../ui';

export function buildFeedbackPayload(feedback: string, marks: string): { feedback: string; marks?: number } {
  const body: { feedback: string; marks?: number } = { feedback: feedback.trim().slice(0, 1000) };
  if (marks.trim() !== '' && Number.isFinite(Number(marks))) body.marks = Number(marks);
  return body;
}

type Hw = { _id?: string; id?: string; title?: string; maxMarks?: number | null; status?: string };
type Row = { studentId: string; name?: string; admissionNumber?: string; state?: string; submission?: { _id?: string; id?: string; text?: string; marks?: number | null; feedback?: string; lastSubmittedAt?: string } | null };

/** Teacher view: choose a homework, see who submitted, give feedback and marks. */
export function SubmissionsScreen(_: CustomScreenProps) {
  const hws = useAsync(async () => (await list('/homework', { limit: 50, status: 'published' })).items as Hw[], []);
  const [hwId, setHwId] = useState('');
  const subs = useAsync(async () => (await api.get<{ homework: Hw; tally: Record<string, number>; students: Row[] }>(`/homework/${hwId}/submissions`)).data, [hwId], !!hwId);
  const [openId, setOpenId] = useState('');
  const [fb, setFb] = useState(''); const [marks, setMarks] = useState('');
  const [busy, setBusy] = useState(false);
  const give = async (r: Row) => {
    const sid = getId(r.submission);
    if (fb.trim().length < 2) { alertInfo('Write some feedback', 'At least 2 characters.'); return; }
    setBusy(true);
    try { await api.post(`/homework/${hwId}/submissions/${sid}/feedback`, buildFeedbackPayload(fb, marks)); setOpenId(''); setFb(''); setMarks(''); await subs.reload(); } catch (e) { alertError(e); } finally { setBusy(false); }
  };
  const max = subs.data?.homework?.maxMarks;
  return (
    <Screen onRefresh={subs.reload} refreshing={subs.refreshing}>
      <T variant="label">Homework</T>
      {hws.loading ? <Loading /> : hws.error ? <ErrorBanner error={hws.error} onRetry={hws.reload} /> : <ChipRow>{(hws.data ?? []).map((h) => <Chip key={getId(h)} label={h.title ?? 'Homework'} selected={hwId === getId(h)} onPress={() => { setHwId(getId(h)); setOpenId(''); }} />)}</ChipRow>}
      {!hws.loading && (hws.data ?? []).length === 0 ? <T variant="caption">No published homework yet.</T> : null}
      {subs.error ? <ErrorBanner error={subs.error} onRetry={subs.reload} /> : null}
      {hwId && subs.loading ? <Loading /> : subs.data ? (
        <View>
          <Card><T variant="caption">{Object.entries(subs.data.tally ?? {}).map(([k, v]) => `${humanize(k)}: ${v}`).join(' · ') || 'No students'}</T></Card>
          {(subs.data.students ?? []).length === 0 ? <EmptyState title="No students" /> : (subs.data.students ?? []).map((r) => (
            <Card key={r.studentId} onPress={r.submission ? () => { setOpenId(openId === r.studentId ? '' : r.studentId); setFb(r.submission?.feedback ?? ''); setMarks(r.submission?.marks === null || r.submission?.marks === undefined ? '' : String(r.submission.marks)); } : undefined}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><T bold style={{ flex: 1 }}>{r.name ?? 'Student'}</T><Badge text={humanize(r.state ?? '')} tone={statusTone(r.state)} /></View>
              <T variant="caption">{r.admissionNumber ?? ''}{r.submission?.lastSubmittedAt ? ` · ${formatDateTime(r.submission.lastSubmittedAt)}` : ''}</T>
              {openId === r.studentId && r.submission ? (
                <View style={{ marginTop: 8 }}>
                  {r.submission.text ? <KeyValue label="Answer" value={r.submission.text} /> : null}
                  <SectionTitle>Feedback</SectionTitle>
                  <TextField label="Feedback" value={fb} onChangeText={setFb} multiline maxLength={1000} />
                  {max ? <TextField label={`Marks (out of ${max})`} value={marks} onChangeText={setMarks} keyboardType="numbers-and-punctuation" /> : null}
                  <Button title="Save feedback" onPress={() => give(r)} loading={busy} />
                </View>
              ) : null}
            </Card>
          ))}
        </View>
      ) : null}
    </Screen>
  );
}
