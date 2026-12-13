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
import { Server } from 'lucide-react-native';
import { createClient, type Merchant } from './api';
import { rejectSession, restoreSession } from './session-state';
import { sessionStorage } from './storage';
import { Action, Copy, Field, Header, Notice, Page, Waiting, messageOf } from './kit';

const originKey = 'rencash_server';
const preset = process.env.EXPO_PUBLIC_RENCASH_API_ORIGIN;
const webOrigin = Platform.OS === 'web' ? globalThis.location?.origin : undefined;
type Draft = { amount: string; note?: string | null };
type Pilot = {
  draft: Draft | null;
  repeat: (draft: Draft) => void;
  clearDraft: () => void;
  principal: Merchant | null;
  token: string | null;
  api: ReturnType<typeof createClient>;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  origin: string;
  changeServer?: () => void;
};
const Context = createContext<Pilot | null>(null);

export function PilotProvider({ children }: { children: ReactNode }) {
  const [origin, setOrigin] = useState<string | null | undefined>(webOrigin);
  const [input, setInput] = useState(preset || '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!webOrigin)
      void sessionStorage
        .get(originKey)
        .then(setOrigin)
        .catch(() => setOrigin(null));
  }, []);
  async function connect() {
    setBusy(true);
    setError('');
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 10000);
    try {
      const url = new URL(input.trim());
      if (
        url.protocol !== 'https:' ||
        url.username ||
        url.password ||
        url.pathname !== '/' ||
        url.search ||
        url.hash
      )
        throw Error();
      const response = await fetch(url.origin + '/healthz', { redirect: 'error', signal: abort.signal });
      if (!response.ok || (await response.json()).status !== 'ok') throw Error();
      await sessionStorage.set(originKey, url.origin);
      setOrigin(url.origin);
    } catch {
      setError('Revisa la dirección HTTPS y comprueba que el servidor Rencash esté encendido.');
    } finally {
      clearTimeout(timer);
      setBusy(false);
    }
  }
  if (origin === undefined) return <Waiting />;
  if (!origin)
    return (
      <Page compact>
        <Header />
        <Copy kind="title">Conecta tu servidor</Copy>
        <Copy tone="muted">
          Confirma la dirección de Rencash o escribe la de tu instalación. Este servidor recibirá tus
          credenciales y guardará los datos de tu negocio.
        </Copy>
        <Field
          icon={Server}
          label="Servidor de Rencash"
          keyboardType="url"
          value={input}
          onChangeText={setInput}
          placeholder="https://cobros.ejemplo.com"
        />
        <Notice>{error}</Notice>
        <Action busy={busy} onPress={connect}>
          Conectar
        </Action>
        {preset && input !== preset && (
          <Action
            variant="plain"
            disabled={busy}
            onPress={() => {
              setInput(preset);
              setError('');
            }}
          >
            Usar servidor sugerido
          </Action>
        )}
      </Page>
    );
  return (
    <BoundSession
      key={origin}
      origin={origin}
      changeServer={
        webOrigin
          ? undefined
          : () => {
              setInput(origin);
              setError('');
              setOrigin(null);
            }
      }
    >
      {children}
    </BoundSession>
  );
}

function BoundSession({
  origin,
  changeServer,
  children,
}: {
  origin: string;
  changeServer?: () => void;
  children: ReactNode;
}) {
  const api = useMemo(() => createClient(origin), [origin]);
  const key = 'rencash_session_' + Array.from(origin, (c) => c.codePointAt(0)!.toString(16)).join('_');
  const [session, setSession] = useState<{ token: string; merchant: Merchant } | null>(null);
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
  async function signIn(email: string, password: string) {
    const result = await api.signIn(email, password);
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
  if (loading || error)
    return (
      <Waiting error={error} retry={restore}>
        {error && changeServer && (
          <Action variant="plain" onPress={changeServer}>
            Cambiar servidor
          </Action>
        )}
      </Waiting>
    );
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
        changeServer,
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
