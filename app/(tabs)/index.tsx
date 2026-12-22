import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Platform, Pressable, Share, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { ArrowRight, ChevronRight, Clock3, Copy as Duplicate, Share2, Unplug } from 'lucide-react-native';
import { font, usePalette } from '@/theme/merchant';
import { useDeviceSettings } from '@/theme/device';
import {
  Action,
  Copy,
  Header,
  Notice,
  Page,
  between,
  centered,
  messageOf,
  row,
} from '@/components/merchant-pilot/kit';
import { Nav } from '@/components/merchant-pilot/nav';
import { useMerchant } from '@/components/merchant-pilot/session';
import { useFactus } from '@/components/merchant-pilot/factus';
import { Balance } from '@/components/merchant-pilot/balance';
import { closingReport, periods } from '@/components/merchant-pilot/summary';
import { dateLabel, money, stateOf } from '@/components/merchant-pilot/money';
import { Status } from '@/components/merchant-pilot/receipt';
import type { HistoryItem, Summary } from '@/components/merchant-pilot/api';

import { edition } from '@/shared/edition';
import { LibreHome } from '@/components/merchant-pilot/edition-panels';

type Snapshot = { summary: Summary; recent: HistoryItem[] };

export default function HomeRoute() {
  return edition === 'libre' ? <LibreHome /> : <Dashboard />;
}
function Dashboard() {
  const { api, token, principal } = useMerchant();
  const { status } = useFactus();
  const c = usePalette();
  const { preferences: { period, hideOnReturn }, change } = useDeviceSettings();
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const retry = useRef<(() => Promise<void>) | null>(null);
  const [hidden, setHidden] = useState(hideOnReturn);
  const needsSetup = status && status.connection !== 'connected';
  useFocusEffect(
    useCallback(() => {
      if (!hideOnReturn) return;
      const conceal = () => setHidden(true);
      conceal();
      const subscription = AppState.addEventListener('change', state => {
        if (state !== 'active') conceal();
      });
      const blur = Platform.OS === 'android' ? AppState.addEventListener('blur', conceal) : null;
      return () => {
        subscription.remove();
        blur?.remove();
      };
    }, [hideOnReturn]),
  );
  useFocusEffect(
    useCallback(() => {
      let active = true;
      let busy = false;
      async function load() {
        if (busy || AppState.currentState === 'background') return;
        busy = true;
        try {
          const [summary, history] = await Promise.all([
            api.summary(token, period),
            api.history(token, { period }),
          ]);
          if (active) {
            setSnapshot({ summary, recent: history.items.slice(0, 3) });
            setError('');
          }
        } catch (e) {
          if (active) setError(messageOf(e));
        } finally {
          busy = false;
        }
      }
      retry.current = load;
      void load();
      const timer = setInterval(load, 30000);
      const subscription = AppState.addEventListener('change', (state) => {
        if (state === 'active') void load();
      });
      return () => {
        active = false;
        retry.current = null;
        clearInterval(timer);
        subscription.remove();
      };
    }, [api, token, period]),
  );
  const data = snapshot?.summary.period === period ? snapshot : undefined;
  const summary = data?.summary;
  function history(filter?: HistoryItem['status']) {
    router.replace({ pathname: '/historial', params: { period, ...(filter ? { status: filter } : {}) } });
  }
  async function report() {
    if (!summary || hidden) return;
    const message = closingReport(summary, money);
    try {
      if (Platform.OS === 'web') {
        if (!(await Clipboard.setStringAsync(message))) throw Error();
        setFeedback('Resumen copiado. Ya puedes pegarlo en un mensaje.');
      } else await Share.share({ message });
    } catch {
      setFeedback('No se pudo compartir el resumen. Inténtalo de nuevo.');
    }
  }
  return (
    <Page footer={<Nav active="inicio" />}>
      <Header gear />
      <View style={{ gap: 14 }}>
        <View style={{ gap: 2 }}>
          <Copy accessibilityRole="header" kind="title" numberOfLines={1} adjustsFontSizeToFit>
            {principal.name || 'Inicio'}
          </Copy>
          <Copy tone="muted" kind="caption">
            Cobros por fecha de creación · COP
          </Copy>
        </View>
        <View style={{ ...row, gap: 2, padding: 4, backgroundColor: c.subtle, borderRadius: 18 }}>
          {periods.map(([key, label]) => (
            <Pressable
              key={key}
              accessibilityRole="button"
                aria-selected={period === key}
              onPress={() => {
                if (key !== period) {
                  setFeedback('');
                  setError('');
                  change({ period: key });
                }
              }}
              style={{
                ...centered,
                flex: 1,
                minHeight: 42,
                borderRadius: 14,
                backgroundColor: key === period ? c.surface : 'transparent',
              }}
            >
              <Copy
                tone={key === period ? 'active' : 'muted'}
                style={{ fontFamily: font.heavy, fontSize: 14 }}
              >
                {label}
              </Copy>
            </Pressable>
          ))}
        </View>
        {!!error && (
          <>
            <Notice>{error}</Notice>
            <Action
              variant="soft"
              onPress={() => {
                setError('');
                void retry.current?.();
              }}
            >
              Actualizar resumen
            </Action>
          </>
        )}
        {!summary && !error && <ActivityIndicator color={c.active} style={{ minHeight: 200 }} />}
        {summary && (
          <>
            <Balance
              key={period}
              summary={summary}
              hidden={hidden}
              toggle={() => {
                setHidden(!hidden);
                setFeedback('');
              }}
              open={() => history('paid')}
            />
            {needsSetup && (
              <Pressable
                accessibilityRole="button"
                onPress={() => router.push('/conectar')}
                style={{ ...row, backgroundColor: c.goodBg, borderRadius: 18, padding: 16 }}
              >
                <Unplug color={c.good} size={21} />
                <View style={{ flex: 1 }}>
                  <Copy kind="button" tone="good">
                    {status.configured ? 'Revisar conexión' : 'Conectar Factus Pay'}
                  </Copy>
                  <Copy kind="caption" tone="good">
                    Completa la configuración para cobrar.
                  </Copy>
                </View>
                <ArrowRight size={20} color={c.good} />
              </Pressable>
            )}
            <View
              style={{
                borderRadius: 20,
                borderWidth: 1,
                borderColor: c.line,
                paddingHorizontal: 16,
                backgroundColor: c.surface,
              }}
            >
              <Pressable
                accessibilityRole="button"
                onPress={() => history('ready')}
                style={{ ...row, paddingVertical: 14 }}
              >
                <View
                  style={{ ...centered, backgroundColor: c.alertBg, width: 38, height: 38, borderRadius: 19 }}
                >
                  <Clock3 size={19} color={c.alert} />
                </View>
                <View style={{ flex: 1 }}>
                  <Copy kind="caption" tone="muted">
                    Por pagar · {summary.openCount}
                  </Copy>
                  <Copy kind="section" numberOfLines={1} adjustsFontSizeToFit>
                    {hidden ? '••••••' : money(summary.openAmount)}
                  </Copy>
                </View>
                <ChevronRight color={c.muted} size={19} />
              </Pressable>
              <View style={{ ...row, borderColor: c.line, borderTopWidth: 1 }}>
                {(
                  [
                    ['pending_verification', 'En revisión', summary.pendingCount],
                    ['expired', 'Vencidos', summary.expiredCount],
                  ] as const
                ).map(([value, label, count]) => (
                  <Pressable
                    key={value}
                    accessibilityRole="button"
                    onPress={() => history(value)}
                    style={{ ...between, gap: 4, flex: 1, minHeight: 49 }}
                  >
                    <Copy kind="caption" tone="muted" style={{ flexShrink: 1 }}>
                      {label}
                    </Copy>
                    <Copy kind="button">{count}</Copy>
                    <ChevronRight color={c.muted} size={15} />
                  </Pressable>
                ))}
              </View>
            </View>
          </>
        )}
      </View>
      {data && (
        <View style={{ gap: 6 }}>
          <View style={between}>
            <Copy kind="section">Últimos cobros</Copy>
            <Pressable
              accessibilityRole="button"
              onPress={() => history()}
              style={{ ...row, gap: 5, minHeight: 44 }}
            >
              <Copy tone="active" style={{ fontFamily: font.bold }}>
                Ver todos
              </Copy>
              <ArrowRight size={16} color={c.active} />
            </Pressable>
          </View>
          {!data.recent.length && <Copy tone="muted">No hay cobros creados en este período.</Copy>}
          {data.recent.map((item) => (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              onPress={() => router.push({ pathname: '/cobro/[id]', params: { id: item.id } })}
              style={({ pressed }) => ({
                ...between,
                borderBottomWidth: 1,
                borderColor: c.line,
                paddingVertical: 12,
                opacity: pressed ? 0.6 : 1,
              })}
            >
              <View style={{ flex: 1, gap: 3 }}>
                <Copy kind="button" numberOfLines={1}>
                  {item.note || 'Cobro #' + item.id.slice(0, 8)}
                </Copy>
                <Copy kind="caption" tone="muted">
                  {dateLabel(item.createdAt)}
                </Copy>
              </View>
              <View style={{ alignItems: 'flex-end', maxWidth: '50%', gap: 3 }}>
                <Copy kind="button" numberOfLines={1} adjustsFontSizeToFit>
                  {hidden ? '••••••' : money(item.amount)}
                </Copy>
                <Status status={stateOf(item)} />
              </View>
            </Pressable>
          ))}
        </View>
      )}
      {summary && !hidden && !error && (
        <View style={{ gap: 8 }}>
          <Action icon={Platform.OS === 'web' ? Duplicate : Share2} variant="soft" onPress={report}>
            {Platform.OS === 'web' ? 'Copiar resumen' : 'Compartir resumen'}
          </Action>
          <Notice info>{feedback}</Notice>
        </View>
      )}
    </Page>
  );
}
