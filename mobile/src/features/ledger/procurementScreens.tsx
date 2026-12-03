import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { api } from '../../api/client';
import type { CustomScreenProps, FieldDef, LookupSource } from '../../engine/types';
import { FieldRenderer } from '../../engine/fields';
import { formatDate, formatMoney, humanize, statusTone, todayISO } from '../../lib/format';
import { useAppNav } from '../../nav/useAppNav';
import { Badge, Button, Card, Chip, ChipRow, EmptyState, ErrorBanner, ListItem, Loading, Screen, SectionTitle, T, TextField, alertError, alertInfo, useAsync } from '../../ui';
import { GST_OPTIONS, type InvoiceRow, type OrderRow, type PoLine, type ReceiptRow, invoiceBody, invoiceLines, invoiceProblem, invoiceRowsFor, lineTotals, orderBody, orderProblem, receiptBody, receiptProblem, receiptRowsFor, rowsFromRequisition, rupeeText, sumLines, wholeNumber } from './procurementLogic';

const idOf = (r: any) => String(r?._id ?? r?.id);
const ctx = { params: {} };
const dateField = (name: string, label: string, required = false): FieldDef => ({ kind: 'date', name, label, required });
export const procVendorSource: LookupSource = { path: '/vendors', query: { status: 'active' }, label: (r) => r?.name ?? 'Vendor' };

/** Pick one purchase order from the ones in the given states. */
function OrderPicker({ statuses, value, onPick, empty }: { statuses: ('issued' | 'partially_received' | 'received')[]; value?: string; onPick: (po: any) => void; empty: string }) {
  const list = useAsync(async () => {
    const out: any[] = [];
    for (const s of statuses) out.push(...((await api.get<{ orders: any[] }>('/purchase-orders', { status: s, limit: 100 })).data.orders ?? []));
    return out;
  }, [statuses.join(',')]);
  if (list.error) return <ErrorBanner error={list.error} onRetry={list.reload} />;
  if (list.loading) return <Loading />;
  if (!(list.data ?? []).length) return <EmptyState icon="document-text-outline" title="Nothing here" message={empty} />;
  return <>{(list.data ?? []).map((po) => <ListItem key={idOf(po)} title={`${po.number ?? 'Order'}`} subtitle={`${formatMoney(po.totalMinor)} · ${humanize(po.status ?? '')}`} badge={value === idOf(po) ? { text: 'Selected', tone: 'info' } : undefined} onPress={() => onPick(po)} />)}</>;
}

/** New purchase order from an approved request: items come across with their estimated prices; the price and GST can be changed per line. */
export function NewOrderScreen(_: CustomScreenProps) {
  const nav = useAppNav();
  const reqs = useAsync(async () => (await api.get<{ requisitions: any[] }>('/purchase-requisitions', { status: 'approved', limit: 100 })).data.requisitions ?? [], []);
  const [req, setReq] = useState<any>(null);
  const [vendorId, setVendorId] = useState('');
  const [rows, setRows] = useState<OrderRow[]>([]);
  const [expectedDate, setExpected] = useState('');
  const [terms, setTerms] = useState('');
  const [place, setPlace] = useState('');
  const [busy, setBusy] = useState(false);
  const patch = (i: number, p: Partial<OrderRow>) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const total = sumLines(rows.map((r) => ({ quantity: wholeNumber(r.quantity) ?? 0, unitPriceMinor: rupeeText(r.price) ?? 0, taxBp: Number(r.taxBp) || 0 })));

  const choose = async (r: any) => {
    try { const full = (await api.get<{ requisition: any }>(`/purchase-requisitions/${idOf(r)}`)).data.requisition; setReq(full); setRows(rowsFromRequisition(full?.items)); } catch (e) { alertError(e); }
  };
  const submit = async () => {
    const v = { requisitionId: req ? idOf(req) : undefined, vendorId, rows }; const p = orderProblem(v); if (p) { alertInfo('Not yet', p); return; }
    setBusy(true);
    try { await api.post('/purchase-orders', orderBody({ ...v, requisitionId: idOf(req), expectedDate, terms, deliveryLocation: place })); alertInfo('Order created', 'It is a draft until you issue it.'); nav.goBack(); } catch (e) { alertError(e); } finally { setBusy(false); }
  };

  if (!req) {
    return (
      <Screen onRefresh={reqs.reload} refreshing={reqs.refreshing}>
        <SectionTitle>Choose an approved request</SectionTitle>
        {reqs.error ? <ErrorBanner error={reqs.error} onRetry={reqs.reload} /> : reqs.loading ? <Loading /> : (reqs.data ?? []).length ? (reqs.data ?? []).map((r) => <ListItem key={idOf(r)} title={`${r.number ?? 'Request'}`} subtitle={r.purpose} amount={formatMoney(r.totalMinor)} onPress={() => choose(r)} />) : <EmptyState icon="checkmark-done-outline" title="No approved requests" message="Requests appear here once they are approved and before they are ordered." />}
      </Screen>
    );
  }
  return (
    <Screen keyboard>
      <Card><T bold>{req.number}</T><T variant="caption">{req.purpose}</T><T variant="caption">Approved: {formatMoney(req.totalMinor)}</T><Button title="Choose another request" variant="ghost" small onPress={() => setReq(null)} /></Card>
      <FieldRenderer field={{ kind: 'lookup', name: 'vendorId', label: 'Vendor', required: true, source: procVendorSource }} value={vendorId} onChange={setVendorId} ctx={ctx} />
      <SectionTitle>Lines</SectionTitle>
      {rows.map((r, i) => (
        <Card key={i}>
          <T bold>{r.description}</T>
          <TextField label={`Quantity (${r.unit})`} value={r.quantity} onChangeText={(x) => patch(i, { quantity: x })} keyboardType="numeric" />
          <TextField label="Price per unit (₹)" value={r.price} onChangeText={(x) => patch(i, { price: x })} keyboardType="decimal-pad" />
          <T variant="caption">GST</T>
          <ChipRow>{GST_OPTIONS.map((g) => <Chip key={g.value} label={g.label} selected={r.taxBp === g.value} onPress={() => patch(i, { taxBp: g.value })} />)}</ChipRow>
          <T variant="caption">Line total {formatMoney(lineTotals(wholeNumber(r.quantity) ?? 0, rupeeText(r.price) ?? 0, Number(r.taxBp) || 0).totalMinor)}</T>
        </Card>
      ))}
      <Card><T bold>Order total {formatMoney(total)}</T><T variant="caption">The server refuses an order that is above the approved amount by more than the allowed margin.</T></Card>
      <FieldRenderer field={dateField('expectedDate', 'Expected delivery')} value={expectedDate} onChange={setExpected} ctx={ctx} />
      <TextField label="Delivery location (optional)" value={place} onChangeText={setPlace} />
      <TextField label="Terms (optional)" value={terms} onChangeText={setTerms} multiline />
      <Button title="Create order" onPress={submit} loading={busy} />
    </Screen>
  );
}

/** Record a delivery against an issued order. Accepted is worked out as received minus rejected. */
export function ReceiveGoodsScreen(_: CustomScreenProps) {
  const nav = useAppNav();
  const [poId, setPoId] = useState<string>('');
  const po = useAsync(async () => (poId ? (await api.get<{ order: any }>(`/purchase-orders/${poId}`)).data.order : null), [poId], !!poId);
  const [rows, setRows] = useState<ReceiptRow[]>([]);
  const [date, setDate] = useState(todayISO());
  const [note, setNote] = useState('');
  const [dn, setDn] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<any>(null);
  const lines: PoLine[] = po.data?.lines ?? [];
  const patch = (no: number, p: Partial<ReceiptRow>) => setRows((r) => r.map((x) => (x.poLineNo === no ? { ...x, ...p } : x)));

  useEffect(() => { if (po.data) setRows(receiptRowsFor(po.data.lines)); }, [po.data?._id ?? po.data?.id]);
  const pick = (o: any) => setPoId(idOf(o));
  const submit = async () => {
    const problem = receiptProblem(lines, rows, date); if (problem) { alertInfo('Not yet', problem); return; }
    setBusy(true);
    try { const res = await api.post<{ receipt: any; effects?: any }>('/goods-receipts', receiptBody({ purchaseOrderId: poId, receivedDate: date, deliveryNoteNo: dn, notes: note, rows })); setDone(res.data); } catch (e) { alertError(e); } finally { setBusy(false); }
  };

  if (done) {
    const errs: string[] = done.receipt?.effects?.errors ?? [];
    return (<Screen><Card><T variant="h2" tone="success">Delivery recorded</T><T>{done.receipt?.number}</T>{errs.length ? <><T tone="danger">The delivery is saved, but stock or asset records were not all created:</T>{errs.map((e) => <T key={e} tone="danger">• {e}</T>)}<T variant="caption">Open the receipt and use "Retry stock and asset records".</T></> : <T tone="muted">Stock and asset records were updated.</T>}</Card><Button title="Done" onPress={() => nav.goBack()} /></Screen>);
  }
  if (!poId) return <Screen><SectionTitle>Which order was delivered?</SectionTitle><OrderPicker statuses={['issued', 'partially_received']} onPick={pick} empty="No issued orders are waiting for goods." /></Screen>;
  if (po.loading) return <Screen><Loading /></Screen>;
  if (po.error) return <Screen><ErrorBanner error={po.error} onRetry={po.reload} /></Screen>;
  return (
    <Screen keyboard>
      <Card><T bold>{po.data?.number}</T><Button title="Choose another order" variant="ghost" small onPress={() => { setPoId(''); setRows([]); }} /></Card>
      <FieldRenderer field={dateField('receivedDate', 'Date received', true)} value={date} onChange={setDate} ctx={ctx} />
      <TextField label="Delivery note number (optional)" value={dn} onChangeText={setDn} />
      {rows.map((r) => { const l = lines.find((x) => x.lineNo === r.poLineNo); const rej = wholeNumber(r.rejected || '0') ?? 0; return (
        <Card key={r.poLineNo}>
          <T bold>{l?.description}</T><T variant="caption">{l?.remainingQty} {l?.unit} still to receive</T>
          <TextField label="Received" value={r.received} onChangeText={(x) => patch(r.poLineNo, { received: x })} keyboardType="numeric" />
          <TextField label="Of which rejected (damaged or wrong)" value={r.rejected} onChangeText={(x) => patch(r.poLineNo, { rejected: x })} keyboardType="numeric" />
          {rej > 0 ? <TextField label="Why rejected (required)" value={r.reason} onChangeText={(x) => patch(r.poLineNo, { reason: x })} /> : null}
        </Card>); })}
      <TextField label="Notes (optional)" value={note} onChangeText={setNote} multiline />
      <T variant="caption">Leave a line empty if nothing arrived for it.</T>
      <Button title="Record delivery" onPress={submit} loading={busy} />
    </Screen>
  );
}

/** Enter a vendor's bill. The server matches it against the order and the goods accepted; a mismatch puts it on hold for someone allowed to override. */
export function EnterBillScreen(_: CustomScreenProps) {
  const nav = useAppNav();
  const [poId, setPoId] = useState('');
  const po = useAsync(async () => (poId ? (await api.get<{ order: any }>(`/purchase-orders/${poId}`)).data.order : null), [poId], !!poId);
  const [rows, setRows] = useState<InvoiceRow[]>([]);
  const [number, setNumber] = useState('');
  const [invDate, setInvDate] = useState(todayISO());
  const [dueDate, setDueDate] = useState('');
  const [declared, setDeclared] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<any>(null);
  const lines: PoLine[] = po.data?.lines ?? [];
  const patch = (no: number, p: Partial<InvoiceRow>) => setRows((r) => r.map((x) => (x.poLineNo === no ? { ...x, ...p } : x)));
  useEffect(() => { if (po.data) setRows(invoiceRowsFor(po.data.lines)); }, [po.data?._id ?? po.data?.id]);
  const computed = invoiceLines(rows).reduce((s, l) => s + lineTotals(l.quantity, l.unitPriceMinor, l.taxBp).totalMinor, 0);

  const submit = async () => {
    const v = { purchaseOrderId: poId, number, invoiceDate: invDate, dueDate, declared, rows }; const p = invoiceProblem(v); if (p) { alertInfo('Not yet', p); return; }
    setBusy(true);
    try { setDone((await api.post<{ invoice: any }>('/vendor-invoices', invoiceBody(v))).data.invoice); } catch (e) { alertError(e); } finally { setBusy(false); }
  };

  if (done) {
    const issues: any[] = done.match?.issues ?? [];
    return (<Screen><Card><T variant="h2" tone={done.status === 'matched' ? 'success' : 'danger'}>{done.status === 'matched' ? 'Bill matched' : 'Bill put on hold'}</T><T>{done.number} · {formatMoney(done.totalMinor)}</T>{issues.map((i, k) => <T key={k} tone="danger">• {i.message}</T>)}{done.status !== 'matched' ? <T variant="caption">{done.match?.overridable ? 'Price, tax or total differences can be approved by someone allowed to override the match.' : 'It bills goods not yet received and accepted. Record the delivery, then re-match the bill.'}</T> : null}</Card><Button title="Done" onPress={() => nav.goBack()} /></Screen>);
  }
  if (!poId) return <Screen><SectionTitle>Which order is this bill for?</SectionTitle><OrderPicker statuses={['partially_received', 'received']} onPick={(o) => setPoId(idOf(o))} empty="Bills can be entered once goods have been received on an order." /></Screen>;
  if (po.loading) return <Screen><Loading /></Screen>;
  if (po.error) return <Screen><ErrorBanner error={po.error} onRetry={po.reload} /></Screen>;
  return (
    <Screen keyboard>
      <Card><T bold>{po.data?.number}</T><Button title="Choose another order" variant="ghost" small onPress={() => { setPoId(''); setRows([]); }} /></Card>
      <TextField label="Vendor's invoice number" value={number} onChangeText={setNumber} required />
      <FieldRenderer field={dateField('invoiceDate', 'Invoice date', true)} value={invDate} onChange={setInvDate} ctx={ctx} />
      <FieldRenderer field={dateField('dueDate', 'Due date (optional)')} value={dueDate} onChange={setDueDate} ctx={ctx} />
      {rows.map((r) => { const l = lines.find((x) => x.lineNo === r.poLineNo); return (
        <Card key={r.poLineNo}>
          <T bold>{l?.description}</T><T variant="caption">{(l?.acceptedQty ?? 0) - (l?.billedQty ?? 0)} accepted and not yet billed · order price {formatMoney(l?.unitPriceMinor)}</T>
          <TextField label="Quantity billed" value={r.quantity} onChangeText={(x) => patch(r.poLineNo, { quantity: x })} keyboardType="numeric" />
          <TextField label="Unit price on the bill (₹)" value={r.price} onChangeText={(x) => patch(r.poLineNo, { price: x })} keyboardType="decimal-pad" />
          <ChipRow>{GST_OPTIONS.map((g) => <Chip key={g.value} label={g.label} selected={r.taxBp === g.value} onPress={() => patch(r.poLineNo, { taxBp: g.value })} />)}</ChipRow>
        </Card>); })}
      <Card><T>Calculated from the lines: <T bold>{formatMoney(computed)}</T></T></Card>
      <TextField label="Total printed on the bill (₹)" value={declared} onChangeText={setDeclared} keyboardType="decimal-pad" required help="Must agree with the lines; the server flags a difference." />
      <Button title="Submit bill" onPress={submit} loading={busy} />
    </Screen>
  );
}
