import { useCallback, useEffect, useRef, useState } from 'react';
import * as Speech from 'expo-speech';
import { edition } from '@/shared/edition';
import { AppState, Image, Platform, View } from 'react-native';
import { CheckCircle2, Clock3, Hourglass, RefreshCw, TimerOff } from 'lucide-react-native';
import { router, useFocusEffect } from 'expo-router';
import { brand, font, usePalette } from '@/theme/merchant';
import type { Collection, HistoryItem } from './api';
import { useMerchant } from './session';
import { Action, Copy, Header, Notice, Page, Panel, Steps, centered, messageOf, row } from './kit';
import { captions, dateLabel, money, stateOf } from './money';

export function Status({ status }: { status: HistoryItem['status'] }) {
  const c = usePalette();
  const [Icon, color, backgroundColor] = (
    {
      paid: [CheckCircle2, c.good, c.goodBg],
      ready: [Clock3, c.active, c.subtle],
      pending_verification: [Hourglass, c.alert, c.alertBg],
      expired: [TimerOff, c.muted, c.subtle],
    } as const
  )[status];
  return (
    <View
      style={{
        ...row,
        gap: 5,
        alignSelf: 'center',
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 14,
        backgroundColor,
      }}
    >
      <Icon size={15} color={color} />
      <Copy accessibilityLiveRegion="polite" kind="caption" style={{ color, fontFamily: font.bold }}>
        {captions[status]}
      </Copy>
    </View>
  );
}

export function Receipt({ id, initial, onDone }: { id: string; initial?: Collection; onDone: () => void }) {
  const { api, token, repeat } = useMerchant();
  const [item, setItem] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const lock = useRef(false);
  const c = usePalette();
  const refresh = useCallback(
    async (silent = false) => {
      if (lock.current) return;
      lock.current = true;
      if (!silent) setBusy(true);
      try {
        setItem(await api.collection(token, id));
        setError('');
        setNow(Date.now());
      } catch (e) {
        setError(messageOf(e));
      } finally {
        lock.current = false;
        setBusy(false);
      }
    },
    [api, id, token],
  );
  useEffect(() => {
    if (!initial) void Promise.resolve().then(() => refresh());
  }, [initial, refresh]);
  const status = item && stateOf(item, now);
  const announced = useRef<string | null>(null);
  useEffect(() => {
    if (!initial || !item || status !== 'paid' || announced.current === item.id) return;
    announced.current = item.id;
    if (AppState.currentState === 'active' && Platform.OS !== 'web') {
      Speech.speak('Pago de prueba confirmado. ' + item.amount.replace(/\.00$/, '').replace('.', ',') + ' pesos.', { language: 'es-CO' });
    }
  }, [initial, item, status]);
  const running = status === 'ready' || status === 'pending_verification';
  useFocusEffect(
    useCallback(() => {
      if (!running) return;
      const tick = setInterval(() => setNow(Date.now()), 1000);
      const poll = setInterval(() => {
        if (AppState.currentState === 'active') void refresh(true);
      }, 15000);
      return () => {
        clearInterval(tick);
        clearInterval(poll);
      };
    }, [refresh, running]),
  );
  const seconds = item?.expiresAt ? Math.ceil((Date.parse(item.expiresAt) - now) / 1000) : 0;
  const timer = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  return (
    <Page>
      <Header back={onDone} title={initial ? 'Cobro con QR' : 'Detalle del cobro'} />
      {initial && <Steps labels={['1. Monto', '2. Detalles', '3. QR']} index={2} />}
      {item && status && (
        <Panel style={{ ...centered, gap: 14 }}>
          <Status status={status} />
          <Copy kind="amount" adjustsFontSizeToFit numberOfLines={1}>
            {money(item.amount)}
          </Copy>
          {status === 'ready' && item.qr && (
            <View
              style={{
                width: '100%',
                maxWidth: 290,
                padding: 16,
                backgroundColor: brand.white,
                borderRadius: 18,
              }}
            >
              <Image
                accessibilityLabel="QR de cobro de Factus"
                source={{ uri: item.qr }}
                style={{ width: '100%', aspectRatio: 1 }}
                resizeMode="contain"
              />
            </View>
          )}
          {status === 'paid' && <CheckCircle2 size={66} color={c.good} />}
          <Copy style={{ textAlign: 'center' }}>
            {status === 'paid'
              ? 'Pago confirmado por Factus'
              : status === 'expired'
                ? 'Este QR venció. Consulta el estado antes de volver a cobrar.'
                : status === 'pending_verification'
                  ? 'Esperando confirmación de Factus. Evita crear otro cobro para esta venta.'
                  : seconds > 0
                    ? 'El QR vence en ' + timer
                    : 'Escanea el QR para pagar'}
          </Copy>
          <Copy tone="muted" kind="caption">
            COP · Factus Pay
          </Copy>
        </Panel>
      )}
      <Notice>{error}</Notice>
      {status !== 'paid' && (
        <Action busy={busy} variant="soft" icon={RefreshCw} onPress={() => refresh()}>
          {edition === 'local' ? 'Verificar pago' : 'Consultar estado'}
        </Action>
      )}
      {initial ? (
        <Action onPress={onDone}>Nuevo cobro</Action>
      ) : (
        item && (
          <View style={{ gap: 10 }}>
            <Copy kind="button">Nota interna</Copy>
            <Copy>{item.note || 'Sin nota'}</Copy>
            {item.createdAt && <Copy tone="muted">{dateLabel(item.createdAt)} · Colombia</Copy>}
            <Copy kind="button">Referencia del cobro</Copy>
            <Copy selectable tone="muted" kind="caption">
              {id}
            </Copy>
            {(status === 'paid' || status === 'expired') && (
              <Action
                onPress={() => {
                  repeat({ amount: item.amount, note: item.note });
                  router.replace('/cobrar');
                }}
              >
                Repetir cobro
              </Action>
            )}
          </View>
        )
      )}
    </Page>
  );
}
