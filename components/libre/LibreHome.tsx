import { useLibreLanguage } from './language';
import { useMemo, useState , useCallback } from 'react';
import { ActivityIndicator, AppState, Platform, Pressable, Share, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import Svg, { Path } from 'react-native-svg';
import {
  ArrowRight,
  BellOff,
  BellRing,
  ChevronDown,
  ChevronUp,
  Copy as CopyIcon,
  Eye,
  EyeOff,
  Info,
  Share2,
  Volume2,
  VolumeX,
} from 'lucide-react-native';
import { balanceColors, brand, font, usePalette } from '@/theme/merchant';
import { useDeviceSettings } from '@/theme/device';
import { useMerchant } from '@/components/merchant-pilot/session';
import { Action, Copy, Header, Notice, Page, between, centered, messageOf, row } from '@/components/merchant-pilot/kit';
import { libre } from './bridge';
import {
  computeTotals,
  dailyBucketsForWeek,
  formatClosingSummary,
  formatCop,
  formatDateTimeBogota,
  formatPeriodLabel,
  formatScheduleLabel,
  sourceLabel,
} from './logic';
import { useLibreData, useLibrePrefs } from './store';
import { Badge, LibreNav, OnboardingModal } from './ui';

type LibrePeriod = 'day' | 'week' | 'month';

const PERIODS: readonly [LibrePeriod, 'Hoy' | 'Semana' | 'Mes'][] = [
  ['day', 'Hoy'],
  ['week', 'Semana'],
  ['month', 'Mes'],
];

export function LibreHome() {
  const { t } = useLibreLanguage();
  const { principal } = useMerchant();
  const c = usePalette();
  const {
    preferences: { hideOnReturn },
  } = useDeviceSettings();
  const { prefs, update: updatePrefs } = useLibrePrefs();
  const { status, items, loading, error, setError, refresh, nowMs } = useLibreData();
  const [period, setPeriod] = useState<LibrePeriod>('day');
  const [sessionHidden, setSessionHidden] = useState<boolean | null>(null);
  const [selectedBar, setSelectedBar] = useState<number | null>(null);
  const [showCalc, setShowCalc] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [activating, setActivating] = useState(false);

  useFocusEffect(
    useCallback(() => {
      void refresh(true);
      if (!hideOnReturn) return;
      setSessionHidden(true);
      const sub = AppState.addEventListener('change', (state) => {
        if (state !== 'active') setSessionHidden(true);
      });
      return () => sub.remove();
    }, [hideOnReturn, refresh]),
  );

  const hidden = sessionHidden ?? prefs?.hideAmounts ?? false;
  const schedule = useMemo(() => prefs?.schedule ?? { startHour: 0, endHour: 0 }, [prefs?.schedule]);
  const totals = useMemo(() => computeTotals(items, schedule, nowMs), [items, schedule, nowMs]);
  const buckets = useMemo(() => dailyBucketsForWeek(items, totals.week.startMs), [items, totals.week.startMs]);
  const activeTotal = totals[period];
  const recentCredits = useMemo(
    () =>
      items
        .filter((it) => it.direction === 'credit' && it.verified && it.at >= activeTotal.startMs && it.at < activeTotal.endMs)
        .slice(0, 4),
    [items, activeTotal.startMs, activeTotal.endMs],
  );

  function toggleHidden() {
    const next = !hidden;
    setSessionHidden(next);
    updatePrefs({ hideAmounts: next });
    setFeedback('');
  }

  async function handleActivateListener() {
    setActivating(true);
    setError('');
    try {
      updatePrefs({ listenerActivated: true });
      await libre.activate(principal.id);
      await libre.openSettings();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setActivating(false);
    }
  }

  async function shareSummary() {
    if (hidden) return;
    const text = formatClosingSummary(totals, period);
    try {
      if (Platform.OS === 'web') {
        const ok = await Clipboard.setStringAsync(text);
        if (!ok) throw Error('No se pudo copiar');
        setFeedback('Resumen copiado al portapapeles.');
      } else {
        await Share.share({ message: text });
      }
    } catch {
      setFeedback('No se pudo compartir el resumen.');
    }
  }

  const peak = Math.max(1, ...buckets.map((b) => b.amount));
  const activeBucket = selectedBar === null ? undefined : buckets[selectedBar];
  const listenerReady = Boolean(prefs?.listenerActivated && status?.enabled);
  const missingApps = listenerReady && (status?.packages.length ?? 0) === 0;
  const EyeIcon = hidden ? EyeOff : Eye;

  return (
    <Page footer={<LibreNav active="inicio" />}>
      <Header gear />
      {prefs && (
        <OnboardingModal
          visible={!prefs.onboardingDone}
          onActivateListener={() => {
            updatePrefs({ listenerActivated: true, onboardingDone: true });
            void libre
              .activate(principal.id)
              .then(() => libre.openSettings())
              .catch((e) => setError(messageOf(e)));
          }}
          onFinish={() => updatePrefs({ onboardingDone: true })}
        />
      )}

      <View style={{ gap: 14 }}>
        <View style={{ gap: 2 }}>
          <Copy accessibilityRole="header" kind="title" numberOfLines={1} adjustsFontSizeToFit>
            {principal.name || 'Rencash Libre'}
          </Copy>
          <Copy tone="muted" kind="caption">
            Avisos detectados localmente · COP
          </Copy>
        </View>

        <View style={{ ...row, gap: 2, padding: 4, backgroundColor: c.subtle, borderRadius: 18 }}>
          {PERIODS.map(([key, label]) => {
            const active = period === key;
            return (
              <Pressable
                key={key}
                accessibilityRole="button"
                aria-selected={active}
                onPress={() => {
                  setPeriod(key);
                  setSelectedBar(null);
                  setFeedback('');
                }}
                style={{
                  ...centered,
                  flex: 1,
                  minHeight: 42,
                  borderRadius: 14,
                  backgroundColor: active ? c.surface : 'transparent',
                }}
              >
                <Copy tone={active ? 'active' : 'muted'} style={{ fontFamily: font.heavy, fontSize: 14 }}>
                  {t(label)}
                </Copy>
              </Pressable>
            );
          })}
        </View>

        {!!error && (
          <View style={{ gap: 8 }}>
            <Notice>{error}</Notice>
            <Action variant="soft" onPress={() => void refresh()}>{t("Reintentar")}</Action>
          </View>
        )}

        {/* Hero balance card matching Rencash design language */}
        <View
          style={{
            backgroundColor: brand.deep,
            borderRadius: 26,
            paddingHorizontal: 20,
            paddingBottom: 19,
            paddingTop: 14,
            overflow: 'hidden',
            gap: 6,
            borderCurve: 'continuous',
          }}
        >
          <View pointerEvents="none" style={{ position: 'absolute', top: 0, right: 0 }}>
            <Svg width={152} height={124} viewBox="0 0 152 124">
              {Array.from({ length: 14 }, (_, i) => (
                <Path
                  key={i}
                  d={`M ${8 + i * 6} -10 C 60 67, 115 ${17 + i * 4}, 164 ${112 - i * 7}`}
                  fill="none"
                  stroke={brand.white}
                  strokeOpacity={0.18}
                  strokeWidth="1"
                />
              ))}
            </Svg>
          </View>

          <View style={between}>
            <Copy style={{ color: balanceColors.label, fontFamily: font.bold }}>
              {period === 'day' ? 'Recibido hoy' : period === 'week' ? 'Recibido esta semana' : 'Recibido este mes'}
            </Copy>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={hidden ? 'Mostrar montos' : 'Ocultar montos'}
              onPress={toggleHidden}
              style={{ ...centered, width: 44, height: 44, borderRadius: 22, backgroundColor: balanceColors.overlay }}
            >
              <EyeIcon size={21} color={brand.white} />
            </Pressable>
          </View>

          {loading && !items.length ? (
            <ActivityIndicator color={brand.white} style={{ alignSelf: 'flex-start', minHeight: 50 }} />
          ) : (
            <Copy
              kind="amount"
              numberOfLines={1}
              adjustsFontSizeToFit
              style={{
                color: brand.white,
                fontSize: 40,
                lineHeight: 50,
                fontVariant: ['tabular-nums'],
              }}
            >
              {hidden ? '••••••' : formatCop(activeTotal.amount)}
            </Copy>
          )}

          <Copy kind="caption" style={{ color: balanceColors.label, fontFamily: font.bold }}>
            {hidden
              ? 'Montos y conteos ocultos'
              : activeTotal.count === 1
                ? '1 aviso sumado · no confirmado por banco'
                : `${activeTotal.count} avisos sumados · no confirmados por banco`}
          </Copy>

          {!hidden && activeTotal.unverifiedCount > 0 && (
            <Copy kind="caption" style={{ color: brand.highlight, fontSize: 12 }}>
              {activeTotal.unverifiedCount === 1
                ? '1 aviso detectado sin verificar (no sumado)'
                : `${activeTotal.unverifiedCount} avisos detectados sin verificar (no sumados)`}
            </Copy>
          )}

          {!hidden && period === 'week' && (
            <View style={{ marginTop: 10 }}>
              <View style={{ flexDirection: 'row' }}>
                {buckets.map((bucket, i) => {
                  const h = bucket.amount > 0 ? Math.max(6, Math.round((bucket.amount * 52) / peak)) : 3;
                  const selected = selectedBar === i;
                  return (
                    <Pressable
                      key={bucket.key}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      accessibilityLabel={`${bucket.label}, ${formatCop(bucket.amount)}`}
                      onPress={() => setSelectedBar(selected ? null : i)}
                      style={{ flex: 1, alignItems: 'center', justifyContent: 'flex-end', height: 82, gap: 6 }}
                    >
                      <View
                        style={{
                          height: 52,
                          justifyContent: 'flex-end',
                          backgroundColor: balanceColors.overlay,
                          width: '56%',
                          borderRadius: 7,
                        }}
                      >
                        <View
                          style={{
                            height: h,
                            borderRadius: 7,
                            backgroundColor: selected ? brand.white : bucket.amount > 0 ? brand.highlight : balanceColors.empty,
                            opacity: activeBucket && !selected ? 0.55 : 1,
                          }}
                        />
                      </View>
                      <Copy kind="caption" style={{ color: balanceColors.label, fontSize: 12 }}>
                        {bucket.shortLabel.slice(0, 3)}
                      </Copy>
                    </Pressable>
                  );
                })}
              </View>
              {activeBucket && (
                <View style={{ ...between, marginTop: 8 }}>
                  <Copy kind="caption" style={{ color: balanceColors.label }}>
                    {activeBucket.label}
                  </Copy>
                  <Copy kind="caption" style={{ color: brand.white, fontFamily: font.bold, fontVariant: ['tabular-nums'] }}>
                    {`${formatCop(activeBucket.amount)} · ${activeBucket.count} ${activeBucket.count === 1 ? 'aviso' : 'avisos'}`}
                  </Copy>
                </View>
              )}
            </View>
          )}
        </View>

        {/* Listener & Voice status */}
        {!listenerReady ? (
          <View
            style={{
              backgroundColor: c.alertBg,
              borderRadius: 20,
              padding: 16,
              gap: 10,
              borderCurve: 'continuous',
            }}
          >
            <View style={row}>
              <BellOff size={20} color={c.alert} />
              <Copy kind="button" style={{ color: c.alert, flex: 1 }}>
                {prefs?.listenerActivated ? 'Falta conceder acceso en Android' : 'Escucha de avisos desactivada'}
              </Copy>
            </View>
            <Copy kind="caption" style={{ color: c.alert }}>
              Solo se abre la configuración de notificaciones de Android cuando tú lo activas. Los avisos se leen localmente y nunca se suben.
            </Copy>
            <Action busy={activating} icon={BellRing} onPress={handleActivateListener}>{t("Activar y abrir permisos")}</Action>
          </View>
        ) : missingApps ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push('/settings')}
            style={{
              ...row,
              backgroundColor: c.alertBg,
              borderRadius: 18,
              padding: 16,
              borderCurve: 'continuous',
            }}
          >
            <BellRing size={20} color={c.alert} />
            <View style={{ flex: 1 }}>
              <Copy kind="button" style={{ color: c.alert }}>{t("Elige las apps a escuchar")}</Copy>
              <Copy kind="caption" style={{ color: c.alert }}>
                Aún no marcaste ninguna app bancaria o billetera.
              </Copy>
            </View>
            <ArrowRight size={20} color={c.alert} />
          </Pressable>
        ) : (
          <View
            style={{
              ...between,
              backgroundColor: c.surface,
              borderColor: c.line,
              borderWidth: 1,
              borderRadius: 18,
              paddingHorizontal: 16,
              paddingVertical: 12,
              borderCurve: 'continuous',
            }}
          >
            <View style={row}>
              {status?.voice ? <Volume2 size={18} color={c.good} /> : <VolumeX size={18} color={c.muted} />}
              <Copy kind="caption" style={{ fontFamily: font.bold }}>
                {status?.voice ? 'Voz activa' : 'Voz en silencio'}
              </Copy>
            </View>
            <Badge
              tone="good"
              label={`${status?.packages.length ?? 0} ${(status?.packages.length ?? 0) === 1 ? 'app' : 'apps'}`}
            />
          </View>
        )}

        {/* Expandable calculation details */}
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: showCalc }}
          onPress={() => setShowCalc(!showCalc)}
          style={{
            backgroundColor: c.surface,
            borderRadius: 18,
            borderWidth: 1,
            borderColor: c.line,
            padding: 14,
            gap: 8,
            borderCurve: 'continuous',
          }}
        >
          <View style={between}>
            <View style={{ ...row, gap: 8, flex: 1 }}>
              <Info size={17} color={c.muted} />
              <Copy kind="caption" style={{ fontFamily: font.bold }}>
                Cómo se calcula el total
              </Copy>
            </View>
            {showCalc ? <ChevronUp size={18} color={c.muted} /> : <ChevronDown size={18} color={c.muted} />}
          </View>
          {showCalc && (
            <View style={{ gap: 6, paddingTop: 4 }}>
              <Copy kind="caption" tone="muted">
                Período: {formatPeriodLabel({ startMs: activeTotal.startMs, endMs: activeTotal.endMs })} (Colombia).
              </Copy>
              <Copy kind="caption" tone="muted">
                Horario diario: {formatScheduleLabel(schedule)}. La semana va de lunes a lunes desde la hora de inicio e incluye avisos fuera del horario diario.
              </Copy>
              <Copy kind="caption" tone="muted">
                Solo se suman abonos con origen verificado y deduplicados entre notificación, correo y Bluetooth. Un aviso nunca reemplaza el comprobante del banco.
              </Copy>
            </View>
          )}
        </Pressable>
      </View>

      {/* Recent credits */}
      <View style={{ gap: 6 }}>
        <View style={between}>
          <Copy kind="section">Últimos avisos sumados</Copy>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.replace('/historial')}
            style={{ ...row, gap: 5, minHeight: 44 }}
          >
            <Copy tone="active" style={{ fontFamily: font.bold }}>{t("Ver todos")}</Copy>
            <ArrowRight size={16} color={c.active} />
          </Pressable>
        </View>
        {!recentCredits.length ? (
          <Copy tone="muted">Aún no hay abonos verificados en este período.</Copy>
        ) : (
          recentCredits.map((item) => (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              onPress={() => router.replace('/historial')}
              style={({ pressed }) => ({
                ...between,
                borderBottomWidth: 1,
                borderColor: c.line,
                paddingVertical: 12,
                opacity: pressed ? 0.65 : 1,
              })}
            >
              <View style={{ flex: 1, gap: 3 }}>
                <Copy kind="button" numberOfLines={1}>
                  {item.app}
                </Copy>
                <Copy kind="caption" tone="muted">
                  {sourceLabel(item.source)} · {formatDateTimeBogota(item.at)}
                </Copy>
              </View>
              <View style={{ alignItems: 'flex-end', gap: 4 }}>
                <Copy kind="button" style={{ fontVariant: ['tabular-nums'] }}>
                  {hidden ? '••••••' : formatCop(item.amount)}
                </Copy>
                <Badge tone="muted" label={t("No verificado por banco")} />
              </View>
            </Pressable>
          ))
        )}
      </View>

      {!hidden && (
        <View style={{ gap: 8 }}>
          <Action icon={Platform.OS === 'web' ? CopyIcon : Share2} variant="soft" onPress={shareSummary}>
            {Platform.OS === 'web' ? 'Copiar resumen' : 'Compartir resumen'}
          </Action>
          <Notice info>{feedback}</Notice>
        </View>
      )}
    </Page>
  );
}
