import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { ChevronRight, RefreshCw, Search, X } from 'lucide-react-native';
import { periods } from '@/components/merchant-pilot/summary';
import { font, usePalette } from '@/theme/merchant';
import type { HistoryItem } from '@/components/merchant-pilot/api';
import { useMerchant } from '@/components/merchant-pilot/session';
import {
  Action,
  Copy,
  Field,
  Header,
  IconButton,
  Notice,
  between,
  centered,
  messageOf,
  row,
} from '@/components/merchant-pilot/kit';
import { Nav } from '@/components/merchant-pilot/nav';
import { Status } from '@/components/merchant-pilot/receipt';
import { dateLabel, money, stateOf } from '@/components/merchant-pilot/money';
import { ReceiptArt } from '@/components/merchant-pilot/art';
import { edition } from '@/shared/edition';
import { LibreHistory } from '@/components/merchant-pilot/edition-panels';

const filters = [
  ['', 'Todos'],
  ['paid', 'Pagados'],
  ['ready', 'Por pagar'],
  ['pending_verification', 'En revisión'],
  ['expired', 'Vencidos'],
] as const;

export default function HistoryRoute() {
  return edition === 'libre' ? <LibreHistory /> : <History />;
}
function History() {
  const { api, token } = useMerchant();
  const c = usePalette();
  const safe = useSafeAreaInsets();
  const [search, setSearch] = useState('');
  const [q, setQuery] = useState('');
  const params = useLocalSearchParams<{ period?: string; status?: string }>();
  const [period, setPeriod] = useState(() => periods.find(([value]) => value === params.period));
  const [status, setStatus] = useState<HistoryItem['status'] | ''>(
    () => filters.find(([value]) => value === params.status)?.[0] ?? '',
  );
  const [items, setItems] = useState<HistoryItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);
  const load = useCallback(
    async (after?: string) => {
      const id = ++seq.current;
      setLoading(true);
      setError('');
      try {
        const next = await api.history(token, {
          cursor: after,
          status: status || undefined,
          q,
          period: period?.[0],
        });
        if (id !== seq.current) return;
        setItems((current) => (after ? [...current, ...next.items] : next.items));
        setCursor(next.nextCursor);
      } catch (e) {
        if (id === seq.current) setError(messageOf(e));
      } finally {
        if (id === seq.current) setLoading(false);
      }
    },
    [api, token, status, q, period],
  );
  useFocusEffect(
    useCallback(() => {
      setItems([]);
      setCursor(null);
      void load();
      return () => {
        seq.current++;
      };
    }, [load]),
  );
  const filtered = !!(q || status || period);
  return (
    <View style={{ flex: 1, backgroundColor: c.bg, paddingTop: safe.top + 16 }}>
      <View
        style={{ width: '100%', maxWidth: 534, alignSelf: 'center', paddingHorizontal: 22, gap: 16, flex: 1 }}
      >
        <Header gear />
        <View style={between}>
          <Copy kind="title" accessibilityRole="header">
            Historial
          </Copy>
          <IconButton
            label="Actualizar historial"
            icon={RefreshCw}
            disabled={loading}
            onPress={() => load()}
          />
        </View>
        <Field
          label="Buscar cobros"
          placeholder="Nota o referencia"
          icon={Search}
          value={search}
          maxLength={140}
          onChangeText={setSearch}
          clearButtonMode="while-editing"
          returnKeyType="search"
          onSubmitEditing={() => setQuery(search.trim())}
        />
        <View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ gap: 8 }}
          >
            {period && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={'Quitar filtro de fecha, ' + period[1]}
                onPress={() => setPeriod(undefined)}
                style={{
                  ...row,
                  gap: 6,
                  backgroundColor: c.goodBg,
                  borderRadius: 24,
                  paddingHorizontal: 14,
                  minHeight: 44,
                }}
              >
                <Copy kind="caption" tone="good" style={{ fontFamily: font.bold }}>
                  {period[1]}
                </Copy>
                <X size={16} color={c.good} />
              </Pressable>
            )}
            {filters.map(([value, label]) => {
              const active = value === status;
              return (
                <Pressable
                  key={value}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => setStatus(value)}
                  style={{
                    ...centered,
                    backgroundColor: active ? c.action : c.subtle,
                    borderRadius: 24,
                    paddingHorizontal: 15,
                    minHeight: 44,
                  }}
                >
                  <Copy kind="caption" style={{ fontFamily: font.bold, color: active ? c.onAction : c.ink }}>
                    {label}
                  </Copy>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
        <Notice>{error}</Notice>
        <FlatList
          data={items}
          keyboardShouldPersistTaps="handled"
          keyExtractor={(item) => item.id}
          style={{ flex: 1 }}
          refreshing={loading && items.length > 0}
          onRefresh={() => load()}
          contentContainerStyle={{ flexGrow: 1, paddingBottom: 18 }}
          ListEmptyComponent={
            !loading && !error ? (
              <View style={{ ...centered, gap: 10, marginVertical: 22 }}>
                <ReceiptArt height={105} />
                <Copy kind="section">{filtered ? 'Sin coincidencias' : 'Aún no tienes cobros'}</Copy>
                <Copy tone="muted" style={{ textAlign: 'center' }}>
                  {filtered
                    ? 'Prueba otra nota o cambia el filtro.'
                    : 'Aquí verás el estado de cada QR que generes.'}
                </Copy>
                <Action
                  variant="plain"
                  onPress={() => {
                    if (filtered) {
                      setStatus('');
                      setPeriod(undefined);
                      setSearch('');
                      setQuery('');
                    } else router.replace('/cobrar');
                  }}
                >
                  {filtered ? 'Limpiar filtros' : 'Crear mi primer cobro'}
                </Action>
              </View>
            ) : undefined
          }
          ListFooterComponent={
            loading ? (
              <ActivityIndicator color={c.active} />
            ) : cursor ? (
              <Action variant="soft" onPress={() => load(cursor)}>
                Ver más cobros
              </Action>
            ) : undefined
          }
          renderItem={({ item }) => (
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push({ pathname: '/cobro/[id]', params: { id: item.id } })}
              style={({ pressed }) => ({
                gap: 8,
                paddingVertical: 17,
                borderBottomWidth: 1,
                borderColor: c.line,
                opacity: pressed ? 0.65 : 1,
              })}
            >
              <View style={between}>
                <Copy kind="section" numberOfLines={1} adjustsFontSizeToFit style={{ flex: 1 }}>
                  {money(item.amount)}
                </Copy>
                <Status status={stateOf(item)} />
              </View>
              <View style={row}>
                <View style={{ flex: 1, gap: 4 }}>
                  <Copy numberOfLines={1}>{item.note || 'Cobro #' + item.id.slice(0, 8)}</Copy>
                  <Copy kind="caption" tone="muted">
                    {dateLabel(item.createdAt)}
                  </Copy>
                </View>
                <ChevronRight color={c.muted} size={19} />
              </View>
            </Pressable>
          )}
        />
      </View>
      <Nav active="historial" />
    </View>
  );
}
