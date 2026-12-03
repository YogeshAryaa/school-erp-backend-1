import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '../api/client';

export type AsyncState<T> = {
  data: T | undefined;
  error: ApiError | Error | undefined;
  /** first load (no data yet) */
  loading: boolean;
  /** pull-to-refresh / reload with data already on screen */
  refreshing: boolean;
  reload: () => Promise<void>;
  setData: (v: T | undefined) => void;
};

/**
 * Loads data when `deps` change and exposes reload(). Stale responses (an older request finishing after a newer one) are ignored.
 * Pass `enabled=false` to hold off loading (e.g. until a required id is known).
 */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[], enabled = true): AsyncState<T> {
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<ApiError | Error | undefined>(undefined);
  const [loading, setLoading] = useState<boolean>(enabled);
  const [refreshing, setRefreshing] = useState(false);
  const ticket = useRef(0);
  const mounted = useRef(true);
  const fnRef = useRef(fn);
  fnRef.current = fn;

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const run = useCallback(async (isReload: boolean) => {
    const mine = ++ticket.current;
    if (isReload) setRefreshing(true); else setLoading(true);
    setError(undefined);
    try {
      const result = await fnRef.current();
      if (mounted.current && mine === ticket.current) setData(result);
    } catch (e: any) {
      if (mounted.current && mine === ticket.current) setError(e);
    } finally {
      if (mounted.current && mine === ticket.current) { setLoading(false); setRefreshing(false); }
    }
  }, []);

  useEffect(() => {
    if (!enabled) { setLoading(false); return; }
    void run(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, ...deps]);

  const reload = useCallback(() => run(true), [run]);
  return { data, error, loading, refreshing, reload, setData };
}

export const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : 'Something went wrong.');
