import { useLibreLanguage } from './language';
import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { Check, Copy as CopyIcon, Eye, EyeOff, RefreshCw, Search } from 'lucide-react-native';
import { font, usePalette } from '@/theme/merchant';
import { Action, Copy, Field, Header, IconButton, Notice, between, centered, row } from '@/components/merchant-pilot/kit';
import type { NoticeItem } from './bridge';
import {
  filterNotices,
  formatCop,
  formatDateTimeBogota,
  formatNoticeCopy,
  sourceLabel,
} from './logic';
import { useLibreData, useLibrePrefs } from './store';
import { Badge, Chip, LibreNav, ModalSheet } from './ui';

type FilterTab = 'all' | 'credit' | 'debit' | 'unverified';

const FILTER_TABS: readonly [FilterTab, 'Todos' | 'Abonos' | 'Salidas' | 'No verificados'][] = [
  ['all', 'Todos'],
  ['credit', 'Abonos'],
  ['debit', 'Salidas'],
  ['unverified', 'No verificados'],
];

export function LibreHistory() {
  const { t } = useLibreLanguage();
  const c = usePalette();
  const safe = useSafeAreaInsets();
  const { prefs, update: updatePrefs } = useLibrePrefs();
  const { items, loading, error, refresh } = useLibreData();
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<FilterTab>('all');
  const [appFilter, setAppFilter] = useState<string>('');
  const [selected, setSelected] = useState<NoticeItem | null>(null);
  const [copied, setCopied] = useState(false);

  useFocusEffect(
    useCallback(() => {
      void refresh(true);
    }, [refresh]),
  );

  const hidden = prefs?.hideAmounts ?? false;
  const showAll = prefs?.showAllNotices ?? false;

  const apps = useMemo(() => Array.from(new Set(items.map((it) => it.app).filter(Boolean))).sort(), [items]);

  const filtered = useMemo(() => {
    const base = showAll || tab === 'unverified' || tab === 'debit' ? items : items.filter((it) => it.verified);
    return filterNotices(base, {
      query: search,
      app: appFilter || undefined,
      direction: tab === 'credit' ? 'credit' : tab === 'debit' ? 'debit' : 'all',
      verified: tab === 'unverified' ? 'unverified' : 'all',
    });
  }, [items, search, tab, appFilter, showAll]);

  async function copyDetail(item: NoticeItem) {
    try {
      const ok = await Clipboard.setStringAsync(formatNoticeCopy(item));
      if (ok) {
        setCopied(true);
        setTimeout(() => setCopied(false), 2200);
      }
    } catch {
      setCopied(false);
    }
  }

  const hasFilters = Boolean(search.trim() || appFilter || tab !== 'all');

  return (
    <View style={{ flex: 1, backgroundColor: c.bg, paddingTop: safe.top + 16 }}>
      <View
        style={{ width: '100%', maxWidth: 534, alignSelf: 'center', paddingHorizontal: 22, gap: 14, flex: 1 }}
      >
        <Header gear />
        <View style={between}>
          <View style={{ flex: 1, gap: 2 }}>
            <Copy kind="title" accessibilityRole="header">{t("Historial")}</Copy>
            <Copy kind="caption" tone="muted">
              Avisos detectados · no verificados por el banco
            </Copy>
          </View>
          <View style={{ ...row, gap: 8 }}>
            <IconButton
              label={t(hidden ? 'Mostrar montos' : 'Ocultar montos')}
              icon={hidden ? EyeOff : Eye}
              onPress={() => updatePrefs({ hideAmounts: !hidden })}
            />
            <IconButton
              label={t("Actualizar historial")}
              icon={RefreshCw}
              disabled={loading}
              onPress={() => void refresh()}
            />
          </View>
        </View>

        <Field
          label={t("Buscar avisos")}
          placeholder={t("App, monto, cuenta o fecha")}
          icon={Search}
          value={search}
          maxLength={120}
          onChangeText={setSearch}
          returnKeyType="search"
        />

        <View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ gap: 8 }}
          >
            {FILTER_TABS.map(([key, label]) => (
              <Chip key={key} label={t(label)} selected={tab === key} onPress={() => setTab(key)} />
            ))}
            {apps.map((appName) => (
              <Chip
                key={appName}
                label={appName}
                selected={appFilter === appName}
                onPress={() => setAppFilter(appFilter === appName ? '' : appName)}
              />
            ))}
          </ScrollView>
        </View>

        <Notice>{error}</Notice>

        <FlatList
          data={filtered}
          keyboardShouldPersistTaps="handled"
          keyExtractor={(item) => item.id}
          style={{ flex: 1 }}
          refreshing={loading && items.length > 0}
          onRefresh={() => void refresh()}
          contentContainerStyle={{ flexGrow: 1, paddingBottom: 18 }}
          ListEmptyComponent={
            !loading && !error ? (
              <View style={{ ...centered, gap: 10, paddingVertical: 40 }}>
                <Copy kind="section">{hasFilters ? 'Sin coincidencias' : 'Aún no hay avisos'}</Copy>
                <Copy tone="muted" style={{ textAlign: 'center' }}>
                  {hasFilters
                    ? 'Prueba otro término o limpia los filtros.'
                    : 'Cuando lleguen notificaciones o importes un respaldo JSON aparecerán aquí.'}
                </Copy>
                {hasFilters && (
                  <Action
                    variant="plain"
                    onPress={() => {
                      setSearch('');
                      setAppFilter('');
                      setTab('all');
                    }}
                  >{t("Limpiar filtros")}</Action>
                )}
              </View>
            ) : loading ? (
              <ActivityIndicator color={c.active} style={{ marginTop: 32 }} />
            ) : undefined
          }
          renderItem={({ item }) => (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setCopied(false);
                setSelected(item);
              }}
              style={({ pressed }) => ({
                gap: 8,
                paddingVertical: 15,
                borderBottomWidth: 1,
                borderColor: c.line,
                opacity: pressed ? 0.65 : 1,
              })}
            >
              <View style={between}>
                <Copy
                  kind="section"
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  style={{
                    flex: 1,
                    color: item.direction === 'debit' ? c.muted : c.ink,
                    fontVariant: ['tabular-nums'],
                  }}
                >
                  {hidden
                    ? '••••••'
                    : `${item.direction === 'debit' ? '−' : ''}${formatCop(item.amount)}`}
                </Copy>
                {item.direction === 'debit' ? (
                  <Badge tone="muted" label={t("Salida")} />
                ) : item.verified ? (
                  <Badge tone="good" label={t("Aviso sumado")} />
                ) : (
                  <Badge tone="alert" label={t("No verificado")} />
                )}
              </View>
              <View style={between}>
                <Copy numberOfLines={1} style={{ flex: 1 }}>
                  {item.app}
                  {item.account ? ` · ${item.account}` : ''}
                </Copy>
                <Copy kind="caption" tone="muted">
                  {sourceLabel(item.source)}
                </Copy>
              </View>
              <Copy kind="caption" tone="muted">
                {formatDateTimeBogota(item.at)}
              </Copy>
            </Pressable>
          )}
        />
      </View>

      <LibreNav active="historial" />

      <ModalSheet
        visible={selected !== null}
        title={t("Detalle del aviso")}
        onClose={() => setSelected(null)}
      >
        {selected && (
          <View style={{ gap: 14 }}>
            <View
              style={{
                backgroundColor: c.subtle,
                borderRadius: 18,
                padding: 16,
                gap: 6,
                borderCurve: 'continuous',
              }}
            >
              <Copy kind="caption" tone="muted">
                {selected.direction === 'debit' ? 'Salida detectada' : 'Abono detectado'}
              </Copy>
              <Copy kind="amount" style={{ fontSize: 34, lineHeight: 42, fontVariant: ['tabular-nums'] }}>
                {hidden ? '••••••' : formatCop(selected.amount)}
              </Copy>
              <Badge
                tone={selected.direction === 'debit' ? 'muted' : selected.verified ? 'good' : 'alert'}
                label={
                  selected.direction === 'debit'
                    ? 'Salida · no suma a recibidos'
                    : selected.verified
                      ? 'Origen verificado · no confirmado por el banco'
                      : 'Aviso detectado no verificado (no sumado)'
                }
              />
            </View>

            <DetailRow label="Aplicación" value={selected.app} />
            <DetailRow label={t("Cuenta")} value={selected.account || 'Sin identificar'} />
            <DetailRow label={t("Origen")} value={sourceLabel(selected.source)} />
            <DetailRow label={t("Fecha")} value={formatDateTimeBogota(selected.at)} />
            <DetailRow label={t("ID local")} value={selected.id} mono />

            <Notice info>
              Este registro es una observación detectada en el teléfono. Nunca reemplaza el comprobante ni el saldo oficial del banco.
            </Notice>

            <Action
              icon={copied ? Check : CopyIcon}
              onPress={() => void copyDetail(selected)}
              disabled={hidden}
            >
              {hidden ? 'Muestra montos para copiar' : copied ? 'Detalle copiado' : 'Copiar detalle'}
            </Action>
          </View>
        )}
      </ModalSheet>
    </View>
  );
}

function DetailRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  const c = usePalette();
  return (
    <View style={{ ...between, paddingVertical: 6, borderBottomWidth: 1, borderColor: c.line }}>
      <Copy kind="caption" tone="muted">
        {label}
      </Copy>
      <Copy
        selectable
        numberOfLines={2}
        style={{
          flexShrink: 1,
          textAlign: 'right',
          fontFamily: mono ? undefined : font.bold,
          fontSize: mono ? 13 : 15,
        }}
      >
        {value}
      </Copy>
    </View>
  );
}
