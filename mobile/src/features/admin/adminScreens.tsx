import React, { useState } from 'react';
import { View } from 'react-native';
import { api } from '../../api/client';
import { useAccess } from '../../auth/useAccess';
import { FormBody } from '../../engine/FormScreen';
import type { CustomScreenProps, FieldDef, LookupSource } from '../../engine/types';
import { openSignedLink } from '../../lib/files';
import { formatDate, formatDateTime, humanize, statusTone } from '../../lib/format';
import { studentSource } from '../../lib/sources';
import { Badge, Button, Card, Chip, ChipRow, EmptyState, ErrorBanner, KeyValue, Loading, Screen, SectionTitle, T, TextField, alertError, alertInfo, confirmAsync, useAsync } from '../../ui';
import { EXPORT_FORMATS, EXPORT_TYPES, IMPORT_TYPES, SETTINGS_GROUPS, exportBody, exportFilterProblem, schoolCheck, schoolFields, schoolInitial, settingsInitial, type SettingsGroup } from './adminLogic';

const idOf = (r: any) => String(r?._id ?? r?.id);
const ctx0 = { params: {} } as const;

/** A form shown full-screen inside a custom screen, with a Cancel bar above it. */
function InlineForm({ title, onCancel, children }: { title?: string; onCancel: () => void; children: React.ReactNode }) {
  return (
    <View style={{ flex: 1 }}>
      <View style={{ paddingHorizontal: 16, paddingTop: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <T tone="muted">{title ?? ''}</T>
        <Button title="Cancel" variant="secondary" small onPress={onCancel} />
      </View>
      {children}
    </View>
  );
}

// ------------------------------------------------------------------ school profile
export function SchoolScreen(_: CustomScreenProps) {
  const access = useAccess();
  const canEdit = access.can('schools.update');
  const [mode, setMode] = useState<'view' | 'edit' | 'logo'>('view');
  const [busy, setBusy] = useState(false);
  const school = useAsync(async () => (await api.get<{ school: any }>('/school')).data.school, []);

  if (school.loading) return <Loading />;
  if (school.error || !school.data) return <Screen><ErrorBanner error={school.error} onRetry={school.reload} /></Screen>;
  const s = school.data;
  const done = () => { setMode('view'); void school.reload(); };

  if (mode === 'edit') {
    const form = { title: 'Edit school details', fields: schoolFields(), initial: () => schoolInitial(s), check: schoolCheck };
    return <InlineForm onCancel={() => setMode('view')}><FormBody target={{ form, method: 'PATCH', path: '/school', idempotent: false }} item={s} ctx={ctx0} onDone={done} /></InlineForm>;
  }
  if (mode === 'logo') {
    const form = { title: 'School logo', submitLabel: 'Upload logo', multipart: true, fields: [{ kind: 'file', name: 'file', label: 'Logo image', required: true, accept: 'image' } as FieldDef] };
    return <InlineForm title="A square image works best." onCancel={() => setMode('view')}><FormBody target={{ form, method: 'PUT', path: '/school/logo', idempotent: false }} ctx={ctx0} onDone={done} /></InlineForm>;
  }

  const removeLogo = async () => {
    if (!(await confirmAsync('Remove the logo?', 'The school will show no logo until a new one is uploaded.', 'Remove', true))) return;
    setBusy(true);
    try { await api.delete('/school/logo'); await school.reload(); } catch (e) { alertError(e); } finally { setBusy(false); }
  };
  const addr = [s.address?.line1, s.address?.line2, s.address?.city, s.address?.state, s.address?.pincode].filter(Boolean).join(', ');
  return (
    <Screen onRefresh={school.reload} refreshing={school.loading}>
      <T variant="h2">{s.name}</T>
      <T tone="muted">School code {s.code}</T>
      <Card>
        <KeyValue label="Status" value={<Badge text={humanize(String(s.status ?? ''))} tone={statusTone(s.status)} />} />
        <KeyValue label="Time zone" value={s.timezone} />
        <KeyValue label="Default language" value={s.defaultLanguage === 'hi' ? 'Hindi' : 'English'} />
        <KeyValue label="Several campuses" value={s.multiCampusEnabled ? 'Yes' : 'No'} />
        <KeyValue label="Address" value={addr || '—'} />
        <KeyValue label="Phone" value={s.contact?.phone ?? '—'} />
        <KeyValue label="Email" value={s.contact?.email ?? '—'} />
        <KeyValue label="Website" value={s.contact?.website ?? '—'} />
        <KeyValue label="Brand colour" value={s.branding?.primaryColor ?? '—'} />
        <KeyValue label="Logo" value={s.branding?.hasLogo ? 'Uploaded' : 'None'} last />
      </Card>
      {canEdit ? (
        <View style={{ gap: 8, marginTop: 12 }}>
          <Button title="Edit details" icon="create-outline" onPress={() => setMode('edit')} />
          <Button title={s.branding?.hasLogo ? 'Replace logo' : 'Upload logo'} variant="secondary" icon="image-outline" onPress={() => setMode('logo')} />
          {s.branding?.hasLogo ? <Button title="Remove logo" variant="danger" onPress={removeLogo} loading={busy} /> : null}
        </View>
      ) : null}
    </Screen>
  );
}

// ------------------------------------------------------------------ school settings
function summaryOf(group: SettingsGroup, settings: any): string {
  const v = settingsInitial(group, settings);
  const bits = group.fields.slice(0, 3).map((f) => {
    const x = v[f.name];
    if (x === undefined) return undefined;
    if (f.kind === 'switch') return `${f.label}: ${x ? 'on' : 'off'}`;
    if (f.kind === 'multiselect') return `${(x as string[]).length} selected`;
    if (f.kind === 'lines') return `${(x as unknown[]).length} listed`;
    return `${f.label}: ${x}`;
  }).filter(Boolean);
  return bits.join(' · ');
}

export function SettingsScreen(_: CustomScreenProps) {
  const access = useAccess();
  const canEdit = access.can('schools.update');
  const [editing, setEditing] = useState<string | null>(null);
  const settings = useAsync(async () => (await api.get<{ settings: any }>('/school/settings')).data.settings, []);
  if (settings.loading) return <Loading />;
  if (settings.error || !settings.data) return <Screen><ErrorBanner error={settings.error} onRetry={settings.reload} /></Screen>;
  const group = SETTINGS_GROUPS.find((g) => g.key === editing);
  if (group) {
    const form = { title: group.title, fields: group.fields, initial: () => settingsInitial(group, settings.data), toBody: group.toBody, check: group.check };
    return (
      <InlineForm title="Only this section is saved." onCancel={() => setEditing(null)}>
        <FormBody key={group.key} target={{ form, method: 'PATCH', path: '/school/settings', idempotent: false }} item={settings.data} ctx={ctx0} onDone={() => { setEditing(null); void settings.reload(); }} />
      </InlineForm>
    );
  }
  return (
    <Screen onRefresh={settings.reload} refreshing={settings.loading}>
      <T tone="muted">{canEdit ? 'Tap a section to change it.' : 'You can view these settings but not change them.'}</T>
      {SETTINGS_GROUPS.map((g) => (
        <Card key={g.key} onPress={canEdit ? () => setEditing(g.key) : undefined}>
          <T bold>{g.title}</T>
          <T tone="muted">{g.blurb}</T>
          <T variant="caption" tone="muted">{summaryOf(g, settings.data)}</T>
        </Card>
      ))}
    </Screen>
  );
}

// ------------------------------------------------------------------ exports
export function ExportsScreen(_: CustomScreenProps) {
  const access = useAccess();
  const types = EXPORT_TYPES.filter((t) => access.can(t.permission));
  const [type, setType] = useState('');
  const [format, setFormat] = useState('csv');
  const [status, setStatus] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const jobs = useAsync(async () => (await api.get<{ exports: any[] }>('/exports')).data.exports ?? [], []);

  const create = async () => {
    if (!type) { alertInfo('Choose what to export'); return; }
    const problem = exportFilterProblem({ status, from, to });
    if (problem) { alertInfo('Please check the filters', problem); return; }
    setBusy('new');
    try { await api.post('/exports', exportBody(type, format, { status, from, to })); alertInfo('Export ready', 'It appears in the list below.'); await jobs.reload(); } catch (e) { alertError(e); } finally { setBusy(null); }
  };
  const download = async (id: string) => {
    setBusy(id);
    try { const { data } = await api.post<{ url: string }>(`/exports/${id}/download-link`); await openSignedLink(data.url); } catch (e) { alertError(e); } finally { setBusy(null); }
  };
  const label = (t: string) => EXPORT_TYPES.find((x) => x.value === t)?.label ?? humanize(t);

  return (
    <Screen onRefresh={jobs.reload} refreshing={jobs.loading}>
      {access.can('exports.create') ? (
        <Card>
          <SectionTitle>New export</SectionTitle>
          {types.length === 0 ? <T tone="muted">You do not have school-wide access to any exportable data.</T> : (
            <>
              <ChipRow>{types.map((t) => <Chip key={t.value} label={t.label} selected={type === t.value} onPress={() => setType(t.value)} />)}</ChipRow>
              <ChipRow>{EXPORT_FORMATS.map((f) => <Chip key={f} label={f.toUpperCase()} selected={format === f} onPress={() => setFormat(f)} />)}</ChipRow>
              <TextField label="Status (optional)" value={status} onChangeText={setStatus} maxLength={30} autoCapitalize="none" />
              <TextField label="From date (optional)" value={from} onChangeText={setFrom} placeholder="2026-04-01" autoCapitalize="none" />
              <TextField label="To date (optional)" value={to} onChangeText={setTo} placeholder="2026-04-30" autoCapitalize="none" />
              <T variant="caption" tone="muted">Files are kept for 7 days. PDF is limited to 5,000 rows; CSV and Excel to 20,000.</T>
              <Button title="Create export" onPress={create} loading={busy === 'new'} />
            </>
          )}
        </Card>
      ) : null}
      <SectionTitle>My exports</SectionTitle>
      {jobs.error ? <ErrorBanner error={jobs.error} onRetry={jobs.reload} /> : null}
      {!jobs.loading && !jobs.error && (jobs.data ?? []).length === 0 ? <EmptyState title="No exports yet" /> : null}
      {(jobs.data ?? []).map((j) => (
        <Card key={idOf(j)}>
          <T bold>{label(j.exportType)} · {String(j.format ?? '').toUpperCase()}</T>
          <Badge text={humanize(String(j.status ?? ''))} tone={statusTone(j.status)} />
          <T tone="muted">{j.rowCount ?? 0} rows · made {formatDateTime(j.createdAt)} · expires {formatDate(j.expiresAt)}</T>
          {j.failureReason ? <T tone="danger">{j.failureReason}</T> : null}
          {j.status === 'ready' && access.can('exports.download') ? <Button title="Download" icon="download-outline" variant="secondary" small onPress={() => download(idOf(j))} loading={busy === idOf(j)} /> : null}
        </Card>
      ))}
    </Screen>
  );
}

// ------------------------------------------------------------------ import file layout
export function ImportTemplateScreen(_: CustomScreenProps) {
  const access = useAccess();
  const types = IMPORT_TYPES.filter((t) => access.can(t.permission));
  const [type, setType] = useState('');
  const tpl = useAsync(async () => (await api.get<{ columns: string[]; notes: string }>(`/imports/templates/${type}`)).data, [type], !!type);
  return (
    <Screen>
      <T tone="muted">A CSV file needs these column names in its first row. Pick what you are importing.</T>
      {types.length === 0 ? <T tone="muted">You cannot import any kind of record.</T> : <ChipRow>{types.map((t) => <Chip key={t.value} label={t.label} selected={type === t.value} onPress={() => setType(t.value)} />)}</ChipRow>}
      {type && tpl.loading ? <Loading /> : null}
      {tpl.error ? <ErrorBanner error={tpl.error} onRetry={tpl.reload} /> : null}
      {tpl.data ? (
        <Card>
          <SectionTitle>Columns, in this spelling</SectionTitle>
          {tpl.data.columns.map((c) => <T key={c}>{c}</T>)}
          <T tone="muted">{tpl.data.notes}</T>
        </Card>
      ) : null}
    </Screen>
  );
}

// ------------------------------------------------------------------ portal accounts
const guardianSource: LookupSource = { path: '/guardians', query: { status: 'active' }, label: (r) => [[r?.firstName, r?.lastName].filter(Boolean).join(' '), r?.phone ? `· ${r.phone}` : ''].filter(Boolean).join(' ') || 'Guardian' };
const portalFields = (withEmail: boolean): FieldDef[] => [
  { kind: 'select', name: 'kind', label: 'Who is it for?', required: true, options: [{ value: 'guardian', label: 'A parent or guardian' }, { value: 'student', label: 'A student' }] },
  { kind: 'lookup', name: 'guardianId', label: 'Guardian', required: true, source: guardianSource, showWhen: (v) => v.kind === 'guardian' },
  { kind: 'lookup', name: 'studentId', label: 'Student', required: true, source: studentSource, showWhen: (v) => v.kind === 'student' },
  ...(withEmail ? [{ kind: 'email', name: 'email', label: 'Email for the new login', required: true } as FieldDef] : []),
];
export const portalToBody = (b: any) => ({ kind: b.kind, targetId: b.kind === 'student' ? b.studentId : b.guardianId, ...(b.email ? { email: String(b.email).toLowerCase() } : {}) });

export function PortalAccountsScreen(_: CustomScreenProps) {
  const [mode, setMode] = useState<'give' | 'remove'>('give');
  const [round, setRound] = useState(0); // a fresh, empty form after each success
  const give = { title: 'Give portal access', submitLabel: 'Send invitation', fields: portalFields(true), toBody: portalToBody };
  const remove = { title: 'Remove portal access', submitLabel: 'Remove access', fields: portalFields(false), toBody: portalToBody };
  return (
    <View style={{ flex: 1 }}>
      <View style={{ paddingHorizontal: 16, paddingTop: 8 }}>
        <ChipRow><Chip label="Give access" selected={mode === 'give'} onPress={() => setMode('give')} /><Chip label="Remove access" selected={mode === 'remove'} onPress={() => setMode('remove')} /></ChipRow>
      </View>
      <FormBody
        key={`${mode}-${round}`}
        target={mode === 'give'
          ? { form: give, method: 'POST', path: '/portal-accounts', idempotent: false, successText: 'Invited. An email with a link to set a password has been sent.' }
          : { form: remove, method: 'POST', path: '/portal-accounts/revoke', idempotent: false, successText: 'Portal access removed and the person was signed out.' }}
        ctx={ctx0}
        onDone={() => setRound((n) => n + 1)}
      />
    </View>
  );
}

// ------------------------------------------------------------------ Class 1-12 setup
export function ClassDefaultsScreen(_: CustomScreenProps) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ created: number; alreadyPresent: number } | null>(null);
  const run = async () => {
    if (!(await confirmAsync('Create Class 1 to 12?', 'Any of these classes that are missing are added. Classes that already exist are left alone.', 'Create'))) return;
    setBusy(true);
    try { const { data } = await api.post<{ created: number; alreadyPresent: number }>('/classes/bootstrap-defaults'); setResult(data); } catch (e) { alertError(e); } finally { setBusy(false); }
  };
  return (
    <Screen>
      <T tone="muted">Adds the standard Class 1 to Class 12, skipping any that already exist. Pre-primary is added from the Classes screen.</T>
      <Button title="Create missing classes" icon="flash-outline" onPress={run} loading={busy} />
      {result ? <Card><T bold>{result.created} added</T><T tone="muted">{result.alreadyPresent} were already there.</T></Card> : null}
    </Screen>
  );
}

// ------------------------------------------------------------------ exam results analysis
const pct = (v: unknown) => (v === null || v === undefined ? '—' : `${v}%`);
function AnalysisBlock({ title, a }: { title: string; a: any }) {
  return (
    <Card>
      <T bold>{title}</T>
      <T tone="muted">{a?.appeared ?? 0} of {a?.students ?? 0} appeared · passed {a?.passed ?? 0} · failed {a?.failed ?? 0}</T>
      <T>Pass rate {pct(a?.passPercentage)} · average {pct(a?.averagePercentage)} · highest {pct(a?.highestPercentage)} · lowest {pct(a?.lowestPercentage)}</T>
      {a?.grades && Object.keys(a.grades).length ? <T tone="muted">Grades: {Object.entries(a.grades).map(([g, n]) => `${g} ${n}`).join(' · ')}</T> : null}
    </Card>
  );
}
export function ExamAnalysisScreen(_: CustomScreenProps) {
  const [examId, setExamId] = useState('');
  const exams = useAsync(async () => (await api.get<{ exams: any[] }>('/exams', { status: 'results_published', limit: 50 })).data.exams ?? [], []);
  const analysis = useAsync(async () => (await api.get<any>(`/reports/exams/${examId}/analysis`)).data, [examId], !!examId);
  const d = analysis.data;
  return (
    <Screen>
      <T tone="muted">Only exams with published results can be analysed. Individual students are not ranked.</T>
      {exams.loading ? <Loading /> : null}
      {exams.error ? <ErrorBanner error={exams.error} onRetry={exams.reload} /> : null}
      {!exams.loading && !exams.error && (exams.data ?? []).length === 0 ? <EmptyState title="No published results yet" /> : null}
      <ChipRow>{(exams.data ?? []).map((e) => <Chip key={idOf(e)} label={e.name} selected={examId === idOf(e)} onPress={() => setExamId(idOf(e))} />)}</ChipRow>
      {examId && analysis.loading ? <Loading /> : null}
      {analysis.error ? <ErrorBanner error={analysis.error} onRetry={analysis.reload} /> : null}
      {d ? (
        <>
          <AnalysisBlock title={`${d.exam?.name ?? 'Exam'} · whole school`} a={d.overall} />
          {(d.overall?.subjects ?? []).length ? <><SectionTitle>Subjects</SectionTitle>{d.overall.subjects.map((s: any) => <Card key={String(s.subjectId)}><T bold>{s.subject ?? 'Subject'}</T><T tone="muted">{s.counted} students · passed {s.passed} · absent {s.absent ?? 0}{s.averagePercentage !== undefined ? ` · average ${pct(s.averagePercentage)}` : ''}</T></Card>)}</> : null}
          <SectionTitle>Classes</SectionTitle>
          {(d.classes ?? []).map((c: any) => <AnalysisBlock key={String(c.classId)} title={c.className} a={c} />)}
          <SectionTitle>Sections</SectionTitle>
          {(d.sections ?? []).map((s: any) => <AnalysisBlock key={String(s.sectionId)} title={`Section ${s.section}`} a={s} />)}
        </>
      ) : null}
    </Screen>
  );
}
