import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { list } from '../api/client';
import { useAccess } from '../auth/useAccess';
import { formatMoney } from '../lib/format';
import { rememberRows } from './rowCache';
import { findScreen } from '../registry';
import { useAppNav } from '../nav/useAppNav';
import { Button, EmptyState, ErrorBanner, ListItem, Loading, useTheme } from '../ui';
import { radius, space } from '../ui/theme';
import { FieldRenderer } from './fields';
import { buildQuery, initialValues } from './formData';
import type { Ctx, ListDef, ResourceScreen, RowDef } from './types';

const PAGE_SIZE = 20;

export const resolve = <T,>(v: T | ((ctx: Ctx) => T) | undefined, ctx: Ctx): T | undefined => (typeof v === 'function' ? (v as (c: Ctx) => T)(ctx) : v);

/** Renders one row from a RowDef. Shared by lists, related blocks and pickers. */
export function RowView({ row, record, onPress }: { row: RowDef; record: any; onPress?: () => void }) {
  const badge = row.badge?.(record);
  const amount = row.amount?.(record);
  return <ListItem title={row.title(record)} subtitle={row.subtitle?.(record)} meta={row.meta?.(record)} badge={badge} amount={amount !== undefined ? formatMoney(amount) : undefined} onPress={onPress} />;
}

/** Paged loader for a ListDef: returns items, flags and handlers. */
export function usePagedList(def: ListDef, ctx: Ctx, filterValues: Record<string, any>, q: string) {
  const [items, setItems] = useState<any[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<unknown>(undefined);
  const ticket = useRef(0);
  const filterKey = JSON.stringify([filterValues, q, ctx.params]);

  const fetchPage = useCallback(async (p: number, mode: 'first' | 'more' | 'refresh') => {
    const mine = ++ticket.current;
    if (mode === 'first') setLoading(true); else if (mode === 'more') setLoadingMore(true); else setRefreshing(true);
    setError(undefined);
    try {
      const fixed = typeof def.query === 'function' ? def.query(ctx) : def.query ?? {};
      const query: Record<string, unknown> = { ...fixed, ...buildQuery(def.filters ?? [], filterValues) };
      if (def.searchable && q.trim()) query.q = q.trim();
      if (!def.unpaged) { query.page = p; query.limit = PAGE_SIZE; }
      const path = resolve(def.path, ctx) as string;
      const res = await list(path, query);
      if (mine !== ticket.current) return;
      let rows = def.pickRows ? def.pickRows(res.raw) : def.select ? def.select(res.meta ? (res.items as any) : res.items) : res.items;
      if (def.enrich) rows = await def.enrich(rows).catch(() => rows);
      if (mine !== ticket.current) return;
      setItems((prev) => (p === 1 ? rows : [...prev, ...rows]));
      setPage(p);
      const totalPages = res.meta?.totalPages;
      setHasMore(!def.unpaged && (typeof totalPages === 'number' ? p < totalPages : rows.length >= PAGE_SIZE));
    } catch (e) {
      if (mine === ticket.current) setError(e);
    } finally {
      if (mine === ticket.current) { setLoading(false); setLoadingMore(false); setRefreshing(false); }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [def, filterKey]);

  useEffect(() => { void fetchPage(1, 'first'); }, [fetchPage]);

  return {
    items, loading, loadingMore, refreshing, error, hasMore,
    refresh: () => fetchPage(1, 'refresh'),
    reload: () => fetchPage(1, 'first'),
    loadMore: () => { if (hasMore && !loadingMore && !loading) void fetchPage(page + 1, 'more'); },
  };
}

export function ResourceListScreen({ moduleKey, screenId, params }: { moduleKey: string; screenId: string; params: Record<string, string> }) {
  const screen = findScreen(moduleKey, screenId) as ResourceScreen | undefined;
  const { c } = useTheme();
  const access = useAccess();
  const nav = useAppNav();
  const ctx: Ctx = { params };
  const def = screen?.list;
  const [filterValues, setFilterValues] = useState<Record<string, any>>(() => initialValues(def?.filters ?? []));
  const [showFilters, setShowFilters] = useState(false);
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => { const t = setTimeout(() => setQ(text), 400); return () => clearTimeout(t); }, [text]);

  const state = usePagedList(def as ListDef, ctx, filterValues, q);
  useEffect(() => { rememberRows(moduleKey, screenId, state.items); }, [state.items]); // eslint-disable-line react-hooks/exhaustive-deps

  // Reload when returning from a form/detail (after a create/edit/action).
  const first = useRef(true);
  useEffect(() => {
    const sub = nav.raw.addListener?.('focus', () => { if (first.current) { first.current = false; return; } void state.refresh(); });
    first.current = true;
    return sub;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.refresh]);

  if (!screen || !def) return <EmptyState title="Screen not found" message="This screen is not available in this version of the app." />;
  const canCreate = !!screen.create && (!screen.create.permission || access.can(screen.create.permission));
  const filters = def.filters ?? [];
  const activeFilters = filters.filter((f) => { const v = filterValues[f.name]; return v !== '' && v !== undefined && v !== false && !(Array.isArray(v) && !v.length); }).length;

  const header = (
    <View style={{ paddingBottom: space.sm }}>
      {def.searchable ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: c.line, borderRadius: radius.md, backgroundColor: c.surface, paddingHorizontal: 10, marginBottom: space.sm }}>
          <Ionicons name="search-outline" size={18} color={c.muted} />
          <TextInput value={text} onChangeText={setText} placeholder="Search" placeholderTextColor={c.muted} autoCorrect={false} style={{ flex: 1, padding: 11, color: c.ink, fontSize: 15.5 }} />
        </View>
      ) : null}
      {filters.length ? (
        <View>
          <Pressable accessibilityRole="button" onPress={() => setShowFilters((s) => !s)} style={{ flexDirection: 'row', alignItems: 'center', marginBottom: space.sm }}>
            <Ionicons name="funnel-outline" size={16} color={c.primary} />
            <Text style={{ color: c.primary, fontWeight: '600', marginLeft: 6 }}>Filters{activeFilters ? ` (${activeFilters})` : ''}</Text>
            {activeFilters ? <Pressable accessibilityRole="button" onPress={() => setFilterValues(initialValues(filters))} style={{ marginLeft: 12 }}><Text style={{ color: c.muted }}>Clear</Text></Pressable> : null}
          </Pressable>
          {showFilters ? (
            <View style={{ backgroundColor: c.surface, borderRadius: radius.md, borderWidth: 1, borderColor: c.line, padding: space.md, marginBottom: space.sm }}>
              {filters.map((f) => <FieldRenderer key={f.name} field={{ ...f, required: false }} value={filterValues[f.name]} onChange={(v) => setFilterValues((s) => ({ ...s, [f.name]: v }))} ctx={ctx} />)}
            </View>
          ) : null}
        </View>
      ) : null}
      {state.error ? <ErrorBanner error={state.error} onRetry={state.reload} /> : null}
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <FlatList
        data={state.items}
        keyExtractor={(r: any, i: number) => String(r?.id ?? r?._id ?? i)}
        contentContainerStyle={{ padding: space.lg, paddingBottom: 110 }}
        ListHeaderComponent={header}
        refreshing={state.refreshing}
        onRefresh={state.refresh}
        onEndReached={state.loadMore}
        onEndReachedThreshold={0.4}
        keyboardShouldPersistTaps="handled"
        renderItem={({ item }: { item: any }) => (
          <RowView row={def.row} record={item} onPress={screen.detail ? () => nav.openDetail(moduleKey, screenId, String(item?.id ?? item?._id), params) : undefined} />
        )}
        ListEmptyComponent={state.loading ? <Loading /> : state.error ? null : <EmptyState title={def.emptyText ?? 'Nothing here yet'} message={activeFilters || q ? 'Try changing the filters or search.' : undefined} />}
        ListFooterComponent={state.loadingMore ? <ActivityIndicator color={c.primary} style={{ margin: space.lg }} /> : null}
      />
      {canCreate ? (
        <View style={{ position: 'absolute', right: space.lg, bottom: space.xl }}>
          <Button title={screen.create?.label ?? 'New'} icon="add" onPress={() => nav.openCreate(moduleKey, screenId, params)} />
        </View>
      ) : null}
    </View>
  );
}
