import React, { useState } from 'react';
import { api } from '../../api/client';
import type { CustomScreenProps } from '../../engine/types';
import { FieldRenderer } from '../../engine/fields';
import { formatDate, humanize, statusTone } from '../../lib/format';
import { Badge, Button, Card, EmptyState, ErrorBanner, Loading, Screen, SectionTitle, T, TextField, alertError, alertInfo, useAsync } from '../../ui';
import { vehicleSource } from './sources';
import { maintenanceDoneBody } from './tripLogic';

const idOf = (r: any) => String(r?._id ?? r?.id);

/** Pick a vehicle, see its scheduled servicing, and mark a job done with the odometer reading. */
export function MaintenanceJobsScreen(_: CustomScreenProps) {
  const [vehicleId, setVehicleId] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [odo, setOdo] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const jobs = useAsync(async () => (vehicleId ? (await api.get<{ maintenance: any[] }>(`/vehicles/${vehicleId}/maintenance`)).data.maintenance ?? [] : []), [vehicleId], !!vehicleId);

  const done = async (jobId: string) => {
    const body = maintenanceDoneBody(odo, notes);
    if (typeof body === 'string') { alertInfo('Not yet', body); return; }
    setBusy(true);
    try { await api.post(`/vehicles/${vehicleId}/maintenance/${jobId}/complete`, body); setOpen(null); setOdo(''); setNotes(''); await jobs.reload(); } catch (e) { alertError(e); } finally { setBusy(false); }
  };

  return (
    <Screen keyboard>
      <FieldRenderer field={{ kind: 'lookup', name: 'vehicleId', label: 'Vehicle', source: { ...vehicleSource, query: undefined } }} value={vehicleId} onChange={(v) => { setVehicleId(v); setOpen(null); }} ctx={{ params: {} }} />
      {!vehicleId ? <EmptyState icon="construct-outline" title="Choose a vehicle" message="Its scheduled servicing will show here." /> : jobs.error ? <ErrorBanner error={jobs.error} onRetry={jobs.reload} /> : jobs.loading ? <Loading /> : (
        <>
          <SectionTitle>Maintenance</SectionTitle>
          {(jobs.data ?? []).length === 0 ? <T tone="muted">Nothing scheduled for this vehicle.</T> : (jobs.data ?? []).map((j) => (
            <Card key={idOf(j)}>
              <T bold>{j.type}</T>
              <T variant="caption">{[j.dueDate ? `Due ${formatDate(j.dueDate)}` : '', j.dueKm != null ? `at ${j.dueKm} km` : ''].filter(Boolean).join(' ')}</T>
              <Badge text={humanize(j.status ?? '')} tone={statusTone(j.status)} />
              {j.status === 'scheduled' ? (open === idOf(j) ? (
                <>
                  <TextField label="Odometer now (km, optional)" value={odo} onChangeText={setOdo} keyboardType="numeric" />
                  <TextField label="Notes (optional)" value={notes} onChangeText={setNotes} multiline />
                  <Button title="Mark done" onPress={() => done(idOf(j))} loading={busy} />
                </>
              ) : <Button title="Mark done" small variant="secondary" onPress={() => setOpen(idOf(j))} />) : null}
            </Card>
          ))}
        </>
      )}
    </Screen>
  );
}
