import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';
import {
  EMPTY_BLUETOOTH_STATE,
  type BluetoothStateSnapshot,
  type BondedDevice,
} from './types';

type NativeSubscription = { remove: () => void };

type LibreBluetoothNativeModule = {
  getState(): Promise<BluetoothStateSnapshot>;
  listBondedDevices(): Promise<BondedDevice[]>;
  generatePairingCode(): Promise<string>;
  startEmitter(
    peerAddress: string,
    peerName: string,
    pairingCode: string,
  ): Promise<BluetoothStateSnapshot>;
  startSpeaker(
    peerAddress: string,
    peerName: string,
    pairingCode: string,
  ): Promise<BluetoothStateSnapshot>;
  sendHistory(): Promise<{ sent: number }>;
  requestHistory(): Promise<boolean>;
  stop(): Promise<BluetoothStateSnapshot>;
  unpair(): Promise<BluetoothStateSnapshot>;
  addListener(
    eventName: 'onStateChanged',
    listener: (state: BluetoothStateSnapshot) => void,
  ): NativeSubscription;
};

const nativeModule =
  Platform.OS === 'android'
    ? requireOptionalNativeModule<LibreBluetoothNativeModule>('LibreBluetooth')
    : null;

export function isLibreBluetoothAvailable(): boolean {
  return nativeModule !== null;
}

export async function getBluetoothState(): Promise<BluetoothStateSnapshot> {
  if (!nativeModule) return EMPTY_BLUETOOTH_STATE;
  return nativeModule.getState();
}

export async function listBondedDevices(): Promise<BondedDevice[]> {
  if (!nativeModule) return [];
  return nativeModule.listBondedDevices();
}

export async function generatePairingCode(): Promise<string> {
  if (!nativeModule) {
    throw new Error('El módulo Bluetooth solo está disponible en Android Rencash Libre.');
  }
  return nativeModule.generatePairingCode();
}

export async function startEmitter(
  peerAddress: string,
  peerName: string,
  pairingCode: string,
): Promise<BluetoothStateSnapshot> {
  if (!nativeModule) return EMPTY_BLUETOOTH_STATE;
  return nativeModule.startEmitter(peerAddress, peerName, pairingCode);
}

export async function startSpeaker(
  peerAddress: string,
  peerName: string,
  pairingCode: string,
): Promise<BluetoothStateSnapshot> {
  if (!nativeModule) return EMPTY_BLUETOOTH_STATE;
  return nativeModule.startSpeaker(peerAddress, peerName, pairingCode);
}

export async function sendHistory(): Promise<{ sent: number }> {
  if (!nativeModule) return { sent: 0 };
  return nativeModule.sendHistory();
}

export async function requestHistory(): Promise<boolean> {
  if (!nativeModule) return false;
  return nativeModule.requestHistory();
}

export async function stopBluetooth(): Promise<BluetoothStateSnapshot> {
  if (!nativeModule) return EMPTY_BLUETOOTH_STATE;
  return nativeModule.stop();
}

export async function unpairBluetooth(): Promise<BluetoothStateSnapshot> {
  if (!nativeModule) return EMPTY_BLUETOOTH_STATE;
  return nativeModule.unpair();
}

export function subscribeBluetoothState(
  listener: (state: BluetoothStateSnapshot) => void,
): () => void {
  if (!nativeModule) return () => {};
  const sub = nativeModule.addListener('onStateChanged', listener);
  return () => {
    try {
      sub.remove();
    } catch {
      // Ignore already removed listeners during unmount.
    }
  };
}
