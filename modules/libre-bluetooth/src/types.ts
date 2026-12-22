export type NoticeDirection = 'credit' | 'debit';
export type NoticeSource = 'bank' | 'bluetooth' | 'email';

export type NoticeItem = {
  id: string;
  amount: number;
  at: number;
  app: string;
  direction: NoticeDirection;
  account: string;
  source: NoticeSource;
  verified: boolean;
};

export type BluetoothRole = 'off' | 'emitter' | 'speaker';

export type BluetoothConnectionState =
  | 'idle'
  | 'listening'
  | 'connecting'
  | 'handshaking'
  | 'connected'
  | 'disconnected'
  | 'unauthorized';

export type BondedDevice = {
  address: string;
  name: string;
};

export type WirePaymentKind = 'live' | 'history';

export type WirePaymentFrame = {
  id: string;
  amount: number;
  at: number;
  app: string;
  kind: WirePaymentKind;
  seq: number;
};

export type BluetoothStateSnapshot = {
  available: boolean;
  adapterEnabled: boolean;
  hasBluetoothPermission: boolean;
  hasNotificationPermission: boolean;
  sessionActive: boolean;
  role: BluetoothRole;
  connection: BluetoothConnectionState;
  running: boolean;
  peerAddress: string | null;
  peerName: string | null;
  pairingCode: string | null;
  sentCount: number;
  receivedCount: number;
  droppedCount: number;
  lastSyncAt: number | null;
  lastError: string | null;
};

export const EMPTY_BLUETOOTH_STATE: BluetoothStateSnapshot = {
  available: false,
  adapterEnabled: false,
  hasBluetoothPermission: false,
  hasNotificationPermission: false,
  sessionActive: false,
  role: 'off',
  connection: 'idle',
  running: false,
  peerAddress: null,
  peerName: null,
  pairingCode: null,
  sentCount: 0,
  receivedCount: 0,
  droppedCount: 0,
  lastSyncAt: null,
  lastError: null,
};
