import { useState, type ReactNode } from 'react';
import { editionName } from '@/shared/edition';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
  type TextProps,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowLeft, Eye, EyeOff, Settings2, type LucideIcon } from 'lucide-react-native';
import { router } from 'expo-router';
import { font, sizes, usePalette } from '@/theme/merchant';
import { Mark } from './art';

export const row: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: 12 };
export const between: ViewStyle = { ...row, justifyContent: 'space-between' };
export const centered: ViewStyle = { alignItems: 'center', justifyContent: 'center' };
export function Copy({
  tone = 'ink',
  kind = 'body',
  style,
  ...props
}: TextProps & { tone?: keyof ReturnType<typeof usePalette>; kind?: keyof typeof sizes }) {
  const c = usePalette();
  const large = ['amount', 'title', 'section'].includes(kind);
  return (
    <Text
      {...props}
      style={[
        {
          fontFamily: large ? font.heavy : kind === 'button' ? font.bold : font.normal,
          fontSize: sizes[kind],
          letterSpacing: large ? -sizes[kind] * 0.04 : -0.15,
          color: c[tone],
          lineHeight: Math.round(sizes[kind] * (large ? 1.22 : 1.45)),
        },
        style,
      ]}
    />
  );
}
export function Brand() {
  return (
    <View style={{ ...row, gap: 8 }}>
      <Mark />
      <Copy style={{ fontFamily: font.heavy, fontSize: 24, letterSpacing: -1.25, lineHeight: 32 }}>
        rencash
      </Copy>
      <Copy kind="caption" tone="muted">{editionName}</Copy>
    </View>
  );
}
export function IconButton({
  label,
  icon: Icon,
  onPress,
  disabled,
}: {
  label: string;
  icon: LucideIcon;
  onPress: () => void;
  disabled?: boolean;
}) {
  const c = usePalette();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        {
          ...centered,
          width: 46,
          height: 46,
          borderRadius: 23,
          backgroundColor: pressed ? c.line : c.subtle,
          opacity: disabled ? 0.45 : 1,
        },
      ]}
    >
      <Icon color={c.ink} size={22} strokeWidth={2} />
    </Pressable>
  );
}
export function Header({
  back,
  title,
  gear,
  disabled,
}: {
  back?: () => void;
  title?: string;
  gear?: boolean;
  disabled?: boolean;
}) {
  return (
    <View style={{ ...between, minHeight: 46 }}>
      {back ? <IconButton label="Volver" icon={ArrowLeft} onPress={back} disabled={disabled} /> : <Brand />}
      {title && <Copy kind="button">{title}</Copy>}
      {gear ? (
        <IconButton label="Configuración" icon={Settings2} onPress={() => router.push('/settings')} />
      ) : back ? (
        <View style={{ width: 46 }} />
      ) : null}
    </View>
  );
}
export function Action({
  children,
  onPress,
  variant = 'primary',
  busy,
  disabled,
  icon: Icon,
}: {
  children: string;
  onPress: () => void;
  variant?: 'primary' | 'soft' | 'plain' | 'danger';
  busy?: boolean;
  disabled?: boolean;
  icon?: LucideIcon;
}) {
  const c = usePalette();
  const color =
    variant === 'primary'
      ? c.onAction
      : variant === 'danger'
        ? c.danger
        : variant === 'plain'
          ? c.active
          : c.ink;
  const backgroundColor = {
    primary: c.action,
    soft: c.subtle,
    plain: 'transparent',
    danger: c.dangerBg,
  }[variant];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={children}
      accessibilityState={{ disabled: !!(disabled || busy), busy: !!busy }}
      disabled={busy || disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        ...row,
        ...centered,
        backgroundColor,
        minHeight: variant === 'plain' ? 46 : 56,
        paddingVertical: 10,
        paddingHorizontal: 16,
        borderRadius: 18,
        opacity: disabled ? 0.48 : pressed ? 0.76 : 1,
      })}
    >
      {busy ? <ActivityIndicator color={color} /> : null}
      <Copy kind="button" style={{ color, textAlign: 'center', flexShrink: 1 }}>
        {children}
      </Copy>
      {Icon && !busy && <Icon color={color} size={20} strokeWidth={2.3} />}
    </Pressable>
  );
}
export function Field({
  label,
  icon: Icon,
  secureTextEntry,
  style,
  ...props
}: TextInputProps & { label: string; icon?: LucideIcon }) {
  const c = usePalette();
  const [focus, setFocus] = useState(false);
  const [reveal, setReveal] = useState(false);
  return (
    <View style={{ gap: 7 }}>
      <Copy style={{ fontFamily: font.bold, fontSize: 14 }}>{label}</Copy>
      <View
        style={{
          ...row,
          gap: 10,
          paddingHorizontal: 15,
          borderWidth: 1.3,
          borderColor: focus ? c.active : c.line,
          borderRadius: 16,
          backgroundColor: c.surface,
        }}
      >
        {Icon && <Icon size={19} color={c.muted} />}
        <TextInput
          autoCorrect={false}
          autoCapitalize="none"
          accessibilityLabel={label}
          placeholderTextColor={c.muted}
          selectionColor={c.active}
          {...props}
          secureTextEntry={secureTextEntry && !reveal}
          onFocus={() => setFocus(true)}
          onBlur={() => setFocus(false)}
          style={[
            {
              flex: 1,
              minWidth: 0,
              minHeight: 54,
              color: c.ink,
              fontFamily: font.normal,
              fontSize: 16,
              paddingVertical: 12,
              outlineWidth: 0,
              outlineStyle: 'solid',
              outlineColor: 'transparent',
            },
            style,
          ]}
        />
        {secureTextEntry && (
          <Pressable
            accessibilityRole="button"
            hitSlop={10}
            accessibilityLabel={reveal ? 'Ocultar contraseña' : 'Mostrar contraseña'}
            onPress={() => setReveal(!reveal)}
          >
            {reveal ? <EyeOff size={21} color={c.muted} /> : <Eye size={21} color={c.muted} />}
          </Pressable>
        )}
      </View>
    </View>
  );
}
export function Notice({ children, info = false }: { children?: ReactNode; info?: boolean }) {
  const c = usePalette();
  if (!children) return null;
  return (
    <Copy
      accessibilityLiveRegion="polite"
      style={{
        backgroundColor: info ? c.subtle : c.dangerBg,
        color: info ? c.ink : c.danger,
        padding: 14,
        borderRadius: 14,
      }}
    >
      {children}
    </Copy>
  );
}
export const messageOf = (e: unknown) =>
  e instanceof Error ? e.message : 'No se pudo completar la acción. Intenta de nuevo.';
export function Panel({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  const c = usePalette();
  return (
    <View
      style={[
        {
          padding: 18,
          gap: 16,
          borderRadius: 22,
          backgroundColor: c.surface,
          borderColor: c.line,
          borderWidth: StyleSheet.hairlineWidth,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}
export function Steps({ index, labels }: { index: number; labels: string[] }) {
  const c = usePalette();
  return (
    <View style={{ ...row, gap: 8 }}>
      {labels.map((label, i) => (
        <View key={label} style={{ flex: 1, gap: 7 }}>
          <View style={{ height: 4, borderRadius: 2, backgroundColor: i <= index ? c.active : c.line }} />
          <Copy kind="caption" tone={i <= index ? 'active' : 'muted'} style={{ fontFamily: font.bold }}>
            {label}
          </Copy>
        </View>
      ))}
    </View>
  );
}
export function Page({
  children,
  footer,
  compact = false,
}: {
  children: ReactNode;
  footer?: ReactNode;
  compact?: boolean;
}) {
  const c = usePalette();
  const safe = useSafeAreaInsets();
  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: c.bg }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={{
          flexGrow: 1,
          paddingTop: safe.top + 16,
          paddingBottom: footer ? 16 : safe.bottom + 28,
          paddingHorizontal: 22,
        }}
      >
        <View
          style={{ flexGrow: 1, alignSelf: 'center', width: '100%', maxWidth: compact ? 410 : 490, gap: 22 }}
        >
          {children}
        </View>
      </ScrollView>
      {footer}
    </KeyboardAvoidingView>
  );
}
export function Waiting({
  error,
  retry,
  children,
}: {
  error?: string;
  retry?: () => void;
  children?: ReactNode;
}) {
  const c = usePalette();
  return (
    <Page>
      <View style={{ ...centered, flex: 1, gap: 20 }}>
        <Brand />
        {error ? (
          <>
            <Notice>{error}</Notice>
            {retry && <Action onPress={retry}>Reintentar</Action>}
          </>
        ) : (
          <ActivityIndicator color={c.active} />
        )}
        {children}
      </View>
    </Page>
  );
}
export function goHome() {
  if (router.canGoBack()) router.back();
  else router.replace('/');
}
