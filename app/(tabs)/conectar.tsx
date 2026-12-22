import { router, useLocalSearchParams } from 'expo-router';
import { Setup } from '@/components/merchant-pilot/factus';
import { goHome } from '@/components/merchant-pilot/kit';
export default function Connect() {
  const { webhook } = useLocalSearchParams<{ webhook?: string }>();
  return (
    <Setup
      webhookOnly={webhook === '1'}
      onDone={() => (router.canGoBack() ? goHome() : router.replace('/'))}
    />
  );
}
