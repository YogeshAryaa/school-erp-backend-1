import React, { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { api } from '../../api/client';
import type { CustomScreenProps } from '../../engine/types';
import { humanize } from '../../lib/format';
import { Badge, Button, Card, Chip, ChipRow, EmptyState, ErrorBanner, Loading, Screen, SectionTitle, T, TextField, alertError, confirmAsync, useAsync } from '../../ui';
import { type Receiver, buildReleasePayload, newEventKey, receiverProblem } from './gateLogic';

type GateStudent = { id?: string; _id?: string; name?: string; admissionNumber?: string; className?: string; sectionName?: string; firstName?: string; lastName?: string };
type Receivers = { authorizedPickups: { id: string; name: string; relationship?: string }[]; guardians: { id: string; name: string; relationship?: string }[] };
type Outcome = { denied: boolean; reason?: string | null; replayed?: boolean };

const nameOf = (s: GateStudent) => s.name ?? ([s.firstName, s.lastName].filter(Boolean).join(' ') || 'Student');

/** Gate guard: find the child, pick who is collecting, record the release. The SERVER decides: anyone not on the verified list is refused and reported. */
export function GatePickupScreen(_: CustomScreenProps) {
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  useEffect(() => { const t = setTimeout(() => setTerm(q.trim()), 400); return () => clearTimeout(t); }, [q]);
  const [student, setStudent] = useState<GateStudent | null>(null);
  const [receiver, setReceiver] = useState<Receiver | null>(null);
  const [otherName, setOtherName] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const eventKey = useRef(newEventKey());

  const results = useAsync(async () => (term.length >= 3 ? (await api.get<{ students: GateStudent[] }>('/gate/students/search', { q: term })).data.students ?? [] : []), [term]);
  const sid = student ? String(student.id ?? student._id) : '';
  const receivers = useAsync(async () => (sid ? (await api.get<Receivers>(`/gate/students/${sid}/receivers`)).data : null), [sid]);

  const reset = () => { setStudent(null); setReceiver(null); setOtherName(''); setNote(''); setOutcome(null); setQ(''); eventKey.current = newEventKey(); };
  const chosen: Receiver | null = receiver?.type === 'other' ? { type: 'other', personName: otherName } : receiver;

  const submit = async () => {
    const problem = receiverProblem(chosen);
    if (problem || !chosen || !student) { alertError(new Error(problem ?? 'Choose a child')); return; }
    if (chosen.type === 'other' && !(await confirmAsync('Not on the authorised list', 'The release will be REFUSED and reported to the security team. Continue?', 'Record refusal', true))) return;
    setBusy(true);
    try {
      const res = await api.post<{ release: any; denied?: boolean; reason?: string | null; replayed?: boolean }>('/gate/pickup-releases', buildReleasePayload({ studentId: sid, receiver: chosen, note, eventKey: eventKey.current }));
      setOutcome({ denied: !!res.data.denied || res.data.release?.result === 'denied', reason: res.data.reason, replayed: res.data.replayed });
    } catch (e) { alertError(e); } finally { setBusy(false); }
  };

  if (outcome) {
    return (
      <Screen>
        <Card>
          <T variant="h2" tone={outcome.denied ? 'danger' : 'success'}>{outcome.denied ? 'Release refused' : 'Release recorded'}</T>
          <T>{student ? nameOf(student) : ''}</T>
          {outcome.denied ? <T tone="danger">{outcome.reason ?? 'The person is not an authorised receiver for this child.'} Do not hand over the child. The security team has been alerted.</T> : <T tone="muted">The family has been notified.</T>}
          {outcome.replayed ? <T variant="caption">This was already recorded earlier.</T> : null}
        </Card>
        <Button title="Next child" onPress={reset} />
      </Screen>
    );
  }

  return (
    <Screen keyboard>
      {!student ? (
        <>
          <TextField label="Find the child (name or admission number, 3+ letters)" value={q} onChangeText={setQ} />
          {results.error ? <ErrorBanner error={results.error} onRetry={results.reload} /> : null}
          {term.length >= 3 && results.loading ? <Loading /> : (results.data ?? []).map((s) => (
            <Card key={String(s.id ?? s._id)} onPress={() => setStudent(s)}>
              <T bold>{nameOf(s)}</T>
              <T variant="caption">{[s.className, s.sectionName].filter(Boolean).join(' ')}{s.admissionNumber ? ` · ${s.admissionNumber}` : ''}</T>
            </Card>
          ))}
          {term.length >= 3 && !results.loading && !results.error && (results.data ?? []).length === 0 ? <EmptyState icon="search-outline" title="No student found" message="Check the spelling or try the admission number." /> : null}
        </>
      ) : (
        <>
          <Card>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}><View style={{ flex: 1 }}><T variant="h2">{nameOf(student)}</T><T variant="caption">{[student.className, student.sectionName].filter(Boolean).join(' ')}{student.admissionNumber ? ` · ${student.admissionNumber}` : ''}</T></View><Button title="Change" small variant="secondary" onPress={reset} /></View>
          </Card>
          <SectionTitle>Who is collecting?</SectionTitle>
          {receivers.loading ? <Loading /> : receivers.error ? <ErrorBanner error={receivers.error} onRetry={receivers.reload} /> : (
            <>
              {(receivers.data?.authorizedPickups ?? []).length ? <T variant="caption">Authorised pickup people</T> : null}
              <ChipRow>{(receivers.data?.authorizedPickups ?? []).map((p) => <Chip key={p.id} label={`${p.name}${p.relationship ? ` · ${humanize(p.relationship)}` : ''}`} selected={receiver?.type === 'authorized_pickup' && receiver.pickupAuthorizationId === p.id} onPress={() => setReceiver({ type: 'authorized_pickup', pickupAuthorizationId: p.id })} />)}</ChipRow>
              {(receivers.data?.guardians ?? []).length ? <T variant="caption">Verified guardians</T> : null}
              <ChipRow>{(receivers.data?.guardians ?? []).map((g) => <Chip key={g.id} label={`${g.name}${g.relationship ? ` · ${humanize(g.relationship)}` : ''}`} selected={receiver?.type === 'guardian' && receiver.guardianId === g.id} onPress={() => setReceiver({ type: 'guardian', guardianId: g.id })} />)}</ChipRow>
              <ChipRow><Chip label="Someone else (not listed)" selected={receiver?.type === 'other'} onPress={() => setReceiver({ type: 'other', personName: otherName })} /></ChipRow>
              {receiver?.type === 'other' ? <><Badge text="Will be refused and reported" tone="danger" /><TextField label="Name of the person at the gate" value={otherName} onChangeText={setOtherName} /></> : null}
              <TextField label="Note (optional)" value={note} onChangeText={setNote} />
              <Button title={receiver?.type === 'other' ? 'Record refusal' : 'Release the child'} onPress={submit} loading={busy} disabled={!receiver} />
            </>
          )}
        </>
      )}
    </Screen>
  );
}
