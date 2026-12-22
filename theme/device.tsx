import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useColorScheme } from 'react-native';
import { deviceStorage } from '@/components/merchant-pilot/storage';
import { defaults, displayMode, preferenceKey, readPreferences, type Preferences } from './preferences';

type DeviceSettings = {
  preferences: Preferences;
  mode: 'light' | 'dark';
  change: (patch: Partial<Preferences>) => void;
  storageError: boolean;
};
const Device = createContext<DeviceSettings | null>(null);

export function DeviceProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const [preferences, setPreferences] = useState<Preferences | null>(null);
  const [storageError, setStorageError] = useState(false);
  const current = useRef(defaults);
  const saving = useRef(Promise.resolve());

  useEffect(() => {
    let active = true;
    deviceStorage.get(preferenceKey).then(
      (raw) => {
        if (!active) return;
        current.current = readPreferences(raw);
        setPreferences(current.current);
      },
      () => {
        if (!active) return;
        setStorageError(true);
        setPreferences(defaults);
      },
    );
    return () => { active = false; };
  }, []);

  function change(patch: Partial<Preferences>) {
    const next = { ...current.current, ...patch };
    current.current = next;
    setPreferences(next);
    // Serialize writes so an older native write cannot overwrite a newer selection.
    saving.current = saving.current.then(() => deviceStorage.set(preferenceKey, JSON.stringify(next)))
      .then(() => setStorageError(false), () => setStorageError(true));
  }

  if (!preferences) return null;
  const mode = displayMode(preferences.appearance, system);
  return (
    <Device.Provider value={{ preferences, mode, change, storageError }}>
      {children}
    </Device.Provider>
  );
}

export function useDeviceSettings() {
  const value = useContext(Device);
  if (!value) throw Error('Missing device preferences');
  return value;
}
