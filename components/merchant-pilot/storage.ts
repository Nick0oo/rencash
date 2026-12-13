import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import type { Storage } from './attempts';

// Web persistence is reserved for collection references; never use for sessions or credentials.
export const attemptStorage: Storage = Platform.OS === 'web' ? {
  get: async key => globalThis.localStorage.getItem(key),
  set: async (key, value) => { globalThis.localStorage.setItem(key, value); },
  remove: async key => { globalThis.localStorage.removeItem(key); },
} : {
  get: key => SecureStore.getItemAsync(key),
  set: (key, value) => SecureStore.setItemAsync(key, value),
  remove: key => SecureStore.deleteItemAsync(key),
};
export const sessionStorage: Storage = {
  get: key => Platform.OS === 'web' ? Promise.resolve(null) : SecureStore.getItemAsync(key),
  set: (key, value) => Platform.OS === 'web' ? Promise.resolve() : SecureStore.setItemAsync(key, value),
  remove: key => Platform.OS === 'web' ? Promise.resolve() : SecureStore.deleteItemAsync(key),
};
