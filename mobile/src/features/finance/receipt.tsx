import React from 'react';
import { Share, View } from 'react-native';
import { api } from '../../api/client';
import { formatDate, formatMoney, humanize } from '../../lib/format';
import { Button, Card, ErrorBanner, KeyValue, Loading, T, alertError, useAsync } from '../../ui';

export type Receipt = {
  receiptNumber?: string; school?: { name?: string }; student?: { name?: string; admissionNumber?: string } | null; method?: string; reference?: string | null;
  amountPaise?: number; receivedOn?: string; allocations?: { invoiceNumber?: string; label?: string; amountPaise?: number }[]; unallocatedPaise?: number; refundedPaise?: number;
};

/** Plain-text version for sharing (WhatsApp, email). */
export function receiptText(r: Receipt): string {
  const lines = [r.school?.name ?? 'School', `Receipt ${r.receiptNumber ?? ''}`.trim(), `Date: ${formatDate(r.receivedOn)}`];
  if (r.student?.name) lines.push(`Student: ${r.student.name}${r.student.admissionNumber ? ` (${r.student.admissionNumber})` : ''}`);
  lines.push(`Amount: ${formatMoney(r.amountPaise)}`, `Method: ${humanize(r.method ?? '')}${r.reference ? ` · ${r.reference}` : ''}`);
  for (const a of r.allocations ?? []) lines.push(`  ${a.label ?? a.invoiceNumber ?? 'Invoice'}: ${formatMoney(a.amountPaise)}`);
  if (r.unallocatedPaise) lines.push(`Advance / unallocated: ${formatMoney(r.unallocatedPaise)}`);
  if (r.refundedPaise) lines.push(`Refunded: ${formatMoney(r.refundedPaise)}`);
  return lines.join('\n');
}

/** Loads GET …/receipt (JSON, not a PDF) and shows it. `path` is the full receipt route. */
export function ReceiptPanel({ path }: { path: string }) {
  const state = useAsync(async () => (await api.get<{ receipt: Receipt }>(path)).data.receipt, [path]);
  if (state.loading) return <Loading />;
  if (state.error) return <ErrorBanner error={state.error} onRetry={state.reload} />;
  const r = state.data; if (!r) return null;
  return (
    <Card>
      <T variant="h2">{r.school?.name ?? 'Receipt'}</T>
      <T tone="muted">Receipt {r.receiptNumber ?? ''} · {formatDate(r.receivedOn)}</T>
      {r.student?.name ? <KeyValue label="Student" value={`${r.student.name}${r.student.admissionNumber ? ` · ${r.student.admissionNumber}` : ''}`} /> : null}
      <KeyValue label="Amount" value={formatMoney(r.amountPaise)} />
      <KeyValue label="Method" value={`${humanize(r.method ?? '')}${r.reference ? ` · ${r.reference}` : ''}`} />
      {(r.allocations ?? []).map((a, i) => <KeyValue key={i} label={a.label ?? a.invoiceNumber ?? 'Invoice'} value={formatMoney(a.amountPaise)} />)}
      {r.unallocatedPaise ? <KeyValue label="Advance (unallocated)" value={formatMoney(r.unallocatedPaise)} /> : null}
      {r.refundedPaise ? <KeyValue label="Refunded" value={formatMoney(r.refundedPaise)} last /> : null}
      <View style={{ marginTop: 8 }}><Button title="Share receipt" variant="secondary" small onPress={async () => { try { await Share.share({ message: receiptText(r) }); } catch (e) { alertError(e); } }} /></View>
    </Card>
  );
}
