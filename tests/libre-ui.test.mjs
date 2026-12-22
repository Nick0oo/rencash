import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_LIBRE_PREFS,
  GMF_RULES,
  MAX_IMPORT_BYTES,
  breBCrcValid,
  breBKey,
  breBMerchant,
  computeTotals,
  crc16CcittFalse,
  dailyBucketsForWeek,
  dedupeCrossChannel,
  exportFileName,
  exportNoticesJson,
  filterNotices,
  formatCop,
  formatNoticeCopy,
  isBreBPayload,
  librePrefsKey,
  limitPesos,
  localDayRange,
  localWeekRange,
  mergeImportedNotices,
  monthWindow,
  parseNoticesImport,
  readEmvTlv,
  readLibrePrefs,
  setAccountProduct,
  setSingleExemptAccount,
  summarizeRadar,
  validateBreBInput,
} from '../components/libre/logic.ts';

function tlv(tag, value) {
  return tag + String(value.length).padStart(2, '0') + value;
}

function buildBreBPayload({ key = '3001234567', name = 'Cafe Naño', city = 'Bogota', gui = 'CO.COM.RBM.LLA' } = {}) {
  const merchantAcc = tlv('00', gui) + tlv('01', key);
  const body =
    tlv('00', '01') +
    tlv('01', '11') +
    tlv('26', merchantAcc) +
    tlv('52', '5411') +
    tlv('53', '170') +
    tlv('58', 'CO') +
    tlv('59', name) +
    tlv('60', city) +
    '6304';
  const crc = crc16CcittFalse(body).toString(16).toUpperCase().padStart(4, '0');
  return body + crc;
}

function bogotaMs(y, m, d, h = 0, min = 0) {
  return Date.UTC(y, m - 1, d, h + 5, min, 0, 0);
}

test('Bre-B CRC-16/CCITT-FALSE validates UTF-8 payloads and rejects tampered strings', () => {
  const payload = buildBreBPayload({ key: '310 555 8899', name: 'Panadería El Ñoño', city: 'Medellín' });
  assert.equal(breBCrcValid(payload), true);
  assert.equal(isBreBPayload(payload), true);
  assert.equal(isBreBPayload(`  ${payload}\n`), true);

  // Tamper one character
  const tampered = payload.slice(0, -1) + (payload.endsWith('0') ? '1' : '0');
  assert.equal(breBCrcValid(tampered), false);
  assert.equal(validateBreBInput(tampered).ok, false);
  assert.equal(validateBreBInput(tampered).reason, 'crc');

  // Valid CRC without Bre-B marker
  const other = buildBreBPayload({ gui: 'CO.COM.OTHER' });
  assert.equal(breBCrcValid(other), true);
  assert.equal(isBreBPayload(other), false);
  assert.equal(validateBreBInput(other).reason, 'provider');

  // Too short / bad header
  assert.equal(validateBreBInput('').reason, 'empty');
  assert.equal(validateBreBInput('12345').reason, 'too_short');
  assert.equal(validateBreBInput('9902010102116304ABCD').reason, 'format');
});

test('Bre-B key and merchant extraction enforces TLV integrity and 6..20 digit keys', () => {
  const payload = buildBreBPayload({ key: '310 555 8899', name: 'Tienda Sol', city: 'Cali' });
  assert.equal(breBKey(payload), '3105558899');
  assert.deepEqual(breBMerchant(payload), { name: 'Tienda Sol', city: 'Cali', key: '3105558899' });

  // Non-numeric key rejected
  const alphaKey = buildBreBPayload({ key: 'ABC12345' });
  assert.equal(breBKey(alphaKey), null);

  // Too short key rejected
  const shortKey = buildBreBPayload({ key: '12345' });
  assert.equal(breBKey(shortKey), null);

  // Malformed TLV fails closed
  assert.equal(readEmvTlv('0010SHORT'), null);
  assert.equal(readEmvTlv('AB02OK'), null);
  assert.equal(breBKey('0010SHORT'), null);

  // Manual pasted digits never fabricate merchant name/city
  assert.deepEqual(breBMerchant('3001234567'), { name: null, city: null, key: '3001234567' });
});

test('day, week, and month windows follow America/Bogota and overnight schedules', () => {
  // Full 24h default schedule
  const noon = bogotaMs(2026, 12, 21, 12, 0);
  const full = localDayRange(noon, { startHour: 0, endHour: 0 });
  assert.equal(full.startMs, bogotaMs(2026, 12, 21, 0));
  assert.equal(full.endMs, bogotaMs(2026, 12, 22, 0));

  // Daytime window 08:00..20:00
  const daytime = localDayRange(noon, { startHour: 8, endHour: 20 });
  assert.equal(daytime.startMs, bogotaMs(2026, 12, 21, 8));
  assert.equal(daytime.endMs, bogotaMs(2026, 12, 21, 20));

  // Overnight window 20:00..04:00 evaluated at 02:00 belongs to previous day's shift
  const night = bogotaMs(2026, 12, 22, 2, 0);
  const overnight = localDayRange(night, { startHour: 20, endHour: 4 });
  assert.equal(overnight.startMs, bogotaMs(2026, 12, 21, 20));
  assert.equal(overnight.endMs, bogotaMs(2026, 12, 22, 4));

  // Week Monday-to-Monday: 2026-12-21 is Monday
  const week = localWeekRange(bogotaMs(2026, 12, 23, 15, 0), 6);
  assert.equal(week.startMs, bogotaMs(2026, 12, 21, 6));
  assert.equal(week.endMs, bogotaMs(2026, 12, 28, 6));

  // Month rollover December -> January
  const m = monthWindow(bogotaMs(2026, 12, 15, 10, 0));
  assert.equal(m.startMs, bogotaMs(2026, 12, 1, 0));
  assert.equal(m.endMs, bogotaMs(2027, 1, 1, 0));
});

test('two equal purchases and their two mail receipts still count as two sales', () => {
  const sale = { amount: 20000, app: 'Nequi', account: 'nequi', source: 'bank', direction: 'credit', verified: true };
  const purchases = [{...sale, id: 'a', at: 1000}, {...sale, id: 'b', at: 4000}];
  const mail = purchases.map(p => ({...p, source: 'email', id: 'mail' + p.id, at:p.at + 60000}));
  assert.equal(dedupeCrossChannel(purchases).length, 2);
  assert.equal(dedupeCrossChannel([...purchases, ...mail, ...mail]).length, 2);
});

test('totals sum only verified credits, dedupe cross-channel, and separate unverified/debits', () => {
  const now = bogotaMs(2026, 12, 21, 15, 0);
  const items = [
    { id: '1', amount: 50000, at: bogotaMs(2026, 12, 21, 10, 0), app: 'Nequi', direction: 'credit', account: 'nequi', source: 'bank', verified: true },
    // Same credit mirrored via email 30s later -> deduped
    { id: '2', amount: 50000, at: bogotaMs(2026, 12, 21, 10, 0) + 30_000, app: 'Nequi', direction: 'credit', account: 'nequi', source: 'email', verified: true },
    // Unverified credit -> excluded from total, counted separately
    { id: '3', amount: 25000, at: bogotaMs(2026, 12, 21, 11, 0), app: 'Daviplata', direction: 'credit', account: 'daviplata', source: 'email', verified: false },
    // Debit -> excluded from received total
    { id: '4', amount: 80000, at: bogotaMs(2026, 12, 21, 12, 0), app: 'Bancolombia', direction: 'debit', account: 'bancolombia', source: 'email', verified: true },
    // Credit outside daily endHour (22:00) still counts in week & month
    { id: '5', amount: 15000, at: bogotaMs(2026, 12, 21, 22, 0), app: 'Nequi', direction: 'credit', account: 'nequi', source: 'bank', verified: true },
  ];

  const totals = computeTotals(items, { startHour: 8, endHour: 20 }, now);
  assert.equal(totals.day.amount, 50000);
  assert.equal(totals.day.count, 1);
  assert.equal(totals.day.unverifiedCount, 1);
  assert.equal(totals.week.amount, 65000);
  assert.equal(totals.week.count, 2);
  assert.equal(totals.month.amount, 65000);

  const buckets = dailyBucketsForWeek(items, totals.week.startMs);
  assert.equal(buckets.length, 7);
  assert.equal(buckets[0].amount, 65000);

  const deduped = dedupeCrossChannel(items.filter((i) => i.verified));
  assert.equal(deduped.some((i) => i.id === '1'), true);
  assert.equal(deduped.some((i) => i.id === '2'), false);
});

test('4x1000 radar applies UVT rounding, product rules, single-exempt invariant, and debit dedupe', () => {
  // Art. 868 E.T. rounding to nearest 1,000 COP
  assert.equal(limitPesos(350, GMF_RULES[2025]), 17430000);
  assert.equal(limitPesos(65, GMF_RULES[2025]), 3237000);
  assert.equal(limitPesos(350, GMF_RULES[2026]), 18331000);
  assert.equal(limitPesos(65, GMF_RULES[2026]), 3404000);

  // Single exempt account invariant
  let prefs = setAccountProduct({}, 'bancolombia', 'ahorro');
  prefs = setAccountProduct(prefs, 'davivienda', 'ahorro');
  prefs = setSingleExemptAccount(prefs, 'bancolombia', true);
  assert.equal(prefs.bancolombia.marked, true);
  prefs = setSingleExemptAccount(prefs, 'davivienda', true);
  assert.equal(prefs.bancolombia.marked, false);
  assert.equal(prefs.davivienda.marked, true);

  const now = bogotaMs(2026, 12, 20, 10, 0);
  const items = [
    // Marked ahorro (davivienda): spends 19,331,000 -> 1,000,000 taxable -> 4,000 GMF
    { id: 'd1', amount: 19_331_000, at: bogotaMs(2026, 12, 5, 9, 0), app: 'Davivienda', direction: 'debit', account: 'davivienda', source: 'email', verified: true },
    // Duplicate debit within 120s must collapse
    { id: 'd1dup', amount: 19_331_000, at: bogotaMs(2026, 12, 5, 9, 1), app: 'Davivienda', direction: 'debit', account: 'davivienda', source: 'bank', verified: true },
    // Unmarked ahorro (bancolombia): spends 1,000,000 -> 4,000 GMF from peso 1
    { id: 'b1', amount: 1_000_000, at: bogotaMs(2026, 12, 6, 9, 0), app: 'Bancolombia', direction: 'debit', account: 'bancolombia', source: 'email', verified: true },
    // Bajo monto (nequi default): spends 2,000,000 -> 0 GMF, remaining 1,404,000
    { id: 'n1', amount: 2_000_000, at: bogotaMs(2026, 12, 7, 9, 0), app: 'Nequi', direction: 'debit', account: 'nequi', source: 'bank', verified: true },
    // Verified credit on nequi
    { id: 'nc1', amount: 300_000, at: bogotaMs(2026, 12, 8, 9, 0), app: 'Nequi', direction: 'credit', account: 'nequi', source: 'bank', verified: true },
  ];

  const summary = summarizeRadar(items, prefs, now);
  assert.equal(summary.rule?.year, 2026);
  const dav = summary.accounts.find((a) => a.entityKey === 'davivienda');
  const ban = summary.accounts.find((a) => a.entityKey === 'bancolombia');
  const neq = summary.accounts.find((a) => a.entityKey === 'nequi');

  assert.equal(dav?.spent, 19_331_000);
  assert.equal(dav?.gmf, 4_000);
  assert.equal(dav?.status, 'exhausted');

  assert.equal(ban?.spent, 1_000_000);
  assert.equal(ban?.gmf, 4_000);
  assert.equal(ban?.status, 'no_exemption');

  assert.equal(neq?.product, 'bajo_monto');
  assert.equal(neq?.spent, 2_000_000);
  assert.equal(neq?.remaining, 1_404_000);
  assert.equal(neq?.gmf, 0);
  assert.equal(neq?.received, 300_000);

  assert.equal(summary.totalGmf, 8_000);
  assert.equal(summary.limitingAccount?.entityKey, 'nequi');

  // Unknown year returns null rule honestly without estimating GMF
  const future = summarizeRadar(items, prefs, bogotaMs(2030, 1, 10, 10, 0));
  assert.equal(future.rule, null);
  assert.equal(future.totalGmf, 0);
});

test('history search, copy formatting, and JSON export/import round-trip cleanly', () => {
  const items = [
    { id: 'a1', amount: 42500, at: bogotaMs(2026, 12, 21, 9, 30), app: 'Nequi', direction: 'credit', account: 'nequi', source: 'bank', verified: true },
    { id: 'a2', amount: 18000, at: bogotaMs(2026, 12, 21, 10, 15), app: 'Daviplata', direction: 'credit', account: 'daviplata', source: 'email', verified: false },
  ];

  assert.equal(filterNotices(items, { query: '42500' }).length, 1);
  assert.equal(filterNotices(items, { query: 'daviplata' }).length, 1);
  assert.equal(filterNotices(items, { verified: 'unverified' }).length, 1);
  assert.equal(formatCop(42500).includes('42.500'), true);

  const copied = formatNoticeCopy(items[1]);
  assert.match(copied, /no verificado por el banco/i);
  assert.match(copied, /42\.500|18\.000/);

  const fileName = exportFileName(bogotaMs(2026, 12, 21, 10, 0));
  assert.equal(fileName, 'rencash-libre-avisos-2026-12-21.json');

  const json = exportNoticesJson(items);
  const parsed = parseNoticesImport(json);
  assert.equal(parsed.tooLarge, false);
  assert.equal(parsed.malformed, false);
  assert.equal(parsed.invalid, 0);
  assert.equal(parsed.items.length, 2);
  assert.equal(parsed.items.find((i) => i.id === 'a1')?.verified, true);
  assert.equal(parsed.items.find((i) => i.id === 'a2')?.verified, false);

  // Merge dedupes existing items
  const merged = mergeImportedNotices([items[0]], parsed.items);
  assert.equal(merged.added, 1);
  assert.equal(merged.skipped, 1);

  // Mixed valid and invalid rows
  const mixed = parseNoticesImport(JSON.stringify([items[0], { app: '' }, 'bad']));
  assert.equal(mixed.items.length, 1);
  assert.equal(mixed.invalid, 2);

  // Malformed JSON and oversized document
  assert.equal(parseNoticesImport('{not-json').malformed, true);
  assert.equal(parseNoticesImport('x'.repeat(MAX_IMPORT_BYTES + 1)).tooLarge, true);
});

test('per-account preferences codec sanitizes input and generates safe SecureStore keys', () => {
  assert.equal(librePrefsKey('abc123def'), 'rencash_libre_prefs_v1_abc123def');
  assert.equal(librePrefsKey('ab/cd:ef'), 'rencash_libre_prefs_v1_ab_cd_ef');

  assert.deepEqual(readLibrePrefs(null), DEFAULT_LIBRE_PREFS);
  assert.deepEqual(readLibrePrefs('{broken'), DEFAULT_LIBRE_PREFS);

  const validQr = buildBreBPayload({ key: '3001234567' });
  const parsed = readLibrePrefs(
    JSON.stringify({
      onboardingDone: true,
      listenerActivated: true,
      hideAmounts: true,
      schedule: { startHour: 25, endHour: 4 },
      breBPayload: validQr,
      requireBiometricForQr: false,
      showAllNotices: true,
      accounts: {
        bancolombia: { product: 'ahorro', marked: true },
        davivienda: { product: 'ahorro', marked: true }, // should be auto-cleared
      },
    }),
  );

  assert.equal(parsed.onboardingDone, true);
  assert.equal(parsed.listenerActivated, true);
  assert.equal(parsed.schedule.startHour, 0);
  assert.equal(parsed.schedule.endHour, 4);
  assert.equal(parsed.breBPayload, validQr);
  assert.equal(parsed.requireBiometricForQr, false);
  // Single exempt invariant preserved on read
  const markedCount = Object.values(parsed.accounts).filter((a) => a.marked).length;
  assert.equal(markedCount, 1);

  // Tampered stored QR is rejected safely
  assert.equal(readLibrePrefs(JSON.stringify({ breBPayload: '0002bad63040000' })).breBPayload, null);
});
