import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { useMerchant } from '@/components/merchant-pilot/session';
import { librePrefsKey } from './logic';
import { parseLibreLanguage, translateLibre, type LibreLanguage, type LibreMessage } from './language-catalog';

type Snapshot = { language: LibreLanguage; error: boolean; ready: boolean };
type Entry = { snapshot: Snapshot; listeners: Set<() => void>; started: boolean; revision: number; queue: Promise<void> };
const entries = new Map<string, Entry>();
function entryFor(key: string): Entry {
  let entry = entries.get(key);
  if (!entry) {
    entry = { snapshot: { language: 'es', error: false, ready: false }, listeners: new Set(), started: false, revision: 0, queue: Promise.resolve() };
    entries.set(key, entry);
  }
  return entry;
}
function publish(entry: Entry, snapshot: Snapshot) {
  entry.snapshot = snapshot;
  entry.listeners.forEach((listener) => listener());
}
async function read(key: string): Promise<string | null> {
  return Platform.OS === 'web' ? globalThis.localStorage.getItem(key) : SecureStore.getItemAsync(key);
}
async function write(key: string, value: string): Promise<void> {
  if (Platform.OS === 'web') globalThis.localStorage.setItem(key, value);
  else await SecureStore.setItemAsync(key, value);
}
function load(entry: Entry, key: string) {
  if (entry.started) return;
  entry.started = true;
  const revision = entry.revision;
  void read(key).then((value) => {
    if (entry.revision === revision) publish(entry, { language: parseLibreLanguage(value), error: false, ready: true });
  }, () => {
    if (entry.revision === revision) publish(entry, { language: 'es', error: true, ready: true });
  });
}
function saveLanguage(entry: Entry, key: string, language: LibreLanguage) {
  const revision = ++entry.revision;
  publish(entry, { language, error: false, ready: true });
  entry.queue = entry.queue.then(() => write(key, language)).then(() => {
    if (entry.revision === revision) publish(entry, { language, error: false, ready: true });
  }, () => {
    if (entry.revision === revision) publish(entry, { language, error: true, ready: true });
  });
}
export function useLibreLanguage() {
  const { principal } = useMerchant();
  const key = `${librePrefsKey(principal.id)}_language`;
  const entry = entryFor(key);
  const subscribe = useCallback((listener: () => void) => {
    entry.listeners.add(listener);
    return () => { entry.listeners.delete(listener); };
  }, [entry]);
  const getSnapshot = useCallback(() => entry.snapshot, [entry]);
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  useEffect(() => { load(entry, key); }, [entry, key]);
  const setLanguage = useCallback((language: LibreLanguage) => {
    saveLanguage(entry, key, language);
  }, [entry, key]);
  const t = useCallback((message: LibreMessage) => translateLibre(snapshot.language, message), [snapshot.language]);
  return { ...snapshot, setLanguage, t };
}
