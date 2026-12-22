import { AppState } from 'react-native';
import { getRandomBytes } from 'expo-crypto';
import { fetch as nativeFetch } from 'expo/fetch';
import { edition } from '@/shared/edition';
import { libre } from '../libre/bridge';
import { watchMail } from '../libre/Mail';
import { createLocalData } from '../local/client';
import { deviceIdentity } from './device-identity';
import { sessionStorage } from './storage';
import { createClient, type Merchant } from './api';

export function createDeviceClient():ReturnType<typeof createClient> {
  const identity = deviceIdentity(sessionStorage, getRandomBytes, nativeFetch as typeof fetch);
  // Unavailable features have no server origin. Never route a local sale to the registry.
  const client = createClient(undefined);
  async function attach<T extends {merchant: Merchant}>(current:T) {
    if (edition === 'local') Object.assign(client, createLocalData(current.merchant.id));
    else await libre.activate(current.merchant.id);
    return current;
  }
  client.register = identity.register;
  client.signIn = async (email,password) => attach(await identity.signIn(email,password));
  client.session = async token => attach(await identity.session(token));
  client.signOut = async token => {
    if (edition === 'libre') await libre.activate(null);
    await identity.signOut(token);
  };
  return client;
}

export function resumeDevice(id:string) {
  if (edition === 'libre') return watchMail(id);
  const data = createLocalData(id);
  let active = true;
  let running = false;
  const sync = () => {
    if (running) return;
    running = true;
    void data.reconcile(() => active && AppState.currentState === 'active')
      .catch(() => {}).finally(() => {running=false;});
  };
  sync();
  const sub = AppState.addEventListener('change', state => { if (state === 'active') sync(); });
  return () => { active = false; sub.remove(); };
}
