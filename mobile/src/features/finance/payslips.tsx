import React, { useState } from 'react';
import { View } from 'react-native';
import { api } from '../../api/client';
import type { CustomScreenProps } from '../../engine/types';
import { downloadAndShare } from '../../lib/files';
import { formatDate, formatMoney } from '../../lib/format';
import { Button, Card, EmptyState, ErrorBanner, KeyValue, Loading, Screen, SectionTitle, T, alertError, useAsync } from '../../ui';

type Line = { code?: string; name?: string; amountMinor?: number };
type Slip = { period: string; runNumber?: number; earnings?: Line[]; deductions?: Line[]; grossMinor?: number; deductionsMinor?: number; netMinor?: number; paidAt?: string; paymentReference?: string };

/** The signed-in staff member's own payslips (only appear once the payroll run is paid). */
export function MyPayslipsScreen(_: CustomScreenProps) {
  const state = useAsync(async () => (await api.get<{ payslips: Slip[] }>('/payslips/mine')).data.payslips ?? [], []);
  const [open, setOpen] = useState('');
  return (
    <Screen onRefresh={state.reload} refreshing={state.refreshing}>
      {state.error ? <ErrorBanner error={state.error} onRetry={state.reload} /> : null}
      {state.loading ? <Loading /> : (state.data ?? []).length === 0 && !state.error ? <EmptyState icon="receipt-outline" title="No payslips yet" message="A payslip appears here once that month's salary has been paid." /> : (state.data ?? []).map((s) => (
        <Card key={s.period} onPress={() => setOpen(open === s.period ? '' : s.period)}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><T bold>{s.period}</T><T bold>{formatMoney(s.netMinor)}</T></View>
          <T variant="caption">Net pay{s.paidAt ? ` · paid ${formatDate(s.paidAt)}` : ''}</T>
          {open === s.period ? (
            <View style={{ marginTop: 8 }}>
              <SectionTitle>Earnings</SectionTitle>
              {(s.earnings ?? []).map((l, i) => <KeyValue key={i} label={l.name ?? l.code ?? 'Earning'} value={formatMoney(l.amountMinor)} />)}
              <KeyValue label="Gross" value={formatMoney(s.grossMinor)} />
              <SectionTitle>Deductions</SectionTitle>
              {(s.deductions ?? []).length === 0 ? <T variant="caption">None</T> : (s.deductions ?? []).map((l, i) => <KeyValue key={i} label={l.name ?? l.code ?? 'Deduction'} value={formatMoney(l.amountMinor)} />)}
              <KeyValue label="Total deductions" value={formatMoney(s.deductionsMinor)} last />
              <View style={{ marginTop: 8 }}><Button title="Download payslip (PDF)" variant="secondary" small onPress={async () => { try { await downloadAndShare('/payslips/mine/pdf', { query: { period: s.period }, filename: `payslip-${s.period}` }); } catch (e) { alertError(e); } }} /></View>
            </View>
          ) : null}
        </Card>
      ))}
    </Screen>
  );
}
