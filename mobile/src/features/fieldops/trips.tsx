import React, { useRef, useState } from 'react';
import { View } from 'react-native';
import { api } from '../../api/client';
import { useAccess } from '../../auth/useAccess';
import type { CustomScreenProps } from '../../engine/types';
import { formatDate, humanize, statusTone } from '../../lib/format';
import { useAppNav } from '../../nav/useAppNav';
import { Badge, Button, Card, Chip, ChipRow, EmptyState, ErrorBanner, ListItem, Loading, Screen, SectionTitle, SwitchRow, T, TextField, alertError, alertInfo, confirmAsync, useAsync } from '../../ui';
import { newEventKey } from './gateLogic';
import { RESOLUTIONS, resolveBody, resolveProblem, reviewBody, reviewProblem, EVENT_LABEL, type EventType, type HandoverTo, type InspectionItem, type Passenger, SWEEP_ITEMS, allowedEvents, buildEventPayload, detailLines, eventProblem, groupByStop, inspectionPayload, odometerProblem, stillOpen, sweepComplete, sweepPayload, unansweredCritical } from './tripLogic';

const timeOf = (v?: string) => { const d = v ? new Date(v) : null; return d && !Number.isNaN(d.getTime()) ? d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : '—'; };

/** Trips where the signed-in person is the driver or conductor. */
export function MyTripsScreen({ moduleKey }: CustomScreenProps) {
  const nav = useAppNav();
  const state = useAsync(async () => (await api.get<{ trips: any[] }>('/trip-assignments/mine')).data.trips ?? [], []);
  return (
    <Screen onRefresh={state.reload} refreshing={state.refreshing}>
      {state.error ? <ErrorBanner error={state.error} onRetry={state.reload} /> : null}
      {state.loading ? <Loading /> : (state.data ?? []).length ? (state.data ?? []).map((t) => (
        <ListItem key={String(t.id)} title={`${humanize(t.direction ?? 'trip')} trip · ${formatDate(t.tripDate)}`} subtitle={`${humanize(t.role ?? '')} · starts ${timeOf(t.plannedStart)}`} badge={{ text: humanize(t.status ?? ''), tone: statusTone(t.status) }} onPress={() => nav.openScreen(moduleKey, 'trip', { id: String(t.id) })} />
      )) : !state.error ? <EmptyState icon="bus-outline" title="No trips" message="Trips assigned to you for today and yesterday appear here." /> : null}
    </Screen>
  );
}

type TripView = { trip: any; route: { name: string; direction: 'pickup' | 'drop'; stops: { id: string; name: string; sequence?: number; passengers?: number }[] }; vehicle: { _id?: string; id?: string; registrationNumber?: string; capacity?: number } | null; counts: Record<string, number>; total: number; passengers?: Passenger[] };

/** One trip, from the crew's seat: inspect, dispatch, record each child, sweep the bus, complete. The server enforces every rule; blocked steps show its reasons. */
export function TripRunScreen({ moduleKey, params }: CustomScreenProps) {
  const id = params.id;
  const nav = useAppNav();
  const access = useAccess();
  const state = useAsync(async () => (await api.get<TripView>(`/trip-assignments/${id}`)).data, [id]);
  const [busy, setBusy] = useState(false);
  const [odo, setOdo] = useState('');
  const [fuel, setFuel] = useState('');
  const [blocked, setBlocked] = useState<string[]>([]);
  const [active, setActive] = useState<{ passenger: Passenger; type: EventType } | null>(null);
  const [note, setNote] = useState('');
  const [handover, setHandover] = useState<HandoverTo | undefined>(undefined);
  const [sweep, setSweep] = useState<Record<string, boolean | undefined>>({});
  const [sweepNotes, setSweepNotes] = useState('');
  const keys = useRef<Record<string, string>>({});
  const v = state.data; const trip = v?.trip; const direction = v?.route.direction ?? 'pickup';
  const vehicleId = String(v?.vehicle?._id ?? v?.vehicle?.id ?? trip?.vehicleId ?? '');

  const receivers = useAsync(async () => (active?.type === 'handover_confirmed' ? (await api.get<{ authorizedPickups: any[]; guardians: any[] }>(`/trip-assignments/${id}/passengers/${active.passenger.studentId}/receivers`)).data : null), [active?.passenger.studentId, active?.type]);

  const run = async (fn: () => Promise<unknown>) => { setBusy(true); setBlocked([]); try { await fn(); await state.reload(); return true; } catch (e) { const lines = detailLines(e); if (lines.length) setBlocked(lines); else alertError(e); return false; } finally { setBusy(false); } };

  const dispatch = async () => { const p = odometerProblem(odo); if (p) { alertInfo('Odometer', p); return; } await run(() => api.post(`/trip-assignments/${id}/dispatch`, { odometerStart: Number(odo.replace(/,/g, '')) })); };
  const complete = async () => {
    const p = odometerProblem(odo, Number(trip?.odometerStart ?? 0)); if (p) { alertInfo('Odometer', p); return; }
    const body: Record<string, number> = { odometerEnd: Number(odo.replace(/,/g, '')) }; if (fuel.trim() && Number.isFinite(Number(fuel))) body.fuelLitres = Number(fuel);
    if (!(await confirmAsync('Complete this trip?', 'Make sure every child is accounted for and the bus has been swept.', 'Complete'))) return;
    await run(() => api.post(`/trip-assignments/${id}/complete`, body));
  };
  const submitSweep = async () => { if (!sweepComplete(sweep)) { alertInfo('Bus sweep', 'Answer every line.'); return; } await run(() => api.post(`/trip-assignments/${id}/sweep`, sweepPayload(sweep as Record<string, boolean>, sweepNotes))); };

  const record = async () => {
    if (!active) return;
    const problem = eventProblem(active.type, note, handover); if (problem) { alertInfo('Not yet', problem); return; }
    const sig = `${active.passenger.studentId}:${active.type}`;
    keys.current[sig] ??= newEventKey();
    const ok = await run(() => api.post(`/trip-assignments/${id}/passenger-events`, buildEventPayload({ direction, passenger: active.passenger, type: active.type, note, handover, eventKey: keys.current[sig] })));
    if (ok) { delete keys.current[sig]; setActive(null); setNote(''); setHandover(undefined); }
  };

  if (state.loading) return <Screen><Loading /></Screen>;
  if (state.error || !v || !trip) return <Screen><ErrorBanner error={state.error ?? new Error('Trip not found')} onRetry={state.reload} /></Screen>;
  const passengers = v.passengers ?? [];
  const canRecord = access.can('transport.passengers.record');
  const canDispatch = access.can('transport.trips.dispatch');

  return (
    <Screen keyboard onRefresh={state.reload} refreshing={state.refreshing}>
      <Card>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><T variant="h2">{v.route.name}</T><Badge text={humanize(trip.status ?? '')} tone={statusTone(trip.status)} /></View>
        <T variant="caption">{humanize(direction)} · {formatDate(trip.tripDate)} · starts {timeOf(trip.plannedStart)}</T>
        <T variant="caption">Bus {v.vehicle?.registrationNumber ?? '—'} · Driver {trip.driverName ?? '—'}{trip.conductorName ? ` · Conductor ${trip.conductorName}` : ''}</T>
        <T variant="caption">{v.total} children{Object.entries(v.counts ?? {}).map(([k, n]) => ` · ${n} ${humanize(k).toLowerCase()}`).join('')}</T>
      </Card>
      {blocked.length ? <Card><T bold tone="danger">This cannot be done yet</T>{blocked.map((m) => <T key={m} tone="danger">• {m}</T>)}</Card> : null}

      {trip.status === 'scheduled' ? (
        <>
          <SectionTitle>Before leaving</SectionTitle>
          {access.can('transport.inspections.submit') ? <Button title="Pre-trip inspection" variant="secondary" icon="clipboard-outline" onPress={() => nav.openScreen(moduleKey, 'inspect', { tripId: id, vehicleId, type: 'pre_trip' })} /> : null}
          {canDispatch ? (
            <Card>
              <TextField label="Odometer now (km)" value={odo} onChangeText={setOdo} keyboardType="numeric" />
              <Button title="Dispatch the bus" onPress={dispatch} loading={busy} />
              <T variant="caption">Dispatch is blocked if the inspection failed a safety item, paperwork has expired, or the crew is not cleared. The reasons will show above.</T>
            </Card>
          ) : null}
        </>
      ) : null}

      {trip.status === 'dispatched' ? (
        <>
          <SectionTitle>Children</SectionTitle>
          {!passengers.length ? <EmptyState icon="people-outline" title="Names are hidden" message="Only the crew with passenger access can see and record each child." /> : groupByStop(passengers, v.route.stops).map((g) => (
            <View key={g.stop}>
              <T variant="caption" bold>{g.stop}</T>
              {g.items.map((p) => {
                const events = canRecord ? allowedEvents(String(p.state)) : [];
                const open = active?.passenger.studentId === p.studentId;
                return (
                  <Card key={String(p.studentId)}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}><T bold>{p.name ?? 'Student'}</T><Badge text={humanize(String(p.state))} tone={statusTone(String(p.state))} /></View>
                    {events.length ? <ChipRow>{events.map((e) => <Chip key={e} label={EVENT_LABEL[e]} selected={open && active?.type === e} onPress={() => { setActive({ passenger: p, type: e }); setNote(''); setHandover(undefined); }} />)}</ChipRow> : null}
                    {open && active ? (
                      <View>
                        {active.type === 'handover_confirmed' ? (receivers.loading ? <Loading /> : receivers.error ? <ErrorBanner error={receivers.error} onRetry={receivers.reload} /> : (
                          <>
                            <T variant="caption">Who received the child?</T>
                            <ChipRow>
                              {(receivers.data?.authorizedPickups ?? []).map((r) => <Chip key={r.id} label={r.name} selected={handover?.toType === 'authorized_pickup' && handover.pickupAuthorizationId === r.id} onPress={() => setHandover({ toType: 'authorized_pickup', pickupAuthorizationId: r.id })} />)}
                              {(receivers.data?.guardians ?? []).map((r) => <Chip key={r.id} label={r.name} selected={handover?.toType === 'guardian' && handover.guardianId === r.id} onPress={() => setHandover({ toType: 'guardian', guardianId: r.id })} />)}
                            </ChipRow>
                            {!(receivers.data?.authorizedPickups ?? []).length && !(receivers.data?.guardians ?? []).length ? <T tone="danger">No verified receiver on file. Do not hand over; choose "Not handed over".</T> : null}
                          </>
                        )) : null}
                        <TextField label={['not_handed_over', 'missed_pickup'].includes(active.type) ? 'What happened (required)' : 'Note (optional)'} value={note} onChangeText={setNote} />
                        <Button title={`Record: ${EVENT_LABEL[active.type]}`} onPress={record} loading={busy} />
                      </View>
                    ) : null}
                  </Card>
                );
              })}
            </View>
          ))}

          {canRecord ? (
            <>
              <SectionTitle>Bus sweep</SectionTitle>
              <Card>
                <T variant="caption">Walk the whole bus. The trip cannot be completed until the sweep is recorded clear.</T>
                {SWEEP_ITEMS.map((i) => <SwitchRow key={i.code} label={i.label} value={sweep[i.code] === true} onValueChange={(x) => setSweep((s) => ({ ...s, [i.code]: x }))} help="On = checked and clear" />)}
                <TextField label="Notes (optional)" value={sweepNotes} onChangeText={setSweepNotes} />
                <Button title="Record sweep" variant="secondary" onPress={submitSweep} loading={busy} />
              </Card>
            </>
          ) : null}

          {canDispatch ? (
            <Card>
              <TextField label="Odometer at end (km)" value={odo} onChangeText={setOdo} keyboardType="numeric" />
              <TextField label="Fuel added (litres, optional)" value={fuel} onChangeText={setFuel} keyboardType="numeric" />
              <Button title="Complete trip" onPress={complete} loading={busy} />
            </Card>
          ) : null}
        </>
      ) : null}

      {trip.status === 'completed' ? (
        <>
          <SectionTitle>After the trip</SectionTitle>
          {stillOpen(passengers).length ? <><T tone="danger">These children are not accounted for. The school office has been alerted.</T>{stillOpen(passengers).map((p) => <ListItem key={String(p.studentId)} title={p.name ?? 'Student'} subtitle={humanize(String(p.state))} badge={{ text: 'Open', tone: 'danger' }} />)}</> : <T tone="muted">Every child is accounted for.</T>}
        </>
      ) : null}
      {trip.status === 'cancelled' ? <T tone="muted">This trip was cancelled{trip.cancelReason ? `: ${trip.cancelReason}` : ''}.</T> : null}
    </Screen>
  );
}

const RESULTS: ['pass' | 'fail' | 'na', string][] = [['pass', 'OK'], ['fail', 'Fault'], ['na', 'N/A']];

/** Vehicle inspection from the server's checklist. Safety-critical items cannot be skipped; a critical fault blocks dispatch until someone authorised clears it. */
export function InspectionScreen({ params }: CustomScreenProps) {
  const nav = useAppNav();
  const type = (params.type as 'pre_trip' | 'post_trip' | 'periodic') || 'pre_trip';
  const list = useAsync(async () => (await api.get<{ items: InspectionItem[] }>('/vehicle-inspections/checklist')).data.items ?? [], []);
  const [answers, setAnswers] = useState<Record<string, 'pass' | 'fail' | 'na' | undefined>>({});
  const [notes, setNotes] = useState('');
  const [odo, setOdo] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ result?: string; blocks?: boolean } | null>(null);
  const items = list.data ?? [];

  const submit = async () => {
    const missing = unansweredCritical(items, answers);
    if (missing.length) { alertInfo('Safety checks', `Check these first: ${missing.join(', ')}.`); return; }
    if (!params.vehicleId) { alertInfo('Vehicle', 'This trip has no vehicle.'); return; }
    setBusy(true);
    try {
      const res = await api.post<{ inspection: any; blocksDispatch?: boolean }>('/vehicle-inspections', inspectionPayload({ vehicleId: params.vehicleId, tripId: params.tripId, type, items, answers, notes, odometerKm: odo }));
      setDone({ result: res.data.inspection?.result, blocks: res.data.blocksDispatch });
    } catch (e) { alertError(e); } finally { setBusy(false); }
  };

  if (done) {
    return (
      <Screen>
        <Card>
          <T variant="h2" tone={done.blocks ? 'danger' : 'success'}>{done.blocks ? 'Critical fault recorded' : 'Inspection recorded'}</T>
          <T>{humanize(done.result ?? '')}</T>
          {done.blocks ? <T tone="danger">The bus cannot be dispatched until an authorised person clears this. They have been alerted.</T> : null}
        </Card>
        <Button title="Back to trip" onPress={() => nav.goBack()} />
      </Screen>
    );
  }
  return (
    <Screen keyboard>
      {list.error ? <ErrorBanner error={list.error} onRetry={list.reload} /> : null}
      {list.loading ? <Loading /> : items.map((i) => (
        <Card key={i.code}>
          <T bold>{i.label ?? i.code}</T>
          {i.safetyCritical ? <T variant="caption" tone="danger">Safety critical: must be answered</T> : null}
          <ChipRow>{RESULTS.filter(([r]) => !(i.safetyCritical && r === 'na')).map(([r, label]) => <Chip key={r} label={label} selected={answers[i.code] === r} onPress={() => setAnswers((a) => ({ ...a, [i.code]: r }))} />)}</ChipRow>
        </Card>
      ))}
      {!list.loading && items.length ? (
        <>
          <TextField label="Odometer (km, optional)" value={odo} onChangeText={setOdo} keyboardType="numeric" />
          <TextField label="Notes (optional)" value={notes} onChangeText={setNotes} multiline />
          <Button title="Submit inspection" onPress={submit} loading={busy} />
        </>
      ) : null}
    </Screen>
  );
}

/** Trips that ended with a child not accounted for, oldest first. */
export function UnresolvedTripsScreen({ moduleKey }: CustomScreenProps) {
  const nav = useAppNav();
  const state = useAsync(async () => (await api.get<{ trips: any[] }>('/trip-assignments/unresolved')).data.trips ?? [], []);
  return (
    <Screen onRefresh={state.reload} refreshing={state.refreshing}>
      {state.error ? <ErrorBanner error={state.error} onRetry={state.reload} /> : null}
      {state.loading ? <Loading /> : (state.data ?? []).length ? (state.data ?? []).map((t) => (
        <ListItem key={String(t.id)} title={`${humanize(t.direction ?? 'trip')} trip · ${formatDate(t.tripDate)}`} subtitle={`Open since ${formatDate(t.unresolvedSince)}`} badge={{ text: t.escalationLevel ? `Escalated L${t.escalationLevel}` : 'Unresolved', tone: 'danger' }} onPress={() => nav.openScreen(moduleKey, 'trip-review', { id: String(t.id) })} />
      )) : !state.error ? <EmptyState icon="shield-checkmark-outline" title="All clear" message="Every child on every finished trip is accounted for." /> : null}
    </Screen>
  );
}

/** Supervisor view of one finished trip: record what happened to each child still open, then approve or flag the trip. */
export function TripReviewScreen({ params }: CustomScreenProps) {
  const id = params.id;
  const state = useAsync(async () => (await api.get<TripView>(`/trip-assignments/${id}`)).data, [id]);
  const [target, setTarget] = useState<string | null>(null);
  const [resolution, setResolution] = useState<string | undefined>(undefined);
  const [note, setNote] = useState('');
  const [person, setPerson] = useState('');
  const [outcome, setOutcome] = useState<'approved' | 'flagged'>('approved');
  const [reviewNotes, setReviewNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>) => { setBusy(true); try { await fn(); await state.reload(); return true; } catch (e) { alertError(e); return false; } finally { setBusy(false); } };

  if (state.loading) return <Screen><Loading /></Screen>;
  if (state.error || !state.data) return <Screen><ErrorBanner error={state.error ?? new Error('Trip not found')} onRetry={state.reload} /></Screen>;
  const v = state.data; const open = stillOpen(v.passengers ?? []);

  const resolve = async (studentId: string) => {
    const p = resolveProblem(resolution, note, person); if (p) { alertInfo('Not yet', p); return; }
    if (await run(() => api.post(`/trip-assignments/${id}/passengers/${studentId}/resolve`, resolveBody(resolution!, note, person)))) { setTarget(null); setResolution(undefined); setNote(''); setPerson(''); }
  };
  const review = async () => { const p = reviewProblem(outcome, reviewNotes); if (p) { alertInfo('Not yet', p); return; } await run(() => api.post(`/trip-assignments/${id}/review`, reviewBody(outcome, reviewNotes))); };

  return (
    <Screen keyboard onRefresh={state.reload} refreshing={state.refreshing}>
      <Card><T variant="h2">{v.route.name}</T><T variant="caption">{humanize(v.route.direction)} · {formatDate(v.trip.tripDate)} · {humanize(v.trip.status ?? '')}{v.trip.reconciliation ? ` · ${humanize(v.trip.reconciliation)}` : ''}</T></Card>
      <SectionTitle>Children not accounted for</SectionTitle>
      {!v.passengers ? <T tone="muted">You do not have access to individual children. Ask someone with passenger access.</T> : open.length === 0 ? <T tone="muted">None. Everyone is accounted for.</T> : open.map((p) => (
        <Card key={String(p.studentId)}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><T bold>{p.name ?? 'Student'}</T><Badge text={humanize(String(p.state))} tone="danger" /></View>
          {target === String(p.studentId) ? (
            <View>
              <ChipRow>{RESOLUTIONS.map((r) => <Chip key={r.value} label={r.label} selected={resolution === r.value} onPress={() => setResolution(r.value)} />)}</ChipRow>
              {resolution === 'guardian_collected' ? <TextField label="Who collected the child" value={person} onChangeText={setPerson} /> : null}
              <TextField label="What happened (required)" value={note} onChangeText={setNote} multiline />
              <Button title="Save" onPress={() => resolve(String(p.studentId))} loading={busy} />
            </View>
          ) : <Button title="Record what happened" small variant="secondary" onPress={() => { setTarget(String(p.studentId)); setResolution(undefined); setNote(''); setPerson(''); }} />}
        </Card>
      ))}
      <SectionTitle>Review the trip</SectionTitle>
      <Card>
        <ChipRow><Chip label="Approve" selected={outcome === 'approved'} onPress={() => setOutcome('approved')} /><Chip label="Flag a problem" selected={outcome === 'flagged'} onPress={() => setOutcome('flagged')} /></ChipRow>
        <TextField label={outcome === 'flagged' ? 'Why (required)' : 'Notes (optional)'} value={reviewNotes} onChangeText={setReviewNotes} multiline />
        <Button title="Submit review" onPress={review} loading={busy} />
      </Card>
    </Screen>
  );
}
