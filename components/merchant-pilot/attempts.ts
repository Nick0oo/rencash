import type { Attempt, Collection } from './api';

export type Storage = {
  get: (key: string) => Promise<string | null>;
  set: (key: string, value: string) => Promise<void>;
  remove: (key: string) => Promise<void>;
};
type Completed = { attempt: Attempt; id: string };
type State = { active: Attempt | null; completed: Completed[] };
const keyFor = (merchant: string) =>
  `rencash_attempt_${Array.from(merchant)
    .map((c) => c.codePointAt(0)!.toString(16))
    .join('_')}`;
const queues = new Map<string, Promise<void>>();
async function exclusive<T>(key: string, action: () => Promise<T>): Promise<T> {
  const previous = queues.get(key) ?? Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((resolve) => {
    release = resolve;
  });
  queues.set(key, next);
  await previous;
  try {
    return await action();
  } finally {
    release();
    if (queues.get(key) === next) queues.delete(key);
  }
}
const isAttempt = (value: any): value is Attempt =>
  (value?.note === undefined ||
    (typeof value.note === 'string' &&
      !/[\0\uD800-\uDFFF]/u.test(value.note) &&
      [...value.note].length <= 140)) &&
  typeof value?.amount === 'string' &&
  /^\d+(\.\d{1,2})?$/.test(value.amount) &&
  Number(value.amount) > 0 &&
  typeof value.requestId === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value.requestId);

export function createAttempts(
  storage: Storage,
  merchant: string,
  uuid: () => string,
  send: (attempt: Attempt) => Promise<Collection>,
) {
  if (!merchant) throw new Error('Falta el comercio.');
  const key = keyFor(merchant);
  let state: State | null = null;
  async function save(next: State) {
    const raw = JSON.stringify(next);
    await storage.set(key, raw);
    if ((await storage.get(key)) !== raw)
      throw new Error('No se pudo confirmar el almacenamiento del recaudo.');
    state = next;
  }
  async function read() {
    state = null;
    const raw = await storage.get(key);
    if (raw === null) {
      state = { active: null, completed: [] };
      return state;
    }
    const parsed: State = JSON.parse(raw);
    if (
      !parsed ||
      !Array.isArray(parsed.completed) ||
      (parsed.active !== null && !isAttempt(parsed.active)) ||
      !parsed.completed.every(
        (item) => isAttempt(item.attempt) && typeof item.id === 'string' && item.id.length > 0,
      )
    )
      throw new Error('Los datos del recaudo guardado no son válidos.');
    state = parsed;
    return state;
  }
  async function load() {
    return exclusive(key, read);
  }
  async function submit(amount: string, note?: string) {
    if (!state) throw new Error('Carga el recaudo guardado antes de continuar.');
    return exclusive(key, async () => {
      try {
        const previous = state?.active;
        await read();
        if (previous && state!.active?.requestId !== previous.requestId)
          throw new Error('La referencia cambió. Recarga antes de continuar.');
        if (!state!.active) {
          const attempt = { amount, requestId: uuid(), ...(note?.trim() ? { note: note.trim() } : {}) };
          if (!isAttempt(attempt)) throw new Error('Revisa el monto y la nota antes de continuar.');
          await save({ ...state!, active: attempt });
        }
        const attempt = state!.active!;
        const result = await send(attempt);
        if (typeof result?.id !== 'string' || !result.id)
          throw new Error('La respuesta no contiene un identificador de recaudo.');
        // PostgreSQL owns history. Keep only the confirmation needed to unlock a new charge.
        if (!state!.completed.some((item) => item.attempt.requestId === attempt.requestId)) {
          const confirmed = { amount: attempt.amount, requestId: attempt.requestId };
          await save({ active: attempt, completed: [{ attempt: confirmed, id: result.id }] });
        }
        return result;
      } catch (e) {
        // A failed write or read can have changed storage despite reporting failure.
        state = null;
        throw e;
      }
    });
  }
  async function startNew() {
    if (!state) throw new Error('Carga el recaudo guardado antes de continuar.');
    return exclusive(key, async () => {
      const previous = state?.active;
      try {
        await read();
        if (
          !previous ||
          state!.active?.requestId !== previous.requestId ||
          !state!.completed.some((item) => item.attempt.requestId === previous.requestId)
        )
          throw new Error('Primero confirma y guarda el recaudo anterior.');
        await save({ ...state!, active: null });
      } catch (e) {
        state = null;
        throw e;
      }
    });
  }
  return { load, submit, startNew };
}
