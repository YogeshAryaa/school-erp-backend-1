import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { list } from '../../api/client';
import { getId } from '../../lib/format';
import { Chip, ChipRow, ErrorBanner, ListItem, Loading, T, TextField } from '../../ui';

export type PickedStudent = { id: string; name: string; admissionNumber?: string };
export const studentName = (s: any): string => [s?.firstName, s?.lastName].filter(Boolean).join(' ') || 'Student';

/** Search-as-you-type student chooser for hand-written screens (name or admission number). */
export function StudentPicker({ value, onPick }: { value: PickedStudent | null; onPick: (s: PickedStudent | null) => void }) {
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(undefined);
  useEffect(() => {
    if (value || q.trim().length < 2) { setRows([]); return; }
    let live = true; setBusy(true);
    const t = setTimeout(() => {
      list('/students', { q: q.trim(), limit: 8, status: 'active' }).then((r) => { if (live) { setRows(r.items); setError(undefined); } }).catch((e) => { if (live) setError(e); }).finally(() => { if (live) setBusy(false); });
    }, 300);
    return () => { live = false; clearTimeout(t); };
  }, [q, value]);
  if (value) return <View><T variant="label">Student</T><ChipRow><Chip label={`${value.name}${value.admissionNumber ? ` · ${value.admissionNumber}` : ''}  ✕`} selected onPress={() => { onPick(null); setQ(''); }} /></ChipRow></View>;
  return (
    <View>
      <TextField label="Student (name or admission number)" value={q} onChangeText={setQ} autoCapitalize="none" />
      {error ? <ErrorBanner error={error} /> : null}
      {busy ? <Loading /> : rows.map((s) => <ListItem key={getId(s)} icon="person-outline" title={studentName(s)} subtitle={s.admissionNumber} onPress={() => onPick({ id: getId(s), name: studentName(s), admissionNumber: s.admissionNumber })} />)}
    </View>
  );
}
