import { useEffect, useState } from 'react';
import { AppState, PermissionsAndroid, Platform } from 'react-native';
import { fetch } from 'expo/fetch';
import * as SecureStore from 'expo-secure-store';
import { Action, Copy, Field, Notice, Panel } from '../merchant-pilot/kit';
import { useMerchant } from '../merchant-pilot/session';
import { requireNativeModule } from 'expo';
import { libre, type NoticeItem } from './bridge';

const native = () => requireNativeModule<{
  startMail(owner: string, origin: string, token: string, box: string, after: string): Promise<void>;
  forgetMail(owner: string, box: string): Promise<void>;
  stopMail(owner: string): Promise<void>;
  mailRunning(owner: string): Promise<boolean>;
  mailCursor(owner: string, box: string): Promise<string>;
}>('RencashLibre');
const boxOf = (device: Device) => device.address.split('@')[0];

type Device = { origin: string; address: string; token: string };
const secret = /^[a-f0-9]{64}$/;
const storageKey = (id: string) => 'libre.mail.' + Array.from(id, c => c.codePointAt(0)!.toString(16)).join('.');
const cursorKey = (device: Device) => 'libre.after.' + device.address.split('@')[0];
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

function server(input: string) {
  const url = new URL(input.trim());
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' ||
      url.search || url.hash || url.origin.length > 300) throw Error();
  return url.origin;
}

function deviceOf(origin: string, value: Partial<Device>): Device {
  if (typeof value.address !== 'string' || !/^[a-f0-9]{32}@[a-z0-9.-]{1,253}$/.test(value.address) ||
      typeof value.token !== 'string' || !secret.test(value.token)) throw Error();
  return { origin: server(origin), address: value.address, token: value.token };
}

async function read(id: string) {
  const raw = await SecureStore.getItemAsync(storageKey(id));
  if (!raw) return null;
  const device: Device = JSON.parse(raw);
  return deviceOf(device.origin, device);
}

async function request(origin: string, token: string, method: string, path = 'device') {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(server(origin) + '/v1/' + path, {
      method, signal: controller.signal, redirect: 'error', credentials: 'omit',
      headers: { Authorization: 'Bearer ' + token },
    });
    if (!response.ok || response.redirected) throw Error();
    if (method === 'DELETE') {
      if (response.status !== 204) throw Error();
      return null;
    }
    return await response.json();
  } finally {
    clearTimeout(timeout);
  }
}

type Watch = { id: string; sync: () => Promise<void>; generation: number };
let active: Watch | undefined;
const revoking = new Set<string>();

async function poll(watch: Watch) {
  const generation = watch.generation;
  const current = () => active === watch && watch.generation === generation &&
    !revoking.has(watch.id) && AppState.currentState === 'active';
  const device = await read(watch.id);
  if (!device || !current()) return;
  const key = cursorKey(device);
  const box = boxOf(device);
  let after = Math.max(Number(await SecureStore.getItemAsync(key) ?? 0),
    Number(await native().mailCursor(watch.id, box)));
  if (!current() || !Number.isSafeInteger(after) || after < 0) return;
  const rows = await request(device.origin, device.token, 'GET', 'notices?after=' + after);
  if (!Array.isArray(rows) || rows.length > 50) throw Error();
  for (const row of rows) {
    if (!row || typeof row.id !== 'string' || !secret.test(row.id) ||
        !Number.isSafeInteger(row.seq) || row.seq <= after ||
        !Number.isSafeInteger(row.amount) || row.amount < 1 || row.amount > 999999999999 ||
        !Number.isSafeInteger(row.at) || row.at < 1 || row.at > Date.now() + 60000) throw Error();
    if (!current()) return;
    if (row.at > Date.now() - 86400000) {
      const item: NoticeItem & {owner: string; box: string; seq: number} = {
        owner: watch.id, box, seq: row.seq,
        id: 'mail-' + row.id, amount: row.amount, at: row.at, app: row.app === 'Nequi' || row.app === 'Bancolombia' ? row.app : 'Correo',
        direction: 'credit', account: '', source: 'email', verified: true,
      };
      await libre.receiveMail(item);
    }
    if (!current()) return;
    after = row.seq;
    await SecureStore.setItemAsync(key, String(after), options);
  }
}

export function watchMail(accountId: string): () => void {
  if (!accountId || Platform.OS !== 'android') return () => {};
  let pending: Promise<void> | undefined;
  const watch: Watch = {
    id: accountId, generation: 0,
    sync: () => pending ??= poll(watch).finally(() => { pending = undefined; }),
  };
  active = watch;
  const tick = () => {
    if (active === watch && AppState.currentState === 'active') void watch.sync().catch(() => {});
  };
  const listener = AppState.addEventListener('change', state => {
    if (state === 'active') tick();
    else watch.generation++;
  });
  const timer = setInterval(tick, 15000);
  tick();
  return () => {
    if (active === watch) active = undefined;
    clearInterval(timer);
    listener.remove();
  };
}

export function Mail() {
  const { principal } = useMerchant();
  if (Platform.OS !== 'android') return <Notice info>La validación por correo requiere la app de Android.</Notice>;
  return <Settings key={principal.id} id={principal.id} />;
}

function Settings({ id }: { id: string }) {
  const [device, setDevice] = useState<Device | null>();
  const [running, setRunning] = useState(false);
  useEffect(() => {
    const refresh = () => { void native().mailRunning(id).then(setRunning).catch(() => setRunning(false)); };
    refresh();
    const listener = AppState.addEventListener('change', refresh);
    return () => listener.remove();
  }, [id]);
  const [origin, setOrigin] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  useEffect(() => {
    void read(id).then(setDevice).catch(() => setStatus('No se pudo leer el almacenamiento seguro.'));
  }, [id]);

  async function run(action: 'link' | 'sync' | 'remove' | 'start' | 'stop') {
    if (busy) return;
    setBusy(true);
    setStatus('');
    try {
      if (action === 'link') {
        const host = server(origin);
        if (!secret.test(code.trim())) throw Error();
        const next = deviceOf(host, await request(host, code.trim(), 'POST'));
        setCode('');
        try {
          await SecureStore.setItemAsync(storageKey(id), JSON.stringify(next), options);
        } catch {
          await request(host, next.token, 'DELETE');
          throw Error();
        }
        setDevice(next);
        if (active?.id === id) void active.sync().catch(() => {});
      } else if (action === 'start' && device) {
        if (Number(Platform.Version) >= 33 && await PermissionsAndroid.request(
          PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS) !== PermissionsAndroid.RESULTS.GRANTED) throw Error();
        const after = await SecureStore.getItemAsync(cursorKey(device)) ?? '0';
        if (active?.id !== id || AppState.currentState !== 'active') throw Error();
        await native().startMail(id, device.origin, device.token, boxOf(device), after);
        setRunning(true);
      } else if (action === 'stop') {
        await native().stopMail(id);
        setRunning(false);
      } else if (action === 'remove' && device) {
        revoking.add(id);
        await native().stopMail(id);
        setRunning(false);
        if (active?.id === id) active.generation++;
        await request(device.origin, device.token, 'DELETE');
        if (active?.id === id) active.generation++;
        await SecureStore.deleteItemAsync(storageKey(id));
        setDevice(null);
        await native().forgetMail(id, boxOf(device));
        await SecureStore.deleteItemAsync(cursorKey(device));
      } else if (active?.id === id) {
        await active.sync();
        setStatus('Consulta completada.');
      } else throw Error();
    } catch {
      setStatus(action === 'start' ? 'Permite las notificaciones y vuelve a iniciar la consulta en segundo plano.' :
        action === 'link' ? 'Revisa el servidor HTTPS y el código de un solo uso.' :
        action === 'remove' ? 'No se pudo completar la desvinculación. Vuelve a intentarlo.' :
        'No se pudieron consultar los avisos.');
    } finally {
      if (action === 'remove') revoking.delete(id);
      setBusy(false);
    }
  }

  return (
    <Panel>
      <Copy kind="section">Avisos por correo</Copy>
      <Copy>Recibe reenvío automático de avisos de abono de Bancolombia y Nequi con firma DKIM del banco, o alertas firmadas de un intermediario propio. No uses reenvío manual (Fwd:) ni reenvíes todo tu buzón. Confirma el abono en tu banco antes de entregar el pedido.</Copy>
      {device ? (
        <>
          <Copy>Crea una regla de reenvío automático solo para avisos de Bancolombia o Nequi (o apunta tu intermediario firmado) a esta dirección privada. Con la app abierta se consulta cada 15 segundos. La consulta opcional en segundo plano muestra una notificación con la acción Detener. Android puede limitar su duración.</Copy>
          <Copy selectable kind="button">{device.address}</Copy>
          <Copy selectable>{device.origin}</Copy>
          <Action disabled={busy} variant="soft" onPress={() => void run('sync')}>Consultar ahora</Action>
          <Action disabled={busy} variant="soft" onPress={() => void run(running ? 'stop' : 'start')}>
            {running ? 'Detener consulta en segundo plano' : 'Consultar en segundo plano'}
          </Action>
          <Action disabled={busy} variant="danger" onPress={() => void run('remove')}>Revocar y borrar del servidor</Action>
        </>
      ) : device === null ? (
        <>
          <Copy>Usa solo un servidor HTTPS de confianza. Verifica DKIM del banco o la firma del emisor en memoria y guarda solo el aviso mínimo durante 24 horas.</Copy>
          <Field label="Servidor de correo" placeholder="https://…" keyboardType="url" autoCapitalize="none"
            autoCorrect={false} value={origin} onChangeText={setOrigin} editable={!busy} />
          <Field label="Código de vinculación" secureTextEntry autoCapitalize="none" autoCorrect={false}
            value={code} onChangeText={setCode} editable={!busy} />
          <Action busy={busy} disabled={!origin || !code} onPress={() => void run('link')}>Vincular dispositivo</Action>
        </>
      ) : null}
      {status ? <Notice info>{status}</Notice> : null}
    </Panel>
  );
}
