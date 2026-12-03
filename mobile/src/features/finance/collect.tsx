import React, { useState } from 'react';
import { View } from 'react-native';
import { api, list, newIdempotencyKey } from '../../api/client';
import type { CustomScreenProps } from '../../engine/types';
import { formatDate, formatMoney, getId, humanize, isDateOnly, statusTone } from '../../lib/format';
import { Badge, Button, Card, Chip, ChipRow, ErrorBanner, KeyValue, Loading, Screen, SectionTitle, T, TextField, alertError, alertInfo, confirmAsync, useAsync } from '../../ui';
import { StudentPicker, type PickedStudent } from './StudentPicker';
import { ReceiptPanel } from './receipt';
import { OFFLINE_METHODS, amountProblem, buildManualPayment, referenceProblem } from './collectPayloads';

type Inv = { _id?: string; id?: string; invoiceNumber?: string; label?: string; dueDate?: string; balancePaise?: number; totalPaise?: number; state?: string };

/** Front-desk fee collection: pick a student, tick invoices, record cash/cheque/bank/UPI received. */
export function CollectFeeScreen(_: CustomScreenProps) {
  const [student, setStudent] = useState<PickedStudent | null>(null);
  const inv = useAsync(async () => (await list('/fee-invoices', { studentId: student?.id, limit: 100 })).items as Inv[], [student?.id], !!student);
  const open = (inv.data ?? []).filter((i) => (i.balancePaise ?? 0) > 0 && i.state !== 'void');
  const [picked, setPicked] = useState<string[]>([]);
  const [method, setMethod] = useState<(typeof OFFLINE_METHODS)[number]>('cash');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [receivedOn, setReceivedOn] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [key, setKey] = useState(newIdempotencyKey());

  const chosen = open.filter((i) => picked.includes(getId(i)));
  const chosenTotal = chosen.reduce((a, i) => a + (i.balancePaise ?? 0), 0);
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const reset = () => { setStudent(null); setPicked([]); setAmount(''); setReference(''); setReceivedOn(''); setNote(''); setMethod('cash'); setKey(newIdempotencyKey()); };

  const submit = async () => {
    const a = amountProblem(amount); if (a.error) { alertInfo(a.error); return; }
    const refErr = referenceProblem(method, reference); if (refErr) { alertInfo(refErr); return; }
    if (receivedOn.trim() && !isDateOnly(receivedOn.trim())) { alertInfo('Date must look like 2026-04-15'); return; }
    if (!(await confirmAsync('Record this payment?', `${formatMoney(a.paise)} by ${humanize(method)} for ${student?.name}. It cannot be deleted afterwards, only refunded.`, 'Record payment'))) return;
    setBusy(true);
    try {
      const body = buildManualPayment({ studentId: student!.id, method, amountPaise: a.paise!, reference, receivedOn, note, invoices: chosen.map((i) => ({ id: getId(i), balancePaise: i.balancePaise ?? 0 })) });
      const { data } = await api.post<{ payment: { _id?: string; id?: string }; allocationErrors?: { message?: string }[] }>('/payments/manual', body, { idempotencyKey: key });
      setDone(getId(data.payment));
      if (data.allocationErrors?.length) alertInfo('Recorded, but not fully applied', data.allocationErrors.map((e) => e.message).join('\n'));
    } catch (e) { alertError(e); } finally { setBusy(false); }
  };

  if (done) {
    return (
      <Screen>
        <Card><T variant="h2">Payment recorded</T><T tone="muted">The receipt below is ready to share.</T></Card>
        <ReceiptPanel path={`/payments/${done}/receipt`} />
        <Button title="Collect another" onPress={() => { reset(); setDone(null); }} />
      </Screen>
    );
  }
  return (
    <Screen keyboard>
      <StudentPicker value={student} onPick={(s) => { setStudent(s); setPicked([]); }} />
      {student ? (
        <View>
          <SectionTitle>Open invoices</SectionTitle>
          {inv.loading ? <Loading /> : inv.error ? <ErrorBanner error={inv.error} onRetry={inv.reload} /> : open.length === 0 ? <T variant="caption">No dues. A payment can still be recorded as an advance.</T> : open.map((i) => (
            <Card key={getId(i)} onPress={() => toggle(getId(i))}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><T bold style={{ flex: 1 }}>{i.label ?? i.invoiceNumber}</T><Badge text={humanize(i.state ?? '')} tone={statusTone(i.state)} /></View>
              <KeyValue label="Due" value={formatDate(i.dueDate)} /><KeyValue label="Balance" value={formatMoney(i.balancePaise)} last />
              <ChipRow><Chip label={picked.includes(getId(i)) ? 'Selected' : 'Select'} selected={picked.includes(getId(i))} onPress={() => toggle(getId(i))} /></ChipRow>
            </Card>
          ))}
          {chosen.length ? <Button title={`Use selected total ${formatMoney(chosenTotal)}`} variant="secondary" small onPress={() => setAmount(String(chosenTotal / 100))} /> : null}
          <SectionTitle>Payment</SectionTitle>
          <T variant="label">Method</T>
          <ChipRow>{OFFLINE_METHODS.map((m) => <Chip key={m} label={humanize(m)} selected={method === m} onPress={() => setMethod(m)} />)}</ChipRow>
          <View style={{ height: 8 }} />
          <TextField label="Amount received (₹)" value={amount} onChangeText={setAmount} keyboardType="numbers-and-punctuation" />
          <TextField label={method === 'cash' || method === 'other' ? 'Reference (optional)' : 'Cheque / UTR / transaction number'} value={reference} onChangeText={setReference} />
          <TextField label="Received on (blank = today)" value={receivedOn} onChangeText={setReceivedOn} keyboardType="numbers-and-punctuation" placeholder="2026-04-15" />
          <TextField label="Note (optional)" value={note} onChangeText={setNote} maxLength={300} />
          <Button title="Record payment" onPress={submit} loading={busy} />
        </View>
      ) : null}
    </Screen>
  );
}
