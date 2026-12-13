import { useLocalSearchParams } from 'expo-router';
import { Receipt } from '@/components/merchant-pilot/receipt';
import { goHome } from '@/components/merchant-pilot/kit';
export default function Details() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <Receipt key={id} id={id} onDone={goHome} />;
}
