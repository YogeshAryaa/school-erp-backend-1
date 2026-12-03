import React, { useState } from 'react';
import { View } from 'react-native';
import { api } from '../../api/client';
import { useAccess } from '../../auth/useAccess';
import { FormBody } from '../../engine/FormScreen';
import type { CustomScreenProps } from '../../engine/types';
import { Button, Card, EmptyState, Screen, SectionTitle, T, alertError, alertInfo, confirmAsync } from '../../ui';
import { generateFields, generateResultText, generateToBody, lateFeeResultText } from './feeSetupLogic';

const ctx0 = { params: {} } as const;

/** Bulk invoice jobs: issue one installment's invoices for everyone assigned to a structure, and add late fees to overdue invoices. */
export function InvoiceJobsScreen(_: CustomScreenProps) {
  const access = useAccess();
  const canGenerate = access.can('fees.invoices.create');
  const canLate = access.can('fees.invoices.adjust');
  const [mode, setMode] = useState<'menu' | 'generate'>('menu');
  const [busy, setBusy] = useState(false);

  if (mode === 'generate') {
    const form = { title: 'Create invoices', submitLabel: 'Create invoices', fields: generateFields(), toBody: generateToBody };
    return (
      <View style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: 16, paddingTop: 8, alignItems: 'flex-end' }}><Button title="Cancel" variant="secondary" small onPress={() => setMode('menu')} /></View>
        <FormBody
          target={{ form, method: 'POST', path: '/fee-invoices/generate', idempotent: false }}
          ctx={ctx0}
          onDone={(r) => { alertInfo('Done', generateResultText(r)); setMode('menu'); }}
        />
      </View>
    );
  }

  const applyLate = async () => {
    if (!(await confirmAsync('Add late fees?', 'Every overdue invoice past the grace period gets the late fee set in school settings, once. This cannot be undone from here.', 'Add late fees'))) return;
    setBusy(true);
    try { const { data } = await api.post('/fee-invoices/apply-late-fees'); alertInfo('Done', lateFeeResultText(data)); } catch (e) { alertError(e); } finally { setBusy(false); }
  };

  if (!canGenerate && !canLate) return <Screen><EmptyState title="Not available" message="You do not have permission to run invoice jobs." /></Screen>;
  return (
    <Screen>
      {canGenerate ? (
        <Card>
          <SectionTitle>Create invoices for an installment</SectionTitle>
          <T tone="muted">Issues the chosen installment's invoice to every student assigned to the fee structure. Students who already have it are skipped, so running it twice is safe.</T>
          <View style={{ height: 12 }} />
          <Button title="Create invoices" icon="documents-outline" onPress={() => setMode('generate')} />
        </Card>
      ) : null}
      {canLate ? (
        <Card>
          <SectionTitle>Late fees</SectionTitle>
          <T tone="muted">Adds the late fee from school settings to invoices that are overdue past the grace period. Each invoice gets it only once.</T>
          <View style={{ height: 12 }} />
          <Button title="Add late fees now" icon="alarm-outline" variant="secondary" loading={busy} onPress={applyLate} />
        </Card>
      ) : null}
    </Screen>
  );
}
