import React, { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { ApiError, api, newIdempotencyKey, request } from '../api/client';
import { useAccess } from '../auth/useAccess';
import { downloadAndShare } from '../lib/files';
import { findScreen } from '../registry';
import { useAppNav } from '../nav/useAppNav';
import { Badge, Button, Card, EmptyState, ErrorBanner, KeyValue, Loading, SectionTitle, T, alertError, confirmAsync, useAsync } from '../ui';
import { renderValue, autoSections } from './autoRender';
import { recallRow } from './rowCache';
import { usePagedList, RowView } from './ResourceList';
import { Screen } from '../ui';
import type { ActionDef, Ctx, DetailDef, RelatedList, ResourceScreen } from './types';

export const unwrap = (def: DetailDef, data: any) => (def.select ? def.select(data) : data);

function RelatedBlock({ rel, ctx }: { rel: RelatedList; ctx: Ctx }) {
  const state = usePagedList(rel.list, ctx, {}, '');
  return (
    <View>
      <SectionTitle>{rel.title}</SectionTitle>
      {state.loading ? <Loading /> : state.error ? <ErrorBanner error={state.error} onRetry={state.reload} /> : state.items.length === 0 ? <T variant="caption">{rel.list.emptyText ?? 'Nothing to show'}</T> : state.items.map((r, i) => <RowView key={String(r?.id ?? r?._id ?? i)} row={rel.list.row} record={r} />)}
    </View>
  );
}

export function ResourceDetailScreen({ moduleKey, screenId, id, params }: { moduleKey: string; screenId: string; id: string; params: Record<string, string> }) {
  const screen = findScreen(moduleKey, screenId) as ResourceScreen | undefined;
  const def = screen?.detail;
  const access = useAccess();
  const nav = useAppNav();
  const [busy, setBusy] = useState<string | null>(null);
  const keys = useRef<Record<string, string>>({});
  const baseCtx: Ctx = { params };

  const state = useAsync(async () => {
    if (def!.fromList) {
      const row = recallRow(moduleKey, screenId, id);
      if (!row) throw new Error('Please open this from the list again.');
      return row;
    }
    const { data } = await api.get(def!.path(id, baseCtx));
    return unwrap(def!, data);
  }, [moduleKey, screenId, id], !!def);

  // Reload when coming back from an edit/action form.
  const first = useRef(true);
  useEffect(() => {
    const sub = nav.raw.addListener?.('focus', () => { if (first.current) { first.current = false; return; } if (def?.fromList) nav.goBack(); else void state.reload(); });
    return sub;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.reload]);

  if (!screen || !def) return <EmptyState title="Screen not found" />;
  const item = state.data;
  const ctx: Ctx = { params, item };

  const run = async (a: ActionDef) => {
    if (a.form) { nav.raw.navigate('Form', { moduleKey, screenId, mode: 'action', id, actionKey: a.key, params }); return; }
    if (a.confirm && !(await confirmAsync(a.label, a.confirm, a.label, a.tone === 'danger'))) return;
    setBusy(a.key);
    try {
      if (a.idempotent && !keys.current[a.key]) keys.current[a.key] = newIdempotencyKey();
      await request(a.method, a.path(item, ctx), { body: a.body?.(item), idempotencyKey: a.idempotent ? keys.current[a.key] : undefined });
      delete keys.current[a.key];
      if (a.after === 'back' || def.fromList) nav.goBack(); else await state.reload();
    } catch (e) {
      // keep the key only when the outcome is unknown (network/5xx) so a retry cannot double-apply
      if (e instanceof ApiError && e.status >= 400 && e.status < 500) delete keys.current[a.key];
      alertError(e);
    } finally { setBusy(null); }
  };

  const actions = (def.actions ?? []).filter((a) => item && (!a.when || a.when(item)) && (!a.permission || access.can(a.permission)));
  const canEdit = !!def.edit && item && (!def.edit.permission || access.can(def.edit.permission)) && (!def.edit.when || def.edit.when(item));
  const sections = def.sections ?? autoSections(item);
  const badge = item ? def.badge?.(item) : undefined;

  return (
    <Screen onRefresh={state.reload} refreshing={state.refreshing}>
      {state.loading ? <Loading /> : state.error && !item ? <ErrorBanner error={state.error} onRetry={state.reload} /> : item ? (
        <View>
          <Card>
            <T variant="title">{def.title(item)}</T>
            {def.subtitle?.(item) ? <T tone="muted" style={{ marginTop: 4 }}>{def.subtitle(item)}</T> : null}
            {badge ? <View style={{ marginTop: 8 }}><Badge text={badge.text} tone={badge.tone} /></View> : null}
          </Card>
          {actions.length || canEdit ? (
            <View style={{ marginBottom: 12 }}>
              {actions.map((a) => <Button key={a.key} title={a.label} variant={a.tone === 'danger' ? 'danger' : a.tone === 'secondary' ? 'secondary' : 'primary'} loading={busy === a.key} disabled={!!busy} onPress={() => run(a)} style={{ marginBottom: 8 }} />)}
              {canEdit ? <Button title="Edit" variant="secondary" icon="create-outline" onPress={() => nav.raw.navigate('Form', { moduleKey, screenId, mode: 'edit', id, params })} /> : null}
            </View>
          ) : null}
          {(def.pdf ?? []).filter((p) => !p.permission || access.can(p.permission)).map((p) => (
            <Button key={p.label} title={p.label} variant="secondary" icon="document-text-outline" style={{ marginBottom: 8 }} onPress={async () => { try { await downloadAndShare(p.path(item, ctx), { filename: p.filename(item) }); } catch (e) { alertError(e, 'Could not open file'); } }} />
          ))}
          {sections.map((sec, i) => {
            const rows = sec.fields.map((f) => ({ f, r: renderValue(f.value(item), f.format ?? 'text', f.label) })).filter((x) => x.r.text !== '—' || sec.fields.length < 6);
            if (!rows.length) return null;
            return (
              <View key={i}>
                {sec.title ? <SectionTitle>{sec.title}</SectionTitle> : null}
                <Card>
                  {rows.map(({ f, r }, idx) => <KeyValue key={f.label + idx} label={f.label} last={idx === rows.length - 1} value={r.status ? <Badge text={r.text} tone={r.tone} /> : r.text} />)}
                </Card>
              </View>
            );
          })}
          {(def.related ?? []).filter((r) => !r.permission || access.can(r.permission)).map((r) => <RelatedBlock key={r.title} rel={r} ctx={ctx} />)}
        </View>
      ) : null}
    </Screen>
  );
}
