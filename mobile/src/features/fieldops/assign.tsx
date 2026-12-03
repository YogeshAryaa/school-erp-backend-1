import React, { useState } from 'react';
import { api } from '../../api/client';
import type { CustomScreenProps } from '../../engine/types';
import { FieldRenderer } from '../../engine/fields';
import { humanize } from '../../lib/format';
import { academicSessionSource, studentSource } from '../../lib/sources';
import { useAppNav } from '../../nav/useAppNav';
import { Button, Card, Chip, ChipRow, ErrorBanner, Loading, Screen, SectionTitle, T, alertError, alertInfo, useAsync } from '../../ui';
import { type Leg, assignmentBody, assignmentProblem } from './tripLogic';

type RouteRow = { _id?: string; id?: string; name: string; code?: string; startTime?: string; stops?: { _id?: string; id?: string; name: string; sequence?: number }[] };
const idOf = (r: any) => String(r?._id ?? r?.id);

/** One leg of the journey: choose a route, then one of its stops. */
function LegPicker({ title, direction, leg, onChange }: { title: string; direction: 'pickup' | 'drop'; leg: Leg; onChange: (l: Leg) => void }) {
  const routes = useAsync(async () => (await api.get<{ routes: RouteRow[] }>('/transport-routes', { direction, status: 'active', limit: 100 })).data.routes ?? [], [direction]);
  const chosen = (routes.data ?? []).find((r) => idOf(r) === leg.routeId);
  return (
    <Card>
      <SectionTitle>{title}</SectionTitle>
      {routes.error ? <ErrorBanner error={routes.error} onRetry={routes.reload} /> : routes.loading ? <Loading /> : (
        <>
          <ChipRow>
            <Chip label="None" selected={!leg.routeId} onPress={() => onChange({})} />
            {(routes.data ?? []).map((r) => <Chip key={idOf(r)} label={`${r.name}${r.startTime ? ` · ${r.startTime}` : ''}`} selected={leg.routeId === idOf(r)} onPress={() => onChange({ routeId: idOf(r) })} />)}
          </ChipRow>
          {!(routes.data ?? []).length ? <T variant="caption">No active {humanize(direction).toLowerCase()} routes yet.</T> : null}
          {chosen ? (
            <>
              <T variant="caption">Stop</T>
              <ChipRow>{[...(chosen.stops ?? [])].sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0)).map((s) => <Chip key={idOf(s)} label={s.name} selected={leg.stopId === idOf(s)} onPress={() => onChange({ routeId: leg.routeId, stopId: idOf(s) })} />)}</ChipRow>
            </>
          ) : null}
        </>
      )}
    </Card>
  );
}

/** Put a child on the bus: student, session, and a pickup and/or drop route with its stop. */
export function AssignTransportScreen(_: CustomScreenProps) {
  const nav = useAppNav();
  const [studentId, setStudentId] = useState('');
  const [sessionId, setSessionId] = useState('');
  const [pickup, setPickup] = useState<Leg>({});
  const [drop, setDrop] = useState<Leg>({});
  const [busy, setBusy] = useState(false);
  const ctx = { params: {} };
  const submit = async () => {
    const v = { studentId, academicSessionId: sessionId, pickup, drop };
    const problem = assignmentProblem(v); if (problem) { alertInfo('Not yet', problem); return; }
    setBusy(true);
    try { await api.post('/student-transport-assignments', assignmentBody(v as any)); alertInfo('Saved', 'The child is on the bus.'); nav.goBack(); } catch (e) { alertError(e); } finally { setBusy(false); }
  };
  return (
    <Screen keyboard>
      <FieldRenderer field={{ kind: 'lookup', name: 'studentId', label: 'Student', required: true, source: studentSource }} value={studentId} onChange={setStudentId} ctx={ctx} />
      <FieldRenderer field={{ kind: 'lookup', name: 'academicSessionId', label: 'Academic session', required: true, source: academicSessionSource }} value={sessionId} onChange={setSessionId} ctx={ctx} />
      <LegPicker title="Morning pickup (home to school)" direction="pickup" leg={pickup} onChange={setPickup} />
      <LegPicker title="Afternoon drop (school to home)" direction="drop" leg={drop} onChange={setDrop} />
      <Button title="Assign to bus" onPress={submit} loading={busy} />
    </Screen>
  );
}
