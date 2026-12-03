import React, { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { ApiError, api, newIdempotencyKey, request } from '../api/client';
import { buildFormData } from '../lib/files';
import { findScreen } from '../registry';
import { recallRow } from './rowCache';
import { useAppNav } from '../nav/useAppNav';
import { Button, EmptyState, ErrorBanner, Loading, Screen, T, alertError, alertInfo, useAsync } from '../ui';
import { FieldRenderer } from './fields';
import { buildBody, initialValues, pickedFile, validateFields, type Values } from './formData';
import { resolve } from './ResourceList';
import { unwrap } from './ResourceDetail';
import type { Ctx, FormDef, ResourceScreen } from './types';

type Mode = 'create' | 'edit' | 'action';

/** Works out which form to show and where it is submitted, from the (module, screen, mode) triple. */
export function resolveForm(screen: ResourceScreen, mode: Mode, actionKey: string | undefined, item: any, ctx: Ctx):
  { form: FormDef; method: string; path: string; idempotent: boolean; successText?: string; after?: 'reload' | 'back' } | null {
  if (mode === 'create' && screen.create) return { form: screen.create.form, method: screen.create.method ?? 'POST', path: resolve(screen.create.path, ctx) as string, idempotent: !!screen.create.idempotent };
  const d = screen.detail;
  if (mode === 'edit' && d?.edit) return { form: d.edit.form, method: d.edit.method ?? 'PATCH', path: d.edit.path(item, ctx), idempotent: false };
  if (mode === 'action' && d) {
    const a = d.actions?.find((x) => x.key === actionKey);
    if (a?.form) return { form: a.form, method: a.method, path: a.path(item, ctx), idempotent: !!a.idempotent, successText: a.successText, after: a.after };
  }
  return null;
}

export function FormScreenHost({ moduleKey, screenId, mode, id, actionKey, params }: { moduleKey: string; screenId: string; mode: Mode; id?: string; actionKey?: string; params: Record<string, string> }) {
  const screen = findScreen(moduleKey, screenId) as ResourceScreen | undefined;
  const nav = useAppNav();
  const needsItem = mode !== 'create';
  const loaded = useAsync(async () => {
    if (screen!.detail!.fromList) { // there is no get-one route: use the row the list showed
      const row = recallRow(moduleKey, screenId, id!);
      if (!row) throw new Error('Please open this from the list again.');
      return row;
    }
    const { data } = await api.get(screen!.detail!.path(id!, { params }));
    return unwrap(screen!.detail!, data);
  }, [moduleKey, screenId, id], needsItem && !!screen?.detail && !!id);

  if (!screen) return <EmptyState title="Form not found" />;
  if (needsItem && loaded.loading) return <Loading />;
  if (needsItem && loaded.error) return <Screen><ErrorBanner error={loaded.error} onRetry={loaded.reload} /></Screen>;
  const ctx: Ctx = { params, item: loaded.data };
  const target = resolveForm(screen, mode, actionKey, loaded.data, ctx);
  if (!target) return <EmptyState title="Form not available" message="This action is not available." />;
  return <FormBody target={target} item={loaded.data} ctx={ctx} onDone={() => nav.goBack()} />;
}

export function FormBody({ target, item, ctx, onDone }: { target: NonNullable<ReturnType<typeof resolveForm>>; item?: any; ctx: Ctx; onDone: (result?: any) => void }) {
  const { form } = target;
  const [values, setValues] = useState<Values>(() => initialValues(form.fields, form.initial ? form.initial(item) : {}));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<unknown>(undefined);
  const [busy, setBusy] = useState(false);
  const key = useRef<string>(newIdempotencyKey());

  useEffect(() => { setValues(initialValues(form.fields, form.initial ? form.initial(item) : {})); /* eslint-disable-next-line */ }, [form]);

  const submit = async () => {
    const found = validateFields(form.fields, values);
    setErrors(found);
    setFormError(undefined);
    if (Object.keys(found).length) { alertInfo('Please check the form', 'Some fields need attention.'); return; }
    const blocked = form.check?.(values);
    if (blocked) { alertInfo('Please check the form', blocked); return; }
    setBusy(true);
    try {
      const body = buildBody(form, values, item);
      const headers = target.idempotent ? { idempotencyKey: key.current } : {};
      let result;
      if (form.multipart) {
        const picked = pickedFile(form, values);
        const fd = buildFormData(body, picked?.field, picked?.file);
        result = await request(target.method, target.path, { formData: fd, ...headers });
      } else {
        result = await request(target.method, target.path, { body: Object.keys(body ?? {}).length || target.method !== 'DELETE' ? body : undefined, ...headers });
      }
      key.current = newIdempotencyKey();
      if (target.successText) alertInfo(target.successText);
      onDone(result.data);
    } catch (e) {
      if (e instanceof ApiError) {
        if (e.status >= 400 && e.status < 500) key.current = newIdempotencyKey(); // a rejected request can be retried as a new attempt
        setErrors(e.fieldErrors);
        setFormError(e);
        if (!Object.keys(e.fieldErrors).length) alertError(e);
      } else alertError(e);
    } finally { setBusy(false); }
  };

  return (
    <Screen keyboard>
      <T variant="h2" style={{ marginBottom: 12 }}>{form.title}</T>
      {formError && !Object.keys(errors).length ? <ErrorBanner error={formError} /> : null}
      {form.fields.filter((f) => !f.showWhen || f.showWhen(values)).map((f) => (
        <FieldRenderer key={f.name} field={f} value={values[f.name]} onChange={(v) => setValues((s) => ({ ...s, [f.name]: v }))} error={errors[f.name]} errors={errors} ctx={ctx} />
      ))}
      {(() => { const n = form.liveNote?.(values); return n ? <T tone={n.tone === 'danger' ? 'danger' : n.tone === 'success' ? 'success' : 'muted'} bold>{n.text}</T> : null; })()}
      <View style={{ marginTop: 8 }}><Button title={form.submitLabel ?? 'Save'} onPress={submit} loading={busy} /></View>
    </Screen>
  );
}
