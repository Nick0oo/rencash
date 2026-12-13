import 'react-native-reanimated';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useFonts } from 'expo-font';
import { Manrope_500Medium } from '@expo-google-fonts/manrope/500Medium';
import { Manrope_700Bold } from '@expo-google-fonts/manrope/700Bold';
import { Manrope_800ExtraBold } from '@expo-google-fonts/manrope/800ExtraBold';
import { PilotProvider, usePilot } from '@/components/merchant-pilot/session';
import { usePalette } from '@/theme/merchant';
import { useEffect } from 'react';
import { ActivityIndicator, Platform } from 'react-native';
import { DeviceProvider, useDeviceSettings } from '@/theme/device';

export default function RootLayout() {
  return <DeviceProvider><App /></DeviceProvider>;
}

function App() {
  const [loaded, error] = useFonts({ Manrope_500Medium, Manrope_700Bold, Manrope_800ExtraBold });
  const c = usePalette();
  const { mode } = useDeviceSettings();
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    document.documentElement.style.colorScheme = mode;
    document.documentElement.style.backgroundColor = c.bg;
    document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => meta.setAttribute('content', c.bg));
  }, [c.bg, mode]);
  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: c.bg }}>
      <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
      {loaded || error ? (
        <PilotProvider>
          <RootNavigator />
        </PilotProvider>
      ) : (
        <ActivityIndicator color={c.active} style={{ flex: 1 }} />
      )}
    </GestureHandlerRootView>
  );
}
function RootNavigator() {
  const { principal } = usePilot();
  const c = usePalette();
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.bg } }}>
      <Stack.Protected guard={!!principal}>
        <Stack.Screen name="(tabs)" />
      </Stack.Protected>
      <Stack.Protected guard={!principal}>
        <Stack.Screen name="(auth)/ingresar" />
      </Stack.Protected>
      <Stack.Screen name="+not-found" />
    </Stack>
  );
}
