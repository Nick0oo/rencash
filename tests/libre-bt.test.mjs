import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  filterHistoryForSync,
  formatPairingCode,
  fromWirePaymentToNotice,
  isTransmittableNotice,
  isValidBluetoothAddress,
  isValidPairingCode,
  normalizePairingCode,
  sanitizeAppLabel,
  shouldDeactivateForSession,
  toWirePayment,
} from '../modules/libre-bluetooth/src/protocol.ts';

const root = join(import.meta.dirname, '..');

test('only verified local credits with positive integer COP amounts are transmittable', () => {
  const validBank = {
    id: 'n:101',
    amount: 25000,
    at: 1766350000000,
    app: 'Nequi',
    direction: 'credit',
    account: '3001234567',
    source: 'bank',
    verified: true,
  };
  const validEmail = { ...validBank, id: 'e:202', source: 'email' };

  assert.equal(isTransmittableNotice(validBank), true);
  assert.equal(isTransmittableNotice(validEmail), true);

  // Echo prevention: bluetooth-originated notices must never be re-transmitted.
  assert.equal(isTransmittableNotice({ ...validBank, source: 'bluetooth' }), false);

  // Unverified, debit, zero/negative/fractional amounts, or missing fields fail closed.
  assert.equal(isTransmittableNotice({ ...validBank, verified: false }), false);
  assert.equal(isTransmittableNotice({ ...validBank, direction: 'debit' }), false);
  assert.equal(isTransmittableNotice({ ...validBank, amount: 0 }), false);
  assert.equal(isTransmittableNotice({ ...validBank, amount: -500 }), false);
  assert.equal(isTransmittableNotice({ ...validBank, amount: 1200.5 }), false);
  assert.equal(isTransmittableNotice({ ...validBank, at: 0 }), false);
  assert.equal(isTransmittableNotice({ ...validBank, id: '   ' }), false);
  assert.equal(isTransmittableNotice({ ...validBank, app: '\n\t' }), false);
  assert.equal(isTransmittableNotice(null), false);
});

test('wire projection strips account, raw text, keys, and any sensitive metadata', () => {
  const richNotice = {
    id: '  n:555  ',
    amount: 48000,
    at: 1766350123456,
    app: '  Bancolombia\nAhorros  ',
    direction: 'credit',
    account: '91234567890',
    source: 'bank',
    verified: true,
    title: 'Recibiste dinero de Juan Perez',
    body: 'Cuenta 91234567890 clave secreta',
    secret: 'do-not-leak',
  };

  const wire = toWirePayment(richNotice, 'live', 7);
  assert.deepEqual(wire, {
    id: 'n:555',
    amount: 48000,
    at: 1766350123456,
    app: 'Bancolombia Ahorros',
    kind: 'live',
    seq: 7,
  });
  assert.deepEqual(Object.keys(wire).sort(), ['amount', 'app', 'at', 'id', 'kind', 'seq']);
  assert.equal(toWirePayment(richNotice, 'live', 0), null);
  assert.equal(toWirePayment({ ...richNotice, source: 'bluetooth' }, 'live', 8), null);
});

test('incoming wire frame converts to remote NoticeItem with source=bluetooth and empty account', () => {
  const decoded = fromWirePaymentToNotice({
    id: 'n:555',
    amount: 48000,
    at: 1766350123456,
    app: 'Bancolombia',
    kind: 'history',
    seq: 12,
    account: 'should-be-ignored',
    body: 'should-be-ignored',
  });

  assert.deepEqual(decoded, {
    notice: {
      id: 'n:555',
      amount: 48000,
      at: 1766350123456,
      app: 'Bancolombia',
      direction: 'credit',
      account: '',
      source: 'bluetooth',
      verified: true,
    },
    kind: 'history',
    seq: 12,
  });

  // Malformed wire payloads fail closed.
  assert.equal(fromWirePaymentToNotice({ id: 'n:1', amount: 10.5, at: 1, app: 'X', kind: 'live', seq: 1 }), null);
  assert.equal(fromWirePaymentToNotice({ id: 'n:1', amount: 1000, at: 1, app: 'X', kind: 'other', seq: 1 }), null);
  assert.equal(fromWirePaymentToNotice({ id: 'n:1', amount: 1000, at: 1, app: 'X', kind: 'live', seq: 0 }), null);
});

test('history sync filters, deduplicates, sorts chronologically, and enforces cap', () => {
  const items = [
    { id: 'c', amount: 3000, at: 3000, app: 'Nequi', direction: 'credit', account: '111', source: 'bank', verified: true },
    { id: 'echo', amount: 4000, at: 4000, app: 'Nequi', direction: 'credit', account: '', source: 'bluetooth', verified: true },
    { id: 'a', amount: 1000, at: 1000, app: 'Daviplata', direction: 'credit', account: '222', source: 'email', verified: true },
    { id: 'a', amount: 9999, at: 5000, app: 'Daviplata', direction: 'credit', account: '222', source: 'email', verified: true },
    { id: 'debit', amount: 2000, at: 2000, app: 'Nequi', direction: 'debit', account: '111', source: 'bank', verified: true },
    { id: 'b', amount: 2000, at: 2000, app: 'Bre-B', direction: 'credit', account: '333', source: 'bank', verified: true },
  ];

  const synced = filterHistoryForSync(items, 2);
  assert.equal(synced.length, 2);
  assert.deepEqual(synced.map((x) => x.id), ['b', 'c']);
  assert.deepEqual(synced.map((x) => x.account), ['', '']);
});

test('session guard deactivates on logout or session switch', () => {
  assert.equal(shouldDeactivateForSession('sess-1', 'sess-1'), false);
  assert.equal(shouldDeactivateForSession(null, 'sess-1'), false);
  assert.equal(shouldDeactivateForSession('sess-1', null), true);
  assert.equal(shouldDeactivateForSession('sess-1', ''), true);
  assert.equal(shouldDeactivateForSession('sess-1', 'sess-2'), true);
});

test('pairing code, bluetooth address, and app label helpers validate strictly', () => {
  assert.equal(normalizePairingCode('482-915-99'), '482915');
  assert.equal(formatPairingCode('482915'), '482-915');
  assert.equal(isValidPairingCode('482915'), true);
  assert.equal(isValidPairingCode('48291'), false);
  assert.equal(isValidPairingCode('48291a'), false);

  assert.equal(isValidBluetoothAddress('AA:BB:CC:11:22:33'), true);
  assert.equal(isValidBluetoothAddress('AA:BB:CC:11:22'), false);
  assert.equal(isValidBluetoothAddress('not-a-mac'), false);

  assert.equal(sanitizeAppLabel('  App\u0000Name\tTest  '), 'App Name Test');
  assert.equal(sanitizeAppLabel('x'.repeat(100)).length, 48);
});

test('Expo module gradle and manifests gate permissions/services strictly to RENCASH_EDITION=libre', () => {
  const gradle = readFileSync(join(root, 'modules/libre-bluetooth/android/build.gradle'), 'utf8');
  assert.match(gradle, /System\.getenv\('RENCASH_EDITION'\)\s*==\s*'libre'/);
  assert.match(gradle, /src\/libre\/AndroidManifest\.xml/);
  assert.match(gradle, /src\/empty\/AndroidManifest\.xml/);

  const emptyManifest = readFileSync(
    join(root, 'modules/libre-bluetooth/android/src/empty/AndroidManifest.xml'),
    'utf8',
  );
  assert.doesNotMatch(emptyManifest, /uses-permission/);
  assert.doesNotMatch(emptyManifest, /<service/);

  const libreManifest = readFileSync(
    join(root, 'modules/libre-bluetooth/android/src/libre/AndroidManifest.xml'),
    'utf8',
  );
  assert.match(libreManifest, /android\.permission\.BLUETOOTH_CONNECT/);
  assert.match(libreManifest, /android\.permission\.FOREGROUND_SERVICE_CONNECTED_DEVICE/);
  assert.match(libreManifest, /android\.permission\.POST_NOTIFICATIONS/);
  assert.match(libreManifest, /android:maxSdkVersion="30"/);
  assert.match(libreManifest, /android:exported="false"/);
  assert.match(libreManifest, /android:foregroundServiceType="connectedDevice"/);

  const expoConfig = JSON.parse(
    readFileSync(join(root, 'modules/libre-bluetooth/expo-module.config.json'), 'utf8'),
  );
  assert.deepEqual(expoConfig.platforms, ['android']);
  assert.deepEqual(expoConfig.android.modules, ['com.rencash.librebluetooth.LibreBluetoothModule']);
});

test('Kotlin integration uses LibreEvents reflection, local PAYMENT broadcast, and no third-party brands', () => {
  const ktDir = join(root, 'modules/libre-bluetooth/android/src/main/java/com/rencash/librebluetooth');
  const ktFiles = readdirSync(ktDir).filter((f) => f.endsWith('.kt'));
  assert.ok(ktFiles.length >= 6);

  const combined = ktFiles.map((f) => readFileSync(join(ktDir, f), 'utf8')).join('\n');
  assert.match(combined, /Class\.forName\(CLASS_NAME\)/);
  assert.match(combined, /com\.rencash\.libreengine\.LibreEvents/);
  assert.match(combined, /getField\("INSTANCE"\)/);
  assert.match(combined, /com\.rencash\.libre\.PAYMENT/);
  assert.match(combined, /AES\/GCM\/NoPadding/);
  assert.match(combined, /BOND_BONDED/);
  assert.match(combined, /Detener/);
  assert.match(combined, /Desvincular/);

  const uiSource = readFileSync(join(root, 'components/libre/Bluetooth.tsx'), 'utf8');
  assert.match(uiSource, /export function Bluetooth\(\)/);
  assert.match(uiSource, /@\/components\/merchant-pilot\/kit/);
  assert.match(uiSource, /@\/theme\/merchant/);

  const allContent = combined + '\n' + uiSource;
  assert.doesNotMatch(allContent, /qrlibre|qr libre|asssie|firebase/i);
  assert.doesNotMatch(allContent, /https?:\/\//i);
});
