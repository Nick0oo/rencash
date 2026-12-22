import { useLibreLanguage } from './language';
import { useState, type ReactNode } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, type Href } from 'expo-router';
import {
  BellRing,
  Check,
  ChevronRight,
  History,
  House,
  Landmark,
  ScanQrCode,
  ShieldCheck,
  Volume2,
  X,
  type LucideIcon,
} from 'lucide-react-native';
import { font, usePalette } from '@/theme/merchant';
import { Action, Copy, between, centered, row } from '@/components/merchant-pilot/kit';

const libreTabs = [
  ['inicio', '/', 'Inicio', House],
  ['cobrar', '/cobrar', 'QR', ScanQrCode],
  ['historial', '/historial', 'Historial', History],
  ['cuentas', '/cuentas', 'Cuentas', Landmark],
] as const;

export type LibreTabKey = (typeof libreTabs)[number][0];

export function LibreNav({ active }: { active: LibreTabKey }) {
  const { t } = useLibreLanguage();
  const safe = useSafeAreaInsets();
  const c = usePalette();
  return (
    <View
      style={{
        backgroundColor: c.surface,
        borderTopColor: c.line,
        borderTopWidth: 1,
        paddingBottom: Math.max(6, safe.bottom),
      }}
    >
      <View
        accessibilityRole="tablist"
        style={{
          ...row,
          alignSelf: 'center',
          maxWidth: 534,
          width: '100%',
          paddingHorizontal: 8,
          paddingTop: 6,
          gap: 2,
        }}
      >
        {libreTabs.map(([key, path, label, Icon]) => {
          const selected = active === key;
          const color = selected ? c.active : c.muted;
          return (
            <Pressable
              key={key}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              accessibilityLabel={t(label)}
              onPress={() => {
                if (!selected) router.replace(path as Href);
              }}
              style={({ pressed }) => ({
                ...centered,
                flex: 1,
                minHeight: 60,
                gap: 3,
                opacity: pressed ? 0.65 : 1,
              })}
            >
              <View
                style={{
                  ...centered,
                  height: 34,
                  width: 56,
                  borderRadius: 17,
                  backgroundColor: selected ? c.goodBg : 'transparent',
                }}
              >
                <Icon size={22} strokeWidth={selected ? 2.4 : 2} color={color} />
              </View>
              <Copy kind="caption" style={{ color, fontSize: 12, fontFamily: selected ? font.heavy : font.bold }}>
                {t(label)}
              </Copy>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function SettingRow({
  icon: Icon,
  label,
  hint,
  onPress,
  disabled,
  busy,
  danger,
  trailing,
}: {
  icon: LucideIcon;
  label: string;
  hint?: string;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
  danger?: boolean;
  trailing?: ReactNode;
}) {
  const c = usePalette();
  const color = danger ? c.danger : c.ink;
  const iconColor = danger ? c.danger : c.active;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled, busy: !!busy }}
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed }) => ({
        ...row,
        minHeight: 54,
        paddingVertical: 10,
        paddingHorizontal: 6,
        marginHorizontal: -6,
        borderRadius: 12,
        backgroundColor: pressed ? c.subtle : 'transparent',
        opacity: disabled && !busy ? 0.5 : 1,
      })}
    >
      {busy ? <ActivityIndicator color={iconColor} style={{ width: 20 }} /> : <Icon color={iconColor} size={20} />}
      <View style={{ flex: 1, gap: 2 }}>
        <Copy style={{ fontFamily: font.bold, color }}>{label}</Copy>
        {hint ? (
          <Copy kind="caption" tone="muted">
            {hint}
          </Copy>
        ) : null}
      </View>
      {trailing ?? <ChevronRight color={c.muted} size={18} />}
    </Pressable>
  );
}

export function ToggleRow({
  icon: Icon,
  label,
  hint,
  value,
  onToggle,
  disabled,
}: {
  icon: LucideIcon;
  label: string;
  hint?: string;
  value: boolean;
  onToggle: () => void;
  disabled?: boolean;
}) {
  const c = usePalette();
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value, disabled: !!disabled }}
      disabled={disabled}
      onPress={onToggle}
      style={({ pressed }) => ({
        ...between,
        minHeight: 56,
        paddingVertical: 8,
        opacity: disabled ? 0.5 : pressed ? 0.72 : 1,
      })}
    >
      <Icon size={20} color={value ? c.active : c.muted} />
      <View style={{ flex: 1, gap: 2 }}>
        <Copy style={{ fontFamily: font.bold }}>{label}</Copy>
        {hint ? (
          <Copy kind="caption" tone="muted">
            {hint}
          </Copy>
        ) : null}
      </View>
      <View
        style={{
          width: 46,
          height: 28,
          padding: 4,
          borderRadius: 14,
          backgroundColor: value ? c.action : c.line,
          alignItems: value ? 'flex-end' : 'flex-start',
        }}
      >
        <View
          style={{
            width: 20,
            height: 20,
            borderRadius: 10,
            backgroundColor: value ? c.onAction : c.surface,
          }}
        />
      </View>
    </Pressable>
  );
}

export function Chip({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  const c = usePalette();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => ({
        ...centered,
        backgroundColor: selected ? c.action : c.subtle,
        borderRadius: 22,
        paddingHorizontal: 14,
        minHeight: 40,
        opacity: pressed ? 0.75 : 1,
      })}
    >
      <Copy kind="caption" style={{ fontFamily: font.bold, color: selected ? c.onAction : c.ink }}>
        {label}
      </Copy>
    </Pressable>
  );
}

export function Badge({
  label,
  tone = 'muted',
}: {
  label: string;
  tone?: 'good' | 'alert' | 'danger' | 'muted';
}) {
  const c = usePalette();
  const map = {
    good: [c.good, c.goodBg],
    alert: [c.alert, c.alertBg],
    danger: [c.danger, c.dangerBg],
    muted: [c.muted, c.subtle],
  } as const;
  const [fg, bg] = map[tone];
  return (
    <View
      style={{
        paddingHorizontal: 9,
        paddingVertical: 4,
        borderRadius: 12,
        backgroundColor: bg,
        alignSelf: 'flex-start',
      }}
    >
      <Copy kind="caption" style={{ color: fg, fontSize: 12, fontFamily: font.bold }}>
        {label}
      </Copy>
    </View>
  );
}

export function ModalSheet({
  visible,
  title,
  onClose,
  children,
}: {
  visible: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const c = usePalette();
  const safe = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable
        onPress={onClose}
        style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' }}
      >
        <Pressable
          onPress={(e) => e.stopPropagation()}
          style={{
            backgroundColor: c.surface,
            borderTopLeftRadius: 26,
            borderTopRightRadius: 26,
            paddingTop: 18,
            paddingHorizontal: 22,
            paddingBottom: Math.max(22, safe.bottom + 14),
            maxHeight: '86%',
            gap: 16,
            borderCurve: 'continuous',
          }}
        >
          <View style={between}>
            <Copy kind="section" accessibilityRole="header" style={{ flex: 1 }}>
              {title}
            </Copy>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Cerrar"
              onPress={onClose}
              style={{
                ...centered,
                width: 40,
                height: 40,
                borderRadius: 20,
                backgroundColor: c.subtle,
              }}
            >
              <X size={20} color={c.ink} />
            </Pressable>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 14, paddingBottom: 8 }}>
            {children}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const ONBOARDING_STEPS = [
  {
    icon: ShieldCheck,
    title: 'Tu pago suena. Tu negocio sigue.',
    body: 'Rencash Libre lee solo las notificaciones de las apps que tú eliges y anuncia los montos entrantes en voz alta. Todo se procesa localmente en tu teléfono.',
    note: 'Honestidad ante todo: un aviso detectado es una observación, no una confirmación del banco. Siempre revisa tu app bancaria para el saldo oficial.',
  },
  {
    icon: BellRing,
    title: 'Acceso a notificaciones (opcional)',
    body: 'Para escuchar avisos de pagos, Android requiere que actives manualmente el acceso a notificaciones. Solo se abre cuando tú lo pidas desde Ajustes.',
    note: 'Nunca activamos este permiso sin tu acción explícita. Puedes seguir usando QR e historial manual sin concederlo.',
  },
  {
    icon: Volume2,
    title: 'Voz y horario de caja',
    body: 'Anunciamos el monto en voz alta sin leer el texto completo del aviso. Configura tu horario de trabajo y las apps permitidas en Ajustes cuando quieras.',
    note: 'El total del día respeta tu horario configurado; la semana va de lunes a lunes.',
  },
  {
    icon: Landmark,
    title: 'Cuentas y Radar 4×1000',
    body: 'Rencash Libre organiza tus entradas y salidas del mes por entidad bancaria y estima el 4×1000 (GMF) con las reglas UVT vigentes de Colombia.',
    note: 'Puedes marcar una sola cuenta de ahorros como exenta (350 UVT). Es un cálculo estimado local, no asesoría tributaria.',
  },
] as const;

export function OnboardingModal({
  visible,
  onActivateListener,
  onFinish,
}: {
  visible: boolean;
  onActivateListener: () => void;
  onFinish: () => void;
}) {
  const { t } = useLibreLanguage();
  const c = usePalette();
  const safe = useSafeAreaInsets();
  const [step, setStep] = useState(0);
  const current = ONBOARDING_STEPS[step];
  const Icon = current.icon;
  const last = step === ONBOARDING_STEPS.length - 1;

  return (
    <Modal visible={visible} animationType="fade" onRequestClose={onFinish}>
      <View
        style={{
          flex: 1,
          backgroundColor: c.bg,
          paddingTop: safe.top + 24,
          paddingBottom: Math.max(24, safe.bottom + 16),
          paddingHorizontal: 24,
          justifyContent: 'space-between',
        }}
      >
        <View style={{ gap: 22 }}>
          <View style={between}>
            <View style={{ ...row, gap: 6, flex: 1 }}>
              {ONBOARDING_STEPS.map((s, i) => (
                <View
                  key={s.title}
                  style={{
                    flex: 1,
                    height: 4,
                    borderRadius: 2,
                    backgroundColor: i <= step ? c.active : c.line,
                  }}
                />
              ))}
            </View>
            <Pressable
              accessibilityRole="button"
              onPress={onFinish}
              style={{ paddingHorizontal: 10, minHeight: 40, justifyContent: 'center' }}
            >
              <Copy kind="caption" tone="muted" style={{ fontFamily: font.bold }}>{t("Saltar")}</Copy>
            </Pressable>
          </View>

          <View
            style={{
              ...centered,
              width: 68,
              height: 68,
              borderRadius: 22,
              backgroundColor: c.goodBg,
              borderCurve: 'continuous',
            }}
          >
            <Icon size={34} color={c.active} />
          </View>

          <View style={{ gap: 12 }}>
            <Copy kind="title" accessibilityRole="header">
              {t(current.title)}
            </Copy>
            <Copy style={{ color: c.ink, lineHeight: 23 }}>{t(current.body)}</Copy>
            <View
              style={{
                backgroundColor: c.subtle,
                borderRadius: 16,
                padding: 14,
                borderCurve: 'continuous',
              }}
            >
              <Copy kind="caption" tone="muted">
                {t(current.note)}
              </Copy>
            </View>
          </View>
        </View>

        <View style={{ gap: 10 }}>
          {step === 1 && (
            <Action variant="soft" icon={BellRing} onPress={onActivateListener}>{t("Activar y abrir permisos ahora")}</Action>
          )}
          <Action
            icon={last ? Check : ChevronRight}
            onPress={() => {
              if (last) onFinish();
              else setStep(step + 1);
            }}
          >
            {t(last ? 'Empezar a usar Rencash Libre' : 'Continuar')}
          </Action>
          {step > 0 && (
            <Action variant="plain" onPress={() => setStep(step - 1)}>
              {t('Atrás')}
            </Action>
          )}
        </View>
      </View>
    </Modal>
  );
}
