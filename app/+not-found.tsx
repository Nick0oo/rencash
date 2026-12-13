import { Redirect } from 'expo-router';
import { usePilot } from '@/components/merchant-pilot/session';
export default function Missing() {
  return <Redirect href={usePilot().principal ? '/' : '/ingresar'} />;
}
