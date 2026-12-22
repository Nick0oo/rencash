import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, View, useWindowDimensions } from 'react-native';
import { router } from 'expo-router';
import * as Crypto from 'expo-crypto';
import { ArrowRight, Delete, NotebookPen, QrCode, Store } from 'lucide-react-native';
import { font, usePalette } from '@/theme/merchant';
import { PILOT_MINIMUM_AMOUNT_COP as min, MAXIMUM_AMOUNT_COP as max } from '@/shared/factus-sandbox';
import {
  Action,
  Copy,
  Field,
  Header,
  Notice,
  Page,
  Panel,
  Steps,
  Waiting,
  between,
  centered,
  messageOf,
  row,
} from '@/components/merchant-pilot/kit';
import { useMerchant } from '@/components/merchant-pilot/session';
import { useFactus } from '@/components/merchant-pilot/factus';
import { Nav } from '@/components/merchant-pilot/nav';
import { createAttempts } from '@/components/merchant-pilot/attempts';
import { attemptStorage } from '@/components/merchant-pilot/storage';
import type { Attempt, Collection } from '@/components/merchant-pilot/api';
import { canonicalAmount, editAmount, money } from '@/components/merchant-pilot/money';
import { Receipt } from '@/components/merchant-pilot/receipt';
import { edition } from '@/shared/edition';
import { LibreQR } from '@/components/merchant-pilot/edition-panels';

function uuid() {
  if (Platform.OS !== 'web') return Crypto.randomUUID();
  if (!globalThis.isSecureContext || !globalThis.crypto?.randomUUID)
    throw Error('Necesitas una conexión segura para cobrar.');
  return globalThis.crypto.randomUUID();
}

export default function ChargeRoute() {
  return edition === 'libre' ? <LibreQR /> : <Checkout />;
}
function Checkout() {
  const { principal, token, api, origin, draft, clearDraft } = useMerchant();
  const { status } = useFactus();
  const c = usePalette();
  const { height } = useWindowDimensions();
  const compact = height < 760;
  const manager = useMemo(
    () =>
      createAttempts(
        attemptStorage,
        Platform.OS === 'web' ? principal.id : origin + '/' + principal.id,
        uuid,
        (attempt) => api.createCollection(token, attempt),
      ),
    [api, token, principal.id, origin],
  );
  const [raw, setRaw] = useState(() => (draft ? draft.amount.replace(/\.00$/, '').replace('.', ',') : ''));
  const [note, setNote] = useState(() => draft?.note ?? '');
  useEffect(() => {
    if (draft) clearDraft();
  }, [draft, clearDraft]);
  const [step, setStep] = useState<'amount' | 'review'>('amount');
  const [pending, setPending] = useState<Attempt | null>(null);
  const [result, setResult] = useState<Collection | null>(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const connected = !status || status.connection === 'connected';
  const load = useCallback(async () => {
    try {
      const saved = await manager.load();
      if (
        saved.active &&
        saved.completed.some((item) => item.attempt.requestId === saved.active?.requestId)
      ) {
        await manager.startNew();
      } else if (saved.active) {
        setPending(saved.active);
        setStep('review');
      }
      setLoaded(true);
    } catch {
      setLoaded(false);
      setError('No se pudo recuperar el último cobro. Reintenta antes de crear otro.');
    }
  }, [manager]);
  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);
  const amount = pending?.amount || canonicalAmount(raw);
  const value = Number(amount);
  const valid = value >= min && value <= max;
  const review = useCallback(() => {
    if (!valid) return setError('Ingresa un monto entre ' + money(min) + ' y ' + money(max) + '.');
    setError('');
    setStep('review');
  }, [valid]);
  useEffect(() => {
    if (Platform.OS !== 'web' || step !== 'amount' || result || !loaded) return;
    const key = (ev: KeyboardEvent) => {
      if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.target instanceof HTMLInputElement) return;
      if (ev.key === 'Enter' && ev.target === document.body && connected) {
        review();
        return;
      }
      if (!/^(\d|,|\.|Backspace)$/.test(ev.key)) return;
      ev.preventDefault();
      setError('');
      setRaw((old) => editAmount(old, ev.key === 'Backspace' ? 'delete' : ev.key === '.' ? ',' : ev.key));
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [step, result, loaded, review, connected]);
  async function create() {
    if (lock.current || !loaded) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const response = await manager.submit(amount, note);
      setResult({ ...response, note: pending?.note ?? note.trim() });
      setPending(null);
      setRaw('');
      setNote('');
      setStep('amount');
    } catch (e) {
      await load();
      setError(messageOf(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  if (!loaded)
    return (
      <Waiting
        error={error}
        retry={() => {
          setError('');
          void load();
        }}
      />
    );
  if (result)
    return (
      <Receipt
        initial={result}
        id={result.id}
        onDone={() => {
          setResult(null);
          setLoaded(false);
          void load();
        }}
      />
    );
  if (step === 'review')
    return (
      <Page>
        {pending ? (
          <Header gear />
        ) : (
          <Header title="Revisar cobro" back={() => setStep('amount')} disabled={busy} />
        )}
        <Steps labels={['1. Monto', '2. Detalles', '3. QR']} index={1} />
        <Panel style={{ gap: 10 }}>
          <View style={between}>
            <Copy tone="muted">Total a cobrar</Copy>
          </View>
          <Copy kind="amount" adjustsFontSizeToFit numberOfLines={1}>
            {money(amount)}
          </Copy>
          <Copy tone="muted">Pesos colombianos · QR válido por 20 min</Copy>
        </Panel>
        {pending ? (
          <>
            <Notice info>
              El último envío quedó sin confirmar. Reintenta con la misma referencia para evitar duplicados.
            </Notice>
            {pending.note && <Copy>{pending.note}</Copy>}
          </>
        ) : (
          <View style={{ gap: 8 }}>
            <Field
              icon={NotebookPen}
              label="Nota interna (opcional)"
              placeholder="Ej. Pedido 24, mesa 3"
              maxLength={140}
              autoCapitalize="sentences"
              value={note}
              editable={!busy}
              onChangeText={setNote}
            />
            <Copy tone="muted" kind="caption">
              Solo tu negocio verá esta nota en el historial.
            </Copy>
          </View>
        )}
        <Notice>{error}</Notice>
        <Action busy={busy} icon={QrCode} onPress={create}>
          {pending ? 'Reintentar este cobro' : 'Generar QR'}
        </Action>
        {pending ? (
          <Action variant="plain" onPress={() => router.push('/historial')}>
            Ver historial
          </Action>
        ) : (
          <Action disabled={busy} variant="plain" onPress={() => setStep('amount')}>
            Editar monto
          </Action>
        )}
      </Page>
    );
  const [integer, fraction] = raw.split(',');
  const display = money(integer || 0) + (fraction === undefined ? '' : ',' + fraction);
  return (
    <Page footer={<Nav active="cobrar" />}>
      <Header gear />
      <View style={{ gap: compact ? 12 : 20, flexGrow: 1, justifyContent: 'space-evenly' }}>
        <View style={{ ...row, justifyContent: 'center', gap: 7 }}>
          <Store size={16} color={c.muted} />
          <Copy tone="muted" numberOfLines={1} style={{ flexShrink: 1 }}>
            {principal.name || 'Mi negocio'}
          </Copy>
        </View>
        <View style={{ ...centered, gap: 6 }}>
          <Copy kind="button">¿Cuánto vas a cobrar?</Copy>
          <Copy
            kind="amount"
            accessibilityLiveRegion="polite"
            adjustsFontSizeToFit
            numberOfLines={1}
            style={{
              fontSize: display.length > 10 ? 37 : 53,
              lineHeight: 67,
              textAlign: 'center',
              letterSpacing: -2.1,
            }}
          >
            {display}
          </Copy>
          <Copy tone={value > max ? 'danger' : 'muted'} kind="caption">
            {value > max ? 'Máximo ' + money(max) : 'COP · Mínimo ' + money(min)}
          </Copy>
        </View>
        <View style={{ ...row, justifyContent: 'center', gap: 8 }}>
          {[10000, 20000, 50000].map((n) => (
            <Pressable
              key={n}
              accessibilityRole="button"
              onPress={() => {
                setError('');
                setRaw(String(n));
              }}
              style={({ pressed }) => ({
                ...centered,
                paddingHorizontal: 5,
                flex: 1,
                maxWidth: 120,
                opacity: pressed ? 0.72 : 1,
                minHeight: 44,
                borderRadius: 22,
                backgroundColor: value === n ? c.action : c.subtle,
              })}
            >
              <Copy style={{ fontFamily: font.bold, color: value === n ? c.onAction : c.ink }}>
                {money(n)}
              </Copy>
            </Pressable>
          ))}
        </View>
        <View style={{ gap: compact ? 3 : 6 }}>
          {['123', '456', '789', ',0x'].map((keys) => (
            <View key={keys} style={row}>
              {keys.split('').map((key) => {
                const del = key === 'x';
                return (
                  <Pressable
                    key={key}
                    accessibilityRole="button"
                    accessibilityLabel={del ? 'Borrar dígito' : key === ',' ? 'Decimales' : key}
                    onPress={() => {
                      setError('');
                      setRaw((prev) => editAmount(prev, del ? 'delete' : key));
                    }}
                    onLongPress={del ? () => setRaw('') : undefined}
                    style={({ pressed }) => ({
                      ...centered,
                      flex: 1,
                      height: compact ? 49 : 58,
                      borderRadius: 18,
                      backgroundColor: pressed ? c.line : c.surface,
                    })}
                  >
                    {del ? (
                      <Delete color={c.ink} size={24} />
                    ) : (
                      <Copy kind="section" style={{ fontFamily: font.bold, fontSize: 25, lineHeight: 34 }}>
                        {key}
                      </Copy>
                    )}
                  </Pressable>
                );
              })}
            </View>
          ))}
        </View>
        <Notice>{error}</Notice>
        {connected ? (
          <Action icon={ArrowRight} onPress={review}>
            Continuar
          </Action>
        ) : (
          <Action icon={ArrowRight} onPress={() => router.push('/conectar')}>
            Conectar Factus para cobrar
          </Action>
        )}
      </View>
    </Page>
  );
}
