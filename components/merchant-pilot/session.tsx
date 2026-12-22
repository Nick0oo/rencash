import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Platform } from 'react-native';
import { createClient, type Merchant } from './api';
import { rejectSession, restoreSession } from './session-state';
import { sessionStorage } from './storage';
import { edition, managedOrigin } from '@/shared/edition';
import { createDeviceClient, resumeDevice } from './device-client';
import { Waiting, messageOf } from './kit';

const webOrigin = Platform.OS === 'web' ? globalThis.location?.origin : undefined;
type Draft = { amount: string; note?: string | null };
type Pilot = {
  draft: Draft | null;
  repeat: (draft: Draft) => void;
  clearDraft: () => void;
  principal: Merchant | null;
  token: string | null;
  api: ReturnType<typeof createClient>;
  signIn: (email: string, password: string, activationCode?: string) => Promise<void>;
  signOut: () => Promise<void>;
  origin: string;
};
const Context = createContext<Pilot | null>(null);

export function PilotProvider({ children }: { children: ReactNode }) {
  const origin = edition === 'pro' ? webOrigin || managedOrigin : edition;
  return <BoundSession origin={origin}>{children}</BoundSession>;
}

function BoundSession({ origin, children }: { origin: string; children: ReactNode }) {
  const api = useMemo(() => edition === 'pro' ? createClient(origin) : createDeviceClient(), [origin]);
  const key = 'rencash_session_' + Array.from(origin, (c) => c.codePointAt(0)!.toString(16)).join('_');
  const [session, setSession] = useState<{ token: string; merchant: Merchant } | null>(null);
  useEffect(() => {
    if (session && edition !== 'pro') return resumeDevice(session.merchant.id);
  }, [session]);
  const [draft, repeat] = useState<Draft | null>(null);
  const clearDraft = useCallback(() => repeat(null), []);
  const current = useRef<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const restore = useCallback(async () => {
    try {
      const saved = await restoreSession(sessionStorage, key, api.session);
      setError('');
      current.current = saved?.token ?? null;
      setSession(saved);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setLoading(false);
    }
  }, [api, key]);
  useEffect(() => {
    api.setUnauthorizedHandler(async (token) => {
      if (current.current !== token) return;
      current.current = null;
      clearDraft();
      setSession(null);
      await rejectSession(sessionStorage, key);
    });
    void Promise.resolve().then(restore);
    return () => api.setUnauthorizedHandler(undefined);
  }, [api, key, restore, clearDraft]);
  async function signIn(email: string, password: string, activationCode?: string) {
    const result = await api.signIn(email, password, activationCode);
    await sessionStorage.set(key, result.token);
    current.current = result.token;
    setSession(result);
  }
  async function signOut() {
    if (session) await api.signOut(session.token);
    await rejectSession(sessionStorage, key);
    current.current = null;
    clearDraft();
    setSession(null);
  }
  if (loading || error) return <Waiting error={error} retry={restore} />;
  return (
    <Context.Provider
      value={{
        draft,
        repeat,
        clearDraft,
        principal: session?.merchant ?? null,
        token: session?.token ?? null,
        api,
        signIn,
        signOut,
        origin,
      }}
    >
      {children}
    </Context.Provider>
  );
}
export function usePilot() {
  const value = useContext(Context);
  if (!value) throw Error('PilotProvider missing');
  return value;
}
export function useMerchant() {
  const ctx = usePilot();
  if (!ctx.principal || !ctx.token) throw Error('Missing merchant session');
  return { ...ctx, principal: ctx.principal, token: ctx.token };
}
