import type { Period } from '../components/merchant-pilot/api';

export type Appearance = 'system' | 'light' | 'dark';
export type Preferences = { appearance: Appearance; period: Period; hideOnReturn: boolean };
export const defaults: Preferences = { appearance: 'system', period: 'week', hideOnReturn: false };
export const preferenceKey = 'rencash_preferences_v1';

export function readPreferences(raw: string | null): Preferences {
  try {
    const value = JSON.parse(raw ?? 'null');
    return {
      appearance: value?.appearance === 'light' || value?.appearance === 'dark' ? value.appearance : 'system',
      period: value?.period === 'today' || value?.period === 'month' ? value.period : 'week',
      hideOnReturn: value?.hideOnReturn === true,
    };
  } catch {
    return defaults;
  }
}

export function displayMode(choice: Appearance, system: string | null | undefined) {
  return choice === 'system' ? (system === 'dark' ? 'dark' : 'light') : choice;
}
