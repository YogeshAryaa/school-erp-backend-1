import React, { useEffect, useState } from 'react';
import { FlatList, Modal, Pressable, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { list } from '../api/client';
import { pickFile } from '../lib/files';
import { getId, todayISO } from '../lib/format';
import { Button, Chip, ChipRow, ErrorBanner, Loading, SwitchRow, TextField, useAsync, useTheme } from '../ui';
import { radius, space } from '../ui/theme';
import { initialValues } from './formData';
import type { Ctx, FieldDef, LookupSource, Option } from './types';

type PickerItem = { value: string; label: string };

/** Full-screen searchable chooser used by select and lookup fields. */
export function PickerModal({ visible, title, items, loading, error, onSearch, onPick, onClose, multi, selected }: {
  visible: boolean; title: string; items: PickerItem[]; loading?: boolean; error?: unknown; onSearch?: (q: string) => void;
  onPick: (it: PickerItem) => void; onClose: () => void; multi?: boolean; selected?: string[];
}) {
  const { c } = useTheme();
  const [q, setQ] = useState('');
  useEffect(() => { if (!visible) setQ(''); }, [visible]);
  const shown = onSearch ? items : items.filter((i) => i.label.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', padding: space.lg, borderBottomWidth: 1, borderBottomColor: c.line }}>
          <Text style={{ flex: 1, color: c.ink, fontSize: 17, fontWeight: '700' }}>{title}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose}><Text style={{ color: c.primary, fontWeight: '700', fontSize: 15 }}>{multi ? 'Done' : 'Close'}</Text></Pressable>
        </View>
        <View style={{ padding: space.lg, paddingBottom: space.sm }}>
          <TextInput
            value={q} onChangeText={(t: string) => { setQ(t); onSearch?.(t); }} placeholder="Search" placeholderTextColor={c.muted} autoCorrect={false}
            style={{ borderWidth: 1, borderColor: c.line, borderRadius: radius.md, padding: 11, color: c.ink, backgroundColor: c.surface, fontSize: 15.5 }}
          />
        </View>
        {error ? <View style={{ paddingHorizontal: space.lg }}><ErrorBanner error={error} /></View> : null}
        {loading ? <Loading /> : (
          <FlatList
            data={shown} keyExtractor={(i: PickerItem) => i.value} keyboardShouldPersistTaps="handled"
            ListEmptyComponent={<Text style={{ color: c.muted, textAlign: 'center', padding: space.xl }}>No matches</Text>}
            renderItem={({ item }: { item: PickerItem }) => {
              const on = selected?.includes(item.value);
              return (
                <Pressable accessibilityRole="button" onPress={() => onPick(item)} style={{ paddingVertical: 14, paddingHorizontal: space.lg, borderBottomWidth: 1, borderBottomColor: c.line, flexDirection: 'row', alignItems: 'center' }}>
                  <Text style={{ flex: 1, color: c.ink, fontSize: 15.5 }}>{item.label}</Text>
                  {on ? <Ionicons name="checkmark" size={20} color={c.primary} /> : null}
                </Pressable>
              );
            }}
          />
        )}
      </SafeAreaView>
    </Modal>
  );
}

function FieldFrame({ label, required, error, help, children }: { label: string; required?: boolean; error?: string; help?: string; children: React.ReactNode }) {
  const { c } = useTheme();
  return (
    <View style={{ marginBottom: space.md }}>
      <Text style={{ color: c.ink, fontWeight: '600', marginBottom: 6, fontSize: 13.5 }}>{label}{required ? <Text style={{ color: c.danger }}> *</Text> : null}</Text>
      {children}
      {error ? <Text style={{ color: c.danger, marginTop: 4, fontSize: 12.5 }}>{error}</Text> : help ? <Text style={{ color: c.muted, marginTop: 4, fontSize: 12.5 }}>{help}</Text> : null}
    </View>
  );
}

function PickerBox({ text, placeholder, onPress, onClear }: { text?: string; placeholder: string; onPress: () => void; onClear?: () => void }) {
  const { c } = useTheme();
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={{ borderWidth: 1, borderColor: c.line, borderRadius: radius.md, paddingHorizontal: 12, paddingVertical: 12, backgroundColor: c.surface, flexDirection: 'row', alignItems: 'center' }}>
      <Text numberOfLines={1} style={{ flex: 1, color: text ? c.ink : c.muted, fontSize: 15.5 }}>{text || placeholder}</Text>
      {text && onClear ? <Pressable accessibilityLabel="Clear" onPress={onClear} hitSlop={10}><Ionicons name="close-circle" size={18} color={c.muted} /></Pressable> : <Ionicons name="chevron-down" size={18} color={c.muted} />}
    </Pressable>
  );
}

function SelectInput({ f, value, onChange, error }: { f: Extract<FieldDef, { kind: 'select' }>; value: any; onChange: (v: any) => void; error?: string }) {
  const [open, setOpen] = useState(false);
  const current = f.options.find((o) => o.value === value);
  if (f.options.length <= 4) {
    return (
      <FieldFrame label={f.label} required={f.required} error={error} help={f.help}>
        <ChipRow>{f.options.map((o) => <Chip key={o.value} label={o.label} selected={o.value === value} onPress={() => onChange(o.value === value && !f.required ? '' : o.value)} />)}</ChipRow>
      </FieldFrame>
    );
  }
  return (
    <FieldFrame label={f.label} required={f.required} error={error} help={f.help}>
      <PickerBox text={current?.label} placeholder={f.placeholder ?? 'Select…'} onPress={() => setOpen(true)} onClear={!f.required ? () => onChange('') : undefined} />
      <PickerModal visible={open} title={f.label} items={f.options} onPick={(it) => { onChange(it.value); setOpen(false); }} onClose={() => setOpen(false)} />
    </FieldFrame>
  );
}

/** Remote chooser backed by a list endpoint. Keeps the chosen labels so the box shows names, not ids. */
function LookupInput({ f, source, value, onChange, error, ctx, multi }: { f: FieldDef; source: LookupSource; value: any; onChange: (v: any) => void; error?: string; ctx: Ctx; multi: boolean }) {
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState('');
  const [labels, setLabels] = useState<Record<string, string>>({});
  const path = typeof source.path === 'function' ? source.path(ctx) : source.path;
  const state = useAsync(async () => {
    if (source.minSearch && term.trim().length < source.minSearch) return [];
    const q: Record<string, unknown> = { ...(source.query ?? {}), ...(source.noLimit ? {} : { limit: 30 }) };
    if (term && source.searchParam !== false) q[source.searchParam ?? 'q'] = term.trim();
    const { items: fetched } = await list(path, q);
    const items = source.enrich ? await source.enrich(fetched) : fetched;
    return items.map((r: any) => ({ value: source.value ? source.value(r) : getId(r), label: source.label(r) }));
  }, [path, term, open], open);
  const ids: string[] = multi ? (Array.isArray(value) ? value : []) : value ? [value] : [];
  const remember = (it: PickerItem) => setLabels((l) => ({ ...l, [it.value]: it.label }));
  const pick = (it: PickerItem) => {
    remember(it);
    if (multi) onChange(ids.includes(it.value) ? ids.filter((i) => i !== it.value) : [...ids, it.value]);
    else { onChange(it.value); setOpen(false); }
  };
  const text = multi ? (ids.length ? `${ids.length} selected` : undefined) : ids[0] ? (labels[ids[0]] ?? 'Selected') : undefined;
  return (
    <FieldFrame label={f.label} required={f.required} error={error} help={f.help}>
      <PickerBox text={text} placeholder={f.placeholder ?? 'Choose…'} onPress={() => setOpen(true)} onClear={!multi && !f.required ? () => onChange('') : undefined} />
      {multi && ids.length ? <View style={{ marginTop: 8 }}><ChipRow>{ids.map((id) => <Chip key={id} label={`${labels[id] ?? 'Selected'}  ✕`} selected onPress={() => onChange(ids.filter((i) => i !== id))} />)}</ChipRow></View> : null}
      <PickerModal
        visible={open} title={source.minSearch ? `${f.label} (type at least ${source.minSearch} letters)` : f.label} items={state.data ?? []} loading={state.loading} error={state.error} onSearch={source.searchParam === false ? undefined : setTerm}
        onPick={pick} onClose={() => setOpen(false)} multi={multi} selected={ids}
      />
    </FieldFrame>
  );
}

function FileInput({ f, value, onChange, error }: { f: Extract<FieldDef, { kind: 'file' }>; value: any; onChange: (v: any) => void; error?: string }) {
  return (
    <FieldFrame label={f.label} required={f.required} error={error} help={f.help}>
      <Button title={value ? `Change file (${value.name})` : 'Choose file'} variant="secondary" icon="attach-outline" onPress={async () => { try { const file = await pickFile(f.accept ?? 'any'); if (file) onChange(file); } catch { /* picker cancelled or unavailable */ } }} />
    </FieldFrame>
  );
}

type Props = { field: FieldDef; value: any; onChange: (v: any) => void; error?: string; ctx: Ctx; errors?: Record<string, string>; errorKey?: string };

export function FieldRenderer({ field: f, value, onChange, error, ctx, errors = {}, errorKey = f.name }: Props) {
  switch (f.kind) {
    case 'text': case 'textarea': case 'email': case 'phone': case 'password': case 'time':
      return <TextField label={f.label} value={String(value ?? '')} onChangeText={onChange} error={error} help={f.help} required={f.required} multiline={f.kind === 'textarea'} secure={f.kind === 'password'}
        keyboardType={f.kind === 'email' ? 'email-address' : f.kind === 'phone' ? 'phone-pad' : 'default'} placeholder={f.placeholder ?? (f.kind === 'time' ? 'HH:mm' : undefined)} maxLength={f.maxLength} />;
    case 'number': case 'integer': case 'money':
      return <TextField label={f.kind === 'money' ? `${f.label} (₹)` : f.label} value={String(value ?? '')} onChangeText={onChange} error={error} help={f.help} required={f.required} keyboardType={f.kind === 'integer' ? 'numeric' : 'decimal-pad'} placeholder={f.placeholder} />;
    case 'date':
      return (
        <View>
          <TextField label={f.label} value={String(value ?? '')} onChangeText={onChange} error={error} help={f.help ?? 'Format: YYYY-MM-DD'} required={f.required} placeholder="YYYY-MM-DD" keyboardType="numbers-and-punctuation" />
          <View style={{ marginTop: -6, marginBottom: space.md, alignSelf: 'flex-start' }}><Button title="Today" variant="ghost" small onPress={() => onChange(todayISO())} /></View>
        </View>
      );
    case 'datetime':
      return <TextField label={f.label} value={String(value ?? '')} onChangeText={onChange} error={error} help={f.help ?? 'Format: YYYY-MM-DD HH:mm (your local time)'} required={f.required} placeholder="YYYY-MM-DD HH:mm" keyboardType="numbers-and-punctuation" />;
    case 'switch':
      return <SwitchRow label={f.label} value={Boolean(value)} onValueChange={onChange} help={f.help} />;
    case 'select':
      return <SelectInput f={f} value={value} onChange={onChange} error={error} />;
    case 'multiselect': {
      const sel: string[] = Array.isArray(value) ? value : [];
      return (
        <FieldFrame label={f.label} required={f.required} error={error} help={f.help}>
          <ChipRow>{f.options.map((o: Option) => <Chip key={o.value} label={o.label} selected={sel.includes(o.value)} onPress={() => onChange(sel.includes(o.value) ? sel.filter((x) => x !== o.value) : [...sel, o.value])} />)}</ChipRow>
        </FieldFrame>
      );
    }
    case 'lookup': return <LookupInput f={f} source={f.source} value={value} onChange={onChange} error={error} ctx={ctx} multi={false} />;
    case 'lookupMulti': return <LookupInput f={f} source={f.source} value={value} onChange={onChange} error={error} ctx={ctx} multi />;
    case 'file': return <FileInput f={f} value={value} onChange={onChange} error={error} />;
    case 'lines': {
      const rows: Record<string, any>[] = Array.isArray(value) ? value : [];
      return <LinesInput f={f} rows={rows} onChange={onChange} error={error} ctx={ctx} errors={errors} errorKey={errorKey} />;
    }
    default: return null;
  }
}

function LinesInput({ f, rows, onChange, error, ctx, errors, errorKey }: { f: Extract<FieldDef, { kind: 'lines' }>; rows: Record<string, any>[]; onChange: (v: any) => void; error?: string; ctx: Ctx; errors: Record<string, string>; errorKey: string }) {
  const { c } = useTheme();
  const update = (i: number, name: string, v: any) => onChange(rows.map((r, idx) => (idx === i ? { ...r, [name]: v } : r)));
  return (
    <FieldFrame label={f.label} required={f.required} error={error} help={f.help}>
      {rows.map((row, i) => (
        <View key={i} style={{ borderWidth: 1, borderColor: c.line, borderRadius: radius.md, padding: space.md, marginBottom: space.sm, backgroundColor: c.surface }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 }}>
            <Text style={{ color: c.muted, fontWeight: '600' }}>{f.itemLabel ?? 'Item'} {i + 1}</Text>
            {rows.length > (f.minItems ?? 0) ? <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${f.itemLabel ?? 'item'} ${i + 1}`} onPress={() => onChange(rows.filter((_, idx) => idx !== i))}><Text style={{ color: c.danger, fontWeight: '600' }}>Remove</Text></Pressable> : null}
          </View>
          {f.item.filter((sub) => !sub.showWhen || sub.showWhen(row)).map((sub) => (
            <FieldRenderer key={sub.name} field={sub} value={row[sub.name]} onChange={(v) => update(i, sub.name, v)} ctx={ctx} errors={errors} errorKey={`${errorKey}.${i}.${sub.name}`} error={errors[`${errorKey}.${i}.${sub.name}`]} />
          ))}
        </View>
      ))}
      <Button title={`Add ${(f.itemLabel ?? 'item').toLowerCase()}`} variant="secondary" icon="add" small onPress={() => onChange([...rows, initialValues(f.item)])} />
    </FieldFrame>
  );
}
