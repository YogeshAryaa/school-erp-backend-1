import React, { useState } from 'react';
import { View } from 'react-native';
import { api } from '../api/client';
import { formatMoney } from '../lib/format';
import { findScreen } from '../registry';
import { Badge, Button, Card, EmptyState, ErrorBanner, KeyValue, Loading, Screen, SectionTitle, Stat, StatGrid, T, useAsync } from '../ui';
import { renderValue } from './autoRender';
import { FieldRenderer } from './fields';
import { buildQuery, initialValues, validateFields } from './formData';
import { resolve } from './ResourceList';
import type { Ctx, ReportColumn, ReportDef } from './types';

const cell = (col: ReportColumn, r: any) => {
  const v = col.value(r);
  if (col.format === 'money') return renderValue(v, 'money');
  if (col.format === 'number') return { text: v === null || v === undefined ? '—' : String(v) };
  return renderValue(v, col.format ?? 'text');
};

export function ReportScreenHost({ moduleKey, screenId, params }: { moduleKey: string; screenId: string; params: Record<string, string> }) {
  const def = findScreen(moduleKey, screenId) as ReportDef | undefined;
  const ctx: Ctx = { params };
  const fields = def?.params ?? [];
  const [values, setValues] = useState(() => initialValues(fields));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [applied, setApplied] = useState<Record<string, string> | null>(() => (fields.length && def?.manual !== false ? null : {}));
  const state = useAsync(async () => {
    const { data } = await api.get(resolve(def!.path, ctx) as string, applied ?? {});
    return data;
  }, [moduleKey, screenId, JSON.stringify(applied)], !!def && applied !== null);

  if (!def) return <EmptyState title="Report not found" />;
  const run = () => {
    const e = validateFields(fields, values);
    setErrors(e);
    if (!Object.keys(e).length) setApplied(buildQuery(fields, values));
  };
  const data = state.data;
  return (
    <Screen onRefresh={applied ? state.reload : undefined} refreshing={state.refreshing}>
      {def.note ? <Card><T variant="caption">{def.note}</T></Card> : null}
      {fields.length ? (
        <Card>
          {fields.map((f) => <FieldRenderer key={f.name} field={f} value={values[f.name]} onChange={(v) => setValues((s) => ({ ...s, [f.name]: v }))} error={errors[f.name]} ctx={ctx} />)}
          <Button title={applied ? 'Update report' : 'Run report'} onPress={run} loading={state.loading || state.refreshing} />
        </Card>
      ) : null}
      {state.loading ? <Loading /> : state.error ? <ErrorBanner error={state.error} onRetry={state.reload} /> : null}
      {data ? (
        <View>
          {def.summary ? <StatGrid>{def.summary(data).map((s) => <Stat key={s.label} label={s.label} value={s.format === 'money' ? formatMoney(Number(s.value)) : String(s.value ?? '—')} />)}</StatGrid> : null}
          {(def.tables ?? []).map((t) => {
            const rows = t.rows(data) ?? [];
            return (
              <View key={t.title}>
                <SectionTitle>{t.title}</SectionTitle>
                {rows.length === 0 ? <T variant="caption">No rows</T> : rows.map((r, i) => (
                  <Card key={i}>
                    {t.columns.map((col, ci) => { const c = cell(col, r); return <KeyValue key={col.label} label={col.label} last={ci === t.columns.length - 1} value={(c as any).status ? <Badge text={c.text} tone={(c as any).tone} /> : c.text} />; })}
                  </Card>
                ))}
              </View>
            );
          })}
          {!def.summary && !def.tables ? <Card><T>{JSON.stringify(data, null, 2)}</T></Card> : null}
        </View>
      ) : null}
    </Screen>
  );
}
