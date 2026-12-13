import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { House, ScanQrCode, History } from 'lucide-react-native';
import { brand, font, usePalette } from '@/theme/merchant';
import { Copy, centered, row } from './kit';

const tabs = [
  ['inicio', '/', 'Inicio', House],
  ['cobrar', '/cobrar', 'Cobrar', ScanQrCode],
  ['historial', '/historial', 'Historial', History],
] as const;

export function Nav({ active }: { active: (typeof tabs)[number][0] }) {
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
          paddingHorizontal: 12,
          paddingTop: 6,
        }}
      >
        {tabs.map(([key, path, label, Icon]) => {
          const selected = active === key;
          const center = key === 'cobrar';
          const color = selected ? c.active : c.muted;
          return (
            <Pressable
              key={key}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              accessibilityLabel={label}
              onPress={() => {
                if (!selected) router.replace(path);
              }}
              style={({ pressed }) => ({
                ...centered,
                flex: 1,
                minHeight: 62,
                gap: 3,
                opacity: pressed ? 0.65 : 1,
              })}
            >
              <View
                style={{
                  ...centered,
                  height: 36,
                  width: 66,
                  borderRadius: 18,
                  backgroundColor: center ? brand.lime : selected ? c.goodBg : 'transparent',
                }}
              >
                <Icon
                  size={center ? 25 : 22}
                  strokeWidth={selected || center ? 2.4 : 2}
                  color={center ? brand.forest : color}
                />
              </View>
              <Copy kind="caption" style={{ color, fontFamily: selected ? font.heavy : font.bold }}>
                {label}
              </Copy>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
