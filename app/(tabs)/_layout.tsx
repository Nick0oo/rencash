import { Stack } from 'expo-router';
import { FactusProvider } from '@/components/merchant-pilot/factus';
import { usePalette } from '@/theme/merchant';
import { usePilot } from '@/components/merchant-pilot/session';
import { edition } from '@/shared/edition';

export default function MerchantLayout() {
  const c = usePalette();
  const { token } = usePilot();
  if (!token) return null;
  return (
    <FactusProvider key={token}>
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.bg } }}>
        <Stack.Screen name="index" options={{ animation: 'none' }} />
        <Stack.Screen name="cobrar" options={{ animation: 'none' }} />
        <Stack.Screen name="historial" options={{ animation: 'none' }} />
        <Stack.Screen name="settings" />
        <Stack.Protected guard={edition === 'libre'}>
          <Stack.Screen name="cuentas" options={{ animation: 'none' }} />
        </Stack.Protected>
        <Stack.Protected guard={edition !== 'libre'}>
          <Stack.Screen name="conectar" options={{ gestureEnabled: false }} />
          <Stack.Screen name="cobro/[id]" />
        </Stack.Protected>
      </Stack>
    </FactusProvider>
  );
}
