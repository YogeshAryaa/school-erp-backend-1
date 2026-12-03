import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, api, configureApi, getBaseUrl, refreshSession, setAccessToken } from '../api/client';
import { KEYS, storage } from '../lib/storage';
import { resetLookupCache } from '../lib/lookups';
import { clearRowCache } from '../engine/rowCache';
import type { Access } from '../engine/types';

export const DEFAULT_API_URL: string = (typeof process !== 'undefined' && process.env?.EXPO_PUBLIC_API_URL) || 'http://localhost:4000/api/v1';
export const DEFAULT_SCHOOL_CODE: string = (typeof process !== 'undefined' && process.env?.EXPO_PUBLIC_SCHOOL_CODE) || '';

export type NavModule = { key: string; labelKey: string; path: string; actions: string[]; scope: { type: string; types?: string[] } };
export type Grant = { code: string; scope: { type: string } };
export type Me = { id: string; name: string; email?: string; username?: string; phone?: string; preferredLanguage?: string; status?: string; [k: string]: unknown };
export type Capabilities = {
  apiVersion?: string;
  aiAssistant: { visible: boolean; enabled: boolean; status: string; label: string; note?: string };
  integrations?: { email?: { delivers: boolean }; sms?: { delivers: boolean }; payments?: { provider: string; live: boolean }; mfa?: { available: boolean } };
  navigationModules?: { key: string; path: string }[];
};

type Status = 'booting' | 'signedOut' | 'signedIn';

type AuthValue = {
  status: Status;
  user: Me | null;
  roles: { key: string; name: string }[];
  modules: NavModule[];
  grants: Grant[];
  capabilities: Capabilities | null;
  access: Access;
  apiUrl: string;
  schoolCode: string;
  signIn: (input: { identifier: string; password: string; schoolCode?: string }) => Promise<void>;
  signOut: () => Promise<void>;
  reloadAccess: () => Promise<void>;
  setServer: (apiUrl: string, schoolCode: string) => Promise<void>;
  updateUser: (u: Me) => void;
};

const AuthCtx = createContext<AuthValue | null>(null);

export function buildAccess(grants: Grant[], modules: NavModule[], roles: string[]): Access {
  const codes = new Set(grants.map((g) => g.code));
  const keys = new Set(modules.map((m) => m.key));
  return {
    can: (code) => codes.has(code),
    canAny: (list) => list.some((c) => codes.has(c)),
    hasModule: (key) => keys.has(key),
    roles,
  };
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<Status>('booting');
  const [user, setUser] = useState<Me | null>(null);
  const [roles, setRoles] = useState<{ key: string; name: string }[]>([]);
  const [modules, setModules] = useState<NavModule[]>([]);
  const [grants, setGrants] = useState<Grant[]>([]);
  const [capabilities, setCapabilities] = useState<Capabilities | null>(null);
  const [apiUrl, setApiUrlState] = useState<string>(DEFAULT_API_URL);
  const [schoolCode, setSchoolCodeState] = useState<string>(DEFAULT_SCHOOL_CODE);
  const alive = useRef(true);

  const loadCapabilities = useCallback(async () => {
    try { const { data } = await api.get<Capabilities>('/meta/capabilities', undefined, { auth: false }); if (alive.current) setCapabilities(data); } catch { /* optional */ }
  }, []);

  const loadAccess = useCallback(async () => {
    const [me, nav, perms] = await Promise.all([
      api.get<{ user: Me; roles: string[] }>('/auth/me'),
      api.get<{ user: { id: string; name: string }; roles: { key: string; name?: string }[] | string[]; modules: NavModule[] }>('/auth/me/navigation'),
      api.get<{ roles: { key: string; name: string }[]; grants: Grant[] }>('/auth/me/permissions'),
    ]);
    if (!alive.current) return;
    setUser(me.data.user);
    setRoles(perms.data.roles ?? []);
    setModules(nav.data.modules ?? []);
    setGrants(perms.data.grants ?? []);
    setStatus('signedIn');
  }, []);

  const clearSession = useCallback(() => {
    setAccessToken(null); resetLookupCache(); clearRowCache();
    setUser(null); setRoles([]); setModules([]); setGrants([]);
    setStatus('signedOut');
  }, []);

  // Boot: restore server settings, then try to resume the session through the refresh cookie.
  useEffect(() => {
    alive.current = true;
    configureApi({ onAuthLost: () => { if (alive.current) clearSession(); } });
    (async () => {
      const [savedUrl, savedCode, hadSession] = await Promise.all([storage.get(KEYS.apiUrl), storage.get(KEYS.schoolCode), storage.get(KEYS.hadSession)]);
      const url = savedUrl || DEFAULT_API_URL;
      configureApi({ baseUrl: url });
      setApiUrlState(url);
      if (savedCode !== null) setSchoolCodeState(savedCode);
      void loadCapabilities();
      if (hadSession === '1' && (await refreshSession())) {
        try { await loadAccess(); return; } catch { /* fall through to sign-in */ }
      }
      if (alive.current) clearSession();
    })();
    return () => { alive.current = false; };
  }, [clearSession, loadAccess, loadCapabilities]);

  const signIn = useCallback(async ({ identifier, password, schoolCode: code }: { identifier: string; password: string; schoolCode?: string }) => {
    const body: Record<string, string> = { identifier: identifier.trim(), password };
    const sc = (code ?? schoolCode).trim();
    if (sc) body.schoolCode = sc;
    const { data } = await api.post<{ accessToken: string; user: Me }>('/auth/login', body, { auth: false });
    setAccessToken(data.accessToken);
    await storage.set(KEYS.hadSession, '1');
    await storage.set(KEYS.identifier, identifier.trim());
    if (sc) await storage.set(KEYS.schoolCode, sc);
    try {
      await loadAccess();
    } catch (e) {
      clearSession();
      throw e instanceof ApiError ? e : new ApiError(0, 'NETWORK_ERROR', 'Signed in, but could not load your permissions. Try again.');
    }
    void loadCapabilities();
  }, [clearSession, loadAccess, loadCapabilities, schoolCode]);

  const signOut = useCallback(async () => {
    try { await api.post('/auth/logout'); } catch { /* the local session is dropped regardless */ }
    await storage.remove(KEYS.hadSession);
    clearSession();
  }, [clearSession]);

  const setServer = useCallback(async (url: string, code: string) => {
    configureApi({ baseUrl: url });
    setApiUrlState(getBaseUrl());
    setSchoolCodeState(code.trim());
    await storage.set(KEYS.apiUrl, getBaseUrl());
    await storage.set(KEYS.schoolCode, code.trim());
    void loadCapabilities();
  }, [loadCapabilities]);

  const access = useMemo(() => buildAccess(grants, modules, roles.map((r) => r.key)), [grants, modules, roles]);

  const value: AuthValue = {
    status, user, roles, modules, grants, capabilities, access, apiUrl, schoolCode,
    signIn, signOut, reloadAccess: loadAccess, setServer, updateUser: setUser,
  };
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}

export function useAuth(): AuthValue {
  const v = useContext(AuthCtx);
  if (!v) throw new Error('useAuth must be used inside <AuthProvider>');
  return v;
}
