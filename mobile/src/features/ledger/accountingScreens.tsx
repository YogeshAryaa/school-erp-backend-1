import React, { useState } from 'react';
import { api } from '../../api/client';
import type { CustomScreenProps } from '../../engine/types';
import { formatDate, formatMoney, humanize, statusTone } from '../../lib/format';
import { Badge, Button, Card, Chip, ChipRow, EmptyState, ErrorBanner, Loading, Screen, SectionTitle, T, TextField, alertError, alertInfo, confirmAsync, useAsync } from '../../ui';
import { budgetBody } from './accountingLogic';

const idOf = (r: any) => String(r?._id ?? r?.id);

function useYears() { return useAsync(async () => (await api.get<{ financialYears: any[] }>('/accounting/financial-years')).data.financialYears ?? [], []); }

function YearChips({ years, value, onPick }: { years: any[]; value: string; onPick: (id: string) => void }) {
  return <ChipRow>{years.map((y) => <Chip key={idOf(y)} label={`${y.name}${y.status === 'closed' ? ' (closed)' : ''}`} selected={value === idOf(y)} onPress={() => onPick(idOf(y))} />)}</ChipRow>;
}

/** Month-by-month locks for a financial year. Locking stops further postings; reopening needs a reason. */
export function PeriodsScreen(_: CustomScreenProps) {
  const years = useYears();
  const [yearId, setYearId] = useState('');
  const [reopen, setReopen] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const periods = useAsync(async () => (yearId ? (await api.get<{ periods: any[] }>('/accounting/periods', { financialYearId: yearId })).data.periods ?? [] : []), [yearId], !!yearId);

  const lock = async (id: string, name: string) => {
    if (!(await confirmAsync(`Lock ${name}?`, 'No more vouchers can be posted in this month until it is reopened.', 'Lock'))) return;
    setBusy(true); try { await api.post(`/accounting/periods/${id}/lock`); await periods.reload(); } catch (e) { alertError(e); } finally { setBusy(false); }
  };
  const doReopen = async (id: string) => {
    if (reason.trim().length < 5) { alertInfo('Not yet', 'Give a reason (at least 5 characters).'); return; }
    setBusy(true); try { await api.post(`/accounting/periods/${id}/reopen`, { reason: reason.trim() }); setReopen(null); setReason(''); await periods.reload(); } catch (e) { alertError(e); } finally { setBusy(false); }
  };

  return (
    <Screen keyboard onRefresh={periods.reload} refreshing={periods.refreshing}>
      {years.error ? <ErrorBanner error={years.error} onRetry={years.reload} /> : years.loading ? <Loading /> : <YearChips years={years.data ?? []} value={yearId} onPick={(id) => { setYearId(id); setReopen(null); }} />}
      {!yearId ? <EmptyState icon="calendar-outline" title="Choose a financial year" /> : periods.error ? <ErrorBanner error={periods.error} onRetry={periods.reload} /> : periods.loading ? <Loading /> : (periods.data ?? []).map((p) => (
        <Card key={idOf(p)}>
          <T bold>{p.name}</T><T variant="caption">{formatDate(p.startDate)} to {formatDate(p.endDate)}</T>
          <Badge text={humanize(p.status ?? '')} tone={statusTone(p.status === 'locked' ? 'closed' : 'open')} />
          {p.status === 'open' ? <Button title="Lock this month" small variant="secondary" onPress={() => lock(idOf(p), p.name)} loading={busy} /> : null}
          {p.status === 'locked' ? (reopen === idOf(p) ? (<><TextField label="Reason for reopening (required)" value={reason} onChangeText={setReason} multiline /><Button title="Reopen" small onPress={() => doReopen(idOf(p))} loading={busy} /></>) : <Button title="Reopen" small variant="ghost" onPress={() => setReopen(idOf(p))} />) : null}
        </Card>
      ))}
    </Screen>
  );
}

/** Yearly budgets on income and expenditure accounts. Amounts you type are saved; budgets already set stay as they are. */
export function BudgetsScreen(_: CustomScreenProps) {
  const years = useYears();
  const [yearId, setYearId] = useState('');
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const data = useAsync(async () => {
    if (!yearId) return null;
    const [inc, exp, bud] = await Promise.all([
      api.get<{ accounts: any[] }>('/accounting/accounts', { type: 'income', postable: 'true', status: 'active' }),
      api.get<{ accounts: any[] }>('/accounting/accounts', { type: 'expense', postable: 'true', status: 'active' }),
      api.get<{ budgets: any[]; totalMinor: number }>('/accounting/budgets', { financialYearId: yearId }),
    ]);
    return { income: inc.data.accounts ?? [], expense: exp.data.accounts ?? [], budgets: new Map((bud.data.budgets ?? []).map((b) => [String(b.accountId), b.amountMinor as number])), total: bud.data.totalMinor ?? 0 };
  }, [yearId], !!yearId);
  const year = (years.data ?? []).find((y) => idOf(y) === yearId);
  const locked = year?.status === 'closed';

  const save = async () => {
    const body = budgetBody(yearId, edits); if (typeof body === 'string') { alertInfo('Not yet', body); return; }
    setBusy(true); try { await api.put('/accounting/budgets', body); setEdits({}); await data.reload(); alertInfo('Saved'); } catch (e) { alertError(e); } finally { setBusy(false); }
  };
  const rows = (title: string, list: any[]) => (
    <>
      <SectionTitle>{title}</SectionTitle>
      {list.length ? list.map((a) => (
        <TextField key={idOf(a)} label={`${a.code} · ${a.name}${data.data?.budgets.has(idOf(a)) ? ` (now ${formatMoney(data.data.budgets.get(idOf(a)))})` : ''}`} value={edits[idOf(a)] ?? ''} onChangeText={(x) => setEdits((e) => ({ ...e, [idOf(a)]: x }))} keyboardType="decimal-pad" placeholder="₹ for the year" />
      )) : <T tone="muted">No accounts of this kind.</T>}
    </>
  );

  return (
    <Screen keyboard onRefresh={data.reload} refreshing={data.refreshing}>
      {years.error ? <ErrorBanner error={years.error} onRetry={years.reload} /> : years.loading ? <Loading /> : <YearChips years={years.data ?? []} value={yearId} onPick={(id) => { setYearId(id); setEdits({}); }} />}
      {!yearId ? <EmptyState icon="wallet-outline" title="Choose a financial year" /> : data.error ? <ErrorBanner error={data.error} onRetry={data.reload} /> : data.loading || !data.data ? <Loading /> : (
        <>
          <Card><T bold>Total budget {formatMoney(data.data.total)}</T>{locked ? <T tone="danger">This year is closed; budgets cannot be changed.</T> : <T variant="caption">Leave a box empty to keep its current budget. A budget cannot be removed here.</T>}</Card>
          {rows('Income', data.data.income)}{rows('Expenditure', data.data.expense)}
          {!locked ? <Button title="Save budgets" onPress={save} loading={busy} /> : null}
        </>
      )}
    </Screen>
  );
}

/** One-time: creates the standard chart of accounts for an Indian school. Existing accounts are kept. */
export function SetupChartScreen(_: CustomScreenProps) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ created?: number; total?: number } | null>(null);
  const run = async () => {
    if (!(await confirmAsync('Create the standard chart?', 'Accounts that already exist are left as they are.', 'Create'))) return;
    setBusy(true); try { setResult((await api.post<{ created: number; total: number }>('/accounting/accounts/bootstrap-defaults')).data); } catch (e) { alertError(e); } finally { setBusy(false); }
  };
  return (
    <Screen>
      <Card><T bold>Standard chart of accounts</T><T variant="caption">Adds the usual groups and accounts for a school (fees, salaries, bank, payables…). You can add or change accounts afterwards.</T></Card>
      {result ? <Card><T tone="success" bold>Done</T><T>{result.created ?? 0} accounts added; {result.total ?? 0} accounts in the chart now.</T></Card> : null}
      <Button title="Set up the standard chart" onPress={run} loading={busy} />
    </Screen>
  );
}
