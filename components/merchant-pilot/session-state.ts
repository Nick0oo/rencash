import type { Merchant } from './api';
import type { Storage } from './attempts';

export async function rejectSession(storage: Storage, key: string) { await storage.remove(key); }
export async function restoreSession(storage: Storage, key: string, verify: (token: string) => Promise<{ merchant: Merchant }>) {
  const token = await storage.get(key);
  if (!token) return null;
  try { const result = await verify(token); return { token, merchant: result.merchant }; }
  catch (error) {
    if (typeof error === 'object' && error !== null && 'status' in error && error.status === 401) { await rejectSession(storage, key); return null; }
    throw error;
  }
}
