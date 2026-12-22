import { useLibreLanguage } from './language';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import Svg, { Path } from 'react-native-svg';
import { AlertTriangle, ChevronRight, Landmark, ShieldCheck } from 'lucide-react-native';
import { balanceColors, brand, font, usePalette } from '@/theme/merchant';
import { Copy, Header, Notice, Page, between, row } from '@/components/merchant-pilot/kit';
import {
  formatCop,
  formatMovementStamp,
  limitPesos,
  setAccountProduct,
  setSingleExemptAccount,
  showsMarkedQuestion,
  sourceLabel,
  summarizeRadar,
  type AccountProduct,
  type AccountSummary,
} from './logic';
import { useLibreData, useLibrePrefs } from './store';
import { Badge, Chip, LibreNav, ModalSheet, ToggleRow } from './ui';

const PRODUCT_OPTIONS: readonly [AccountProduct, string][] = [
  ['bajo_monto', 'Bajo monto (65 UVT)'],
  ['ahorro', 'Ahorros'],
  ['corriente', 'Corriente'],
  ['desconocido', 'Sin configurar'],
];

const PRODUCT_LABEL: Record<AccountProduct, string> = {
  bajo_monto: 'Bajo monto',
  ahorro: 'Ahorros',
  corriente: 'Corriente',
  desconocido: 'Sin configurar',
};

export function LibreAccounts() {
  const { t } = useLibreLanguage();
  const c = usePalette();
  const { prefs, update: updatePrefs } = useLibrePrefs();
  const { items, error, refresh, nowMs } = useLibreData();
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      void refresh(true);
    }, [refresh]),
  );

  const hidden = prefs?.hideAmounts ?? false;
  const accountPrefs = useMemo(() => prefs?.accounts ?? {}, [prefs?.accounts]);

  const radar = useMemo(
    () => summarizeRadar(items, accountPrefs, nowMs),
    [items, accountPrefs, nowMs],
  );

  const selected: AccountSummary | null =
    radar.accounts.find((a) => a.entityKey === selectedKey) ?? null;

  function changeProduct(entityKey: string, product: AccountProduct) {
    updatePrefs((prev) => ({
      ...prev,
      accounts: setAccountProduct(prev.accounts, entityKey, product),
    }));
  }

  function toggleExempt(entityKey: string, nextMarked: boolean) {
    updatePrefs((prev) => ({
      ...prev,
      accounts: setSingleExemptAccount(prev.accounts, entityKey, nextMarked),
    }));
  }

  return (
    <Page footer={<LibreNav active="cuentas" />}>
      <Header gear />
      <View style={{ gap: 14 }}>
        <View style={{ gap: 2 }}>
          <Copy kind="title" accessibilityRole="header">
            Cuentas y 4×1000
          </Copy>
          <Copy kind="caption" tone="muted">{t("Radar estimado del mes en curso (Colombia)")}</Copy>
        </View>

        <Notice>{error}</Notice>

        {/* Summary hero */}
        <View
          style={{
            backgroundColor: brand.deep,
            borderRadius: 26,
            paddingHorizontal: 20,
            paddingVertical: 18,
            overflow: 'hidden',
            gap: 12,
            borderCurve: 'continuous',
          }}
        >
          <View pointerEvents="none" style={{ position: 'absolute', top: 0, right: 0 }}>
            <Svg width={152} height={124} viewBox="0 0 152 124">
              {Array.from({ length: 12 }, (_, i) => (
                <Path
                  key={i}
                  d={`M ${12 + i * 7} -10 C 62 65, 118 ${18 + i * 4}, 168 ${108 - i * 7}`}
                  fill="none"
                  stroke={brand.white}
                  strokeOpacity={0.16}
                  strokeWidth="1"
                />
              ))}
            </Svg>
          </View>

          <View style={{ gap: 2 }}>
            <Copy kind="caption" style={{ color: balanceColors.label, fontFamily: font.bold }}>
              4×1000 estimado del mes
            </Copy>
            <Copy
              kind="amount"
              numberOfLines={1}
              adjustsFontSizeToFit
              style={{ color: brand.white, fontSize: 36, lineHeight: 44, fontVariant: ['tabular-nums'] }}
            >
              {hidden ? '••••••' : formatCop(radar.totalGmf)}
            </Copy>
          </View>

          <View style={{ ...row, borderTopWidth: 1, borderColor: balanceColors.divider, paddingTop: 12 }}>
            <View style={{ flex: 1, gap: 2 }}>
              <Copy kind="caption" style={{ color: balanceColors.label }}>{t("Recibido")}</Copy>
              <Copy kind="button" style={{ color: brand.white, fontVariant: ['tabular-nums'] }}>
                {hidden ? '••••' : formatCop(radar.totalReceived)}
              </Copy>
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Copy kind="caption" style={{ color: balanceColors.label }}>{t("Salidas")}</Copy>
              <Copy kind="button" style={{ color: brand.white, fontVariant: ['tabular-nums'] }}>
                {hidden ? '••••' : formatCop(radar.totalSpent)}
              </Copy>
            </View>
          </View>

          {radar.rule ? (
            <Copy kind="caption" style={{ color: balanceColors.label, fontSize: 12 }}>
              {`UVT ${radar.rule.year}: ${formatCop(radar.rule.uvtPesos)} · Exenta ${radar.rule.generalLimitUvt} UVT (${formatCop(limitPesos(radar.rule.generalLimitUvt, radar.rule))}) · Bajo monto ${radar.rule.lowAmountLimitUvt} UVT (${formatCop(limitPesos(radar.rule.lowAmountLimitUvt, radar.rule))})`}
            </Copy>
          ) : (
            <Copy kind="caption" style={{ color: brand.highlight, fontSize: 12 }}>
              No hay regla UVT cargada para este año. Mostramos movimientos sin estimar 4×1000.
            </Copy>
          )}
        </View>

        {!hidden && radar.limitingAccount && radar.limitingAccount.remaining !== null && (
          <View
            style={{
              ...row,
              backgroundColor: c.alertBg,
              borderRadius: 18,
              padding: 14,
              borderCurve: 'continuous',
            }}
          >
            <AlertTriangle size={19} color={c.alert} />
            <Copy kind="caption" style={{ color: c.alert, flex: 1 }}>
              {`${radar.limitingAccount.displayName} es la cuenta más cerca del tope: quedan ${formatCop(radar.limitingAccount.remaining)} antes de pagar 4×1000.`}
            </Copy>
          </View>
        )}

        <Notice info>
          Estimación local basada en los avisos detectados en este teléfono. No es asesoría tributaria ni estado oficial de tu banco.
        </Notice>

        {!radar.accounts.length ? (
          <View
            style={{
              backgroundColor: c.surface,
              borderRadius: 22,
              borderWidth: 1,
              borderColor: c.line,
              padding: 20,
              gap: 8,
              borderCurve: 'continuous',
            }}
          >
            <Landmark size={26} color={c.muted} />
            <Copy kind="section">Sin cuentas detectadas aún</Copy>
            <Copy tone="muted">
              Cuando lleguen avisos de bancos o billeteras (abonos o salidas), aparecerán aquí con su estimado mensual de 4×1000.
            </Copy>
          </View>
        ) : (
          <View style={{ gap: 12 }}>
            {radar.accounts.map((acc) => {
              const ratio =
                acc.limit && acc.limit > 0 ? Math.min(1, acc.spent / acc.limit) : null;
              return (
                <Pressable
                  key={acc.entityKey}
                  accessibilityRole="button"
                  onPress={() => setSelectedKey(acc.entityKey)}
                  style={({ pressed }) => ({
                    backgroundColor: c.surface,
                    borderRadius: 22,
                    borderWidth: 1,
                    borderColor: c.line,
                    padding: 16,
                    gap: 10,
                    opacity: pressed ? 0.72 : 1,
                    borderCurve: 'continuous',
                  })}
                >
                  <View style={between}>
                    <View style={{ ...row, gap: 8, flex: 1 }}>
                      <Copy kind="section" numberOfLines={1} style={{ flexShrink: 1 }}>
                        {acc.displayName}
                      </Copy>
                      {acc.marked && <Badge tone="good" label={t("Exenta")} />}
                    </View>
                    <ChevronRight size={18} color={c.muted} />
                  </View>

                  <View style={{ ...row, gap: 8, flexWrap: 'wrap' }}>
                    <Badge
                      tone={acc.configured ? 'muted' : 'alert'}
                      label={PRODUCT_LABEL[acc.product]}
                    />
                    {acc.status === 'exhausted' && <Badge tone="danger" label={t("Cupo agotado")} />}
                    {acc.status === 'no_exemption' && <Badge tone="alert" label={t("Desde el primer peso")} />}
                  </View>

                  <View style={{ ...row, gap: 12 }}>
                    <View style={{ flex: 1 }}>
                      <Copy kind="caption" tone="muted">{t("Recibido")}</Copy>
                      <Copy kind="button" style={{ fontVariant: ['tabular-nums'] }}>
                        {hidden ? '••••' : formatCop(acc.received)}
                      </Copy>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Copy kind="caption" tone="muted">{t("Salidas")}</Copy>
                      <Copy kind="button" style={{ fontVariant: ['tabular-nums'] }}>
                        {hidden ? '••••' : formatCop(acc.spent)}
                      </Copy>
                    </View>
                    <View style={{ flex: 1, alignItems: 'flex-end' }}>
                      <Copy kind="caption" tone="muted">
                        4×1000
                      </Copy>
                      <Copy kind="button" style={{ fontVariant: ['tabular-nums'] }}>
                        {hidden ? '••••' : acc.configured ? formatCop(acc.gmf) : '—'}
                      </Copy>
                    </View>
                  </View>

                  {!hidden && ratio !== null && acc.remaining !== null && acc.limit !== null && (
                    <View style={{ gap: 6 }}>
                      <View style={{ height: 6, borderRadius: 3, backgroundColor: c.subtle, overflow: 'hidden' }}>
                        <View
                          style={{
                            height: 6,
                            width: `${Math.round(ratio * 100)}%`,
                            backgroundColor: ratio >= 1 ? c.danger : ratio >= 0.8 ? c.alert : c.active,
                            borderRadius: 3,
                          }}
                        />
                      </View>
                      <Copy kind="caption" tone="muted">
                        {acc.remaining > 0
                          ? `Quedan ${formatCop(acc.remaining)} de ${formatCop(acc.limit)} sin 4×1000`
                          : `Tope de ${formatCop(acc.limit)} alcanzado`}
                      </Copy>
                    </View>
                  )}
                </Pressable>
              );
            })}
          </View>
        )}
      </View>

      <ModalSheet
        visible={selected !== null}
        title={selected?.displayName ?? 'Cuenta'}
        onClose={() => setSelectedKey(null)}
      >
        {selected && (
          <View style={{ gap: 16 }}>
            <View style={{ gap: 8 }}>
              <Copy style={{ fontFamily: font.bold }}>{t("Tipo de cuenta")}</Copy>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {PRODUCT_OPTIONS.map(([prod, label]) => (
                  <Chip
                    key={prod}
                    label={label}
                    selected={selected.product === prod}
                    onPress={() => changeProduct(selected.entityKey, prod)}
                  />
                ))}
              </View>
            </View>

            {showsMarkedQuestion(selected.entityKey) && selected.product === 'ahorro' && (
              <View
                style={{
                  backgroundColor: c.subtle,
                  borderRadius: 16,
                  paddingHorizontal: 14,
                  paddingVertical: 6,
                  borderCurve: 'continuous',
                }}
              >
                <ToggleRow
                  icon={ShieldCheck}
                  label="Marcar como única exenta (350 UVT)"
                  hint={
                    radar.exemptKey && radar.exemptKey !== selected.entityKey
                      ? 'Al activarla se desmarcará la otra cuenta exenta.'
                      : 'Solo una cuenta de ahorros puede ser exenta en Colombia.'
                  }
                  value={selected.marked}
                  onToggle={() => toggleExempt(selected.entityKey, !selected.marked)}
                />
              </View>
            )}

            <View style={{ gap: 8 }}>
              <Copy style={{ fontFamily: font.bold }}>
                {`Salidas del mes (${hidden ? '•' : selected.debits.length})`}
              </Copy>
              {!selected.debits.length ? (
                <Copy kind="caption" tone="muted">
                  Sin débitos detectados para esta cuenta este mes.
                </Copy>
              ) : (
                selected.debits.map((debit) => (
                  <View
                    key={debit.id}
                    style={{
                      ...between,
                      paddingVertical: 10,
                      borderBottomWidth: 1,
                      borderColor: c.line,
                    }}
                  >
                    <View style={{ gap: 2, flex: 1 }}>
                      <Copy kind="caption" style={{ fontFamily: font.bold }}>
                        {formatMovementStamp(debit.at)}
                      </Copy>
                      <Copy kind="caption" tone="muted">
                        {sourceLabel(debit.source)} · {debit.app}
                      </Copy>
                    </View>
                    <Copy kind="button" style={{ fontVariant: ['tabular-nums'] }}>
                      {hidden ? '••••' : formatCop(debit.amount)}
                    </Copy>
                  </View>
                ))
              )}
            </View>
          </View>
        )}
      </ModalSheet>
    </Page>
  );
}
