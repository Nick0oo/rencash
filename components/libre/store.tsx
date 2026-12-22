import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { useMerchant } from '@/components/merchant-pilot/session';
import { libre, type NoticeItem } from './bridge';
import { DEFAULT_LIBRE_PREFS, librePrefsKey, readLibrePrefs, type LibrePrefs } from './logic';

export type LibreBridgeStatus = {
  enabled: boolean;
  voice: boolean;
  packages: string[];
  apps: { id: string; name: string }[];
};

async function readStore(key: string): Promise<string | null> {
  if (Platform.OS === 'web') {
    try {
      return globalThis.localStorage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  }
  return SecureStore.getItemAsync(key);
}

async function writeStore(key: string, value: string): Promise<void> {
  if (Platform.OS === 'web') {
    try {
      globalThis.localStorage?.setItem(key, value);
    } catch {
      // Ignore web quota/privacy errors gracefully.
    }
    return;
  }
  await SecureStore.setItemAsync(key, value);
}

type PrefsListener = (key: string, next: LibrePrefs) => void;
const prefsListeners = new Set<PrefsListener>();

function emitPrefsChange(key: string, next: LibrePrefs) {
  for (const listener of prefsListeners) {
    listener(key, next);
  }
}

export function useLibrePrefs() {
  const { principal } = useMerchant();
  const key = librePrefsKey(principal.id);
  const [prefs, setPrefs] = useState<LibrePrefs | null>(null);
  const [storageError, setStorageError] = useState(false);
  const current = useRef<LibrePrefs>(DEFAULT_LIBRE_PREFS);
  const queue = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    let active = true;
    const onExternal: PrefsListener = (changedKey, next) => {
      if (!active || changedKey !== key) return;
      current.current = next;
      setPrefs(next);
    };
    prefsListeners.add(onExternal);
    void readStore(key).then(
      (raw) => {
        if (!active) return;
        const parsed = readLibrePrefs(raw);
        current.current = parsed;
        setPrefs(parsed);
        setStorageError(false);
      },
      () => {
        if (!active) return;
        current.current = DEFAULT_LIBRE_PREFS;
        setPrefs(DEFAULT_LIBRE_PREFS);
        setStorageError(true);
      },
    );
    return () => {
      active = false;
      prefsListeners.delete(onExternal);
    };
  }, [key]);

  const update = useCallback(
    (updater: Partial<LibrePrefs> | ((prev: LibrePrefs) => LibrePrefs)) => {
      const next = typeof updater === 'function' ? updater(current.current) : { ...current.current, ...updater };
      current.current = next;
      setPrefs(next);
      emitPrefsChange(key, next);
      queue.current = queue.current
        .then(() => writeStore(key, JSON.stringify(next)))
        .then(
          () => setStorageError(false),
          () => setStorageError(true),
        );
    },
    [key],
  );

  return { prefs, update, storageError, accountId: principal.id };
}

export function useLibreData() {
  const [status, setStatus] = useState<LibreBridgeStatus | null>(null);
  const [nowMs, setNowMs] = useState(Date.now);
  const [items, setItems] = useState<NoticeItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const busyRef = useRef(false);

  const refresh = useCallback(async (silent = false) => {
    if (busyRef.current) return;
    busyRef.current = true;
    if (!silent) setLoading(true);
    try {
      const [nextStatus, nextItems] = await Promise.all([libre.status(), libre.list()]);
      setStatus(nextStatus);
      setNowMs(Date.now());
      setItems([...nextItems].sort((a, b) => b.at - a.at));
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudieron cargar los avisos locales.');
    } finally {
      busyRef.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(() => refresh());
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') void refresh(true);
    }, 15000);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh(true);
    });
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [refresh]);

  return { status, setStatus, items, setItems, loading, error, setError, refresh, nowMs };
}
