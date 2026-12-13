import { Pressable, View } from 'react-native';
import { Check, EyeOff } from 'lucide-react-native';
import Svg, { Circle, G, Rect } from 'react-native-svg';
import { useDeviceSettings } from '@/theme/device';
import type { Appearance } from '@/theme/preferences';
import { brand, font, usePalette } from '@/theme/merchant';
import { Copy, between, centered, row } from './kit';

const choices = [
  ['system', 'Sistema'],
  ['light', 'Claro'],
  ['dark', 'Oscuro'],
] as const;

// Tiny versions of Inicio, split down the middle for the system option.
function Preview({ appearance }: { appearance: Appearance }) {
  const colors = appearance === 'system' ? [false, true] : [appearance === 'dark'];
  return (
    <Svg width="100%" height={66} viewBox="0 0 100 66" preserveAspectRatio="none" accessible={false}>
      {colors.map((dark, i) => {
        const start = i * 50;
        const end = colors.length === 1 ? 100 : start + 50;
        const ink = dark ? brand.cold : brand.deep;
        const accent = dark ? brand.sky : brand.blue;
        return (
          <G key={start}>
            <Rect x={start} width={end - start} height={66} fill={dark ? brand.black : brand.white} />
            {!i && <>
              <Circle cx={14} cy={12} r={4} fill={accent} />
              <Rect x={22} y={10} width={22} height={4} rx={2} fill={ink} />
            </>}
            {end === 100 && <Circle cx={86} cy={12} r={3} fill={ink} opacity={0.45} />}
            <Rect x={start + (i ? 0 : 9)} y={21} width={end - start - (colors.length === 1 ? 18 : 9)}
              height={33} rx={5} fill={dark ? brand.blue : brand.deep} />
            {colors.length === 2 && <Rect x={i ? 50 : 44} y={21} width={6} height={33} fill={dark ? brand.blue : brand.deep} />}
            {[7, 12, 10, 19, 14, 23, 15, 19].map((height, j) => {
              const x = 17 + j * 8.6;
              return x >= start && x < end ? (
                <Rect key={j} x={x} y={48 - height} width={5} height={height} rx={2}
                  fill={brand.white} opacity={j === 5 ? 1 : 0.6} />
              ) : null;
            })}
            <Rect x={start + (i ? 0 : 10)} y={60} width={end - start - (colors.length === 1 ? 20 : 10)}
              height={4} rx={2} fill={ink} opacity={0.16} />
          </G>
        );
      })}
    </Svg>
  );
}

export function PreferencesPanel() {
  const c = usePalette();
  const { preferences, change, storageError } = useDeviceSettings();
  const { appearance, hideOnReturn } = preferences;
  return (
    <View style={{ gap: 14 }}>
      <Copy kind="section" accessibilityRole="header">Apariencia</Copy>
      <View accessibilityRole="radiogroup" accessibilityLabel="Tema" style={{ ...row, gap: 10 }}>
        {choices.map(([value, label]) => {
          const selected = value === appearance;
          return (
            <Pressable
              key={value}
              accessibilityRole="radio"
              accessibilityLabel={label}
              aria-checked={selected}
              onPress={() => change({ appearance: value })}
              style={({ pressed }) => ({ flex: 1, gap: 7, opacity: pressed ? 0.75 : 1 })}
            >
              <View style={{
                borderWidth: 2, borderRadius: 15, padding: 3,
                borderColor: selected ? c.active : c.line,
              }}>
                <View style={{
                  borderRadius: 10, overflow: 'hidden',
                  backgroundColor: value === 'dark' ? brand.black : value === 'light' ? brand.white : c.subtle,
                }}>
                  <Preview appearance={value} />
                </View>
                {selected && (
                  <View style={{
                    ...centered, position: 'absolute', top: 5, right: 5, backgroundColor: c.action,
                    width: 23, height: 23, borderRadius: 12, borderWidth: 2, borderColor: c.bg,
                  }}>
                    <Check size={13} strokeWidth={3} color={c.onAction} />
                  </View>
                )}
              </View>
              <Copy kind="caption" tone={selected ? 'active' : 'muted'} style={{ fontFamily: font.bold, textAlign: 'center' }}>
                {label}
              </Copy>
            </Pressable>
          );
        })}
      </View>
      <Pressable
        accessibilityRole="switch"
        accessibilityLabel="Ocultar montos al volver"
        accessibilityHint="Oculta los importes de Inicio al abrir la aplicación o volver a esta pantalla."
        aria-checked={hideOnReturn}
        onPress={() => change({ hideOnReturn: !hideOnReturn })}
        style={({ pressed }) => ({ ...between, minHeight: 52, opacity: pressed ? 0.7 : 1 })}
      >
        <EyeOff size={20} color={c.muted} />
        <View style={{ flex: 1, gap: 3 }}>
          <Copy style={{ fontFamily: font.bold }}>Ocultar montos al volver</Copy>
          <Copy kind="caption" tone="muted">En Inicio, toca el ojo para verlos.</Copy>
        </View>
        <View style={{
          width: 46, height: 28, padding: 4, borderRadius: 14,
          backgroundColor: hideOnReturn ? c.action : c.line,
          alignItems: hideOnReturn ? 'flex-end' : 'flex-start',
        }}>
          <View style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: hideOnReturn ? c.onAction : c.surface }} />
        </View>
      </Pressable>
      {storageError && (
        <Copy accessibilityLiveRegion="polite" tone="alert" kind="caption">
          No pudimos guardar tus preferencias en este dispositivo. Se aplicarán durante esta sesión.
        </Copy>
      )}
    </View>
  );
}
