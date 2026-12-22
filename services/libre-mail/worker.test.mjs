import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import worker from './worker.mjs';
import {
  isAlignedBankDomain,
  matchBankDomain,
  parseBankCredit,
  parseCopAmountToken,
  parseEnabledBanks,
} from './banks.mjs';
import { createDohResolver } from './dkim.mjs';

async function loadDkimSigner() {
  try {
    const [{ dkimSign }] = await Promise.all([
      import('mailauth/lib/dkim/sign'),
      import('postal-mime'),
    ]);
    return dkimSign;
  } catch {
    return null;
  }
}

function createMemoryEnv(t, overrides = {}) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  const env = {
    ISSUER_SPKI: '',
    MAIL_DOMAIN: 'test.example',
    DIRECT_BANKS: '',
    DB: {
      prepare: sql => ({
        bind: (...args) => ({
          run: () => ({ meta: db.prepare(sql).run(...args) }),
          all: () => ({ results: db.prepare(sql).all(...args) }),
        }),
      }),
      batch: statements => statements.forEach(s => s.run()),
    },
    ...overrides,
  };
  const call = (token, method = 'GET', path = method === 'GET' ? 'notices' : 'device') =>
    worker.fetch(new Request('https://test.example/v1/' + path, {
      method,
      headers: { Authorization: 'Bearer ' + token },
    }), env);
  async function pair(char, now) {
    const code = char.repeat(64);
    db.prepare('INSERT INTO devices(invite,expires) VALUES (?,?)')
      .run(createHash('sha256').update(code).digest('hex'), now + 1000);
    const result = await call(code, 'POST');
    assert.equal(result.status, 201);
    assert.equal((await call(code, 'POST')).status, 403);
    return result.json();
  }
  const feed = async token => (await call(token)).json();
  return { db, env, call, pair, feed };
}

function toReadableStream(bytes) {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(bytes instanceof Uint8Array ? bytes : new TextEncoder().encode(bytes));
      controller.close();
    },
  });
}

test('pair, validate signed credits, isolate feeds, expire and revoke', async t => {
  const now = 1800000000000;
  t.mock.timers.enable({ apis: ['Date'], now });
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const { db, env, call, pair, feed } = createMemoryEnv(t, {
    ISSUER_SPKI: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
  });
  const a = await pair('a', now);
  const b = await pair('b', now);
  assert.equal((await call('a'.repeat(64))).status, 401);
  assert.equal((await call(a.token, 'GET', 'notices?after=-2')).status, 400);
  const record = 'v1 COP credit 12000 ' + now + ' ' + 'c'.repeat(32);
  function mail(value = record) {
    const signature = sign('sha256', Buffer.from('rencash-libre-mail\n' + a.address + '\n' + value),
      { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64');
    return {
      to: a.address,
      headers: new Headers({
        From: 'payments@test.example',
        'X-Rencash-Payment': value,
        'X-Rencash-Signature': signature,
      }),
    };
  }
  const fake = mail();
  fake.headers.delete('X-Rencash-Signature');
  await worker.email(fake, env);
  const edited = mail();
  edited.headers.set('X-Rencash-Payment', record.replace('12000', '90000'));
  await worker.email(edited, env);
  await worker.email({ ...mail(), to: b.address }, env);
  await worker.email(mail(record.replace('credit', 'debit')), env);
  await worker.email(mail(record.replace(String(now), String(now - 901000))), env);
  assert.deepEqual(await feed(a.token), []);
  assert.deepEqual(await feed(b.token), []);
  await worker.email(mail(), env);
  await worker.email(mail(), env);
  const rows = await feed(a.token);
  assert.equal(rows.length, 1);
  assert.match(rows[0].id, /^[a-f0-9]{64}$/);
  assert.deepEqual(rows[0], { seq: 1, id: rows[0].id, amount: 12000, at: now, app: null });
  assert.deepEqual(await (await call(a.token, 'GET', 'notices?after=1')).json(), []);
  assert.deepEqual(await feed(b.token), []);
  t.mock.timers.tick(86400001);
  assert.deepEqual(await feed(a.token), []);
  await worker.scheduled(null, env);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM notices').get().n, 0);
  await worker.email(mail(record.replace(String(now), String(Date.now()))), env);
  assert.equal((await feed(a.token)).length, 1);
  assert.equal((await call(a.token, 'DELETE')).status, 204);
  assert.equal((await call(a.token)).status, 401);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM notices').get().n, 0);
});

test('bank credit parser handles Colombian COP formats and rejects debits, OTPs, and ambiguity', () => {
  assert.deepEqual(parseEnabledBanks('bancolombia, nequi, unknown, bancolombia'), ['bancolombia', 'nequi']);
  assert.equal(parseCopAmountToken('$50,000'), 50000);
  assert.equal(parseCopAmountToken('$1.250.000,00'), 1250000);
  assert.equal(parseCopAmountToken('$ 45.000'), 45000);
  assert.equal(parseCopAmountToken('COP 80000.00'), 80000);
  assert.equal(parseCopAmountToken('$0'), null);
  assert.equal(parseCopAmountToken('$50.000,50'), null);
  assert.equal(parseCopAmountToken('$50,000.25'), null);

  const banco = matchBankDomain('an.notificacionesbancolombia.com', ['bancolombia', 'nequi']);
  assert.equal(banco?.id, 'bancolombia');
  assert.equal(isAlignedBankDomain('an.notificacionesbancolombia.com', 'notificacionesbancolombia.com', banco), true);
  assert.equal(isAlignedBankDomain('notificacionesbancolombia.com', 'attacker.example', banco), false);

  assert.equal(parseBankCredit({
    bankId: 'bancolombia',
    subject: 'Alertas y Notificaciones',
    text: 'Bancolombia le informa Recepcion transferencia de JUAN PEREZ por $50,000 en la cuenta *1234.',
  })?.amount, 50000);

  const bancoWithRef = parseBankCredit({
    bankId: 'bancolombia',
    subject: 'Bancolombia: Recibiste una transferencia',
    html: '<p>Bancolombia te informa que recibiste una transferencia de MARIA LOPEZ por <b>$125.000,00</b> en tu cuenta *5678. Referencia: REF98765</p>',
  });
  assert.equal(bancoWithRef?.amount, 125000);
  assert.equal(bancoWithRef?.reference, 'ref98765');

  const nequiCredit = parseBankCredit({
    bankId: 'nequi',
    subject: '¡Recibiste plata en tu Nequi!',
    text: '¡Recibiste $45.000 en tu Nequi! De: Juan Perez. Referencia: M12345678',
  });
  assert.equal(nequiCredit?.amount, 45000);
  assert.equal(nequiCredit?.reference, 'm12345678');

  assert.equal(parseBankCredit({
    bankId: 'nequi',
    subject: 'Te enviaron plata',
    html: '<div>Te enviaron <strong>$ 120.000,00</strong> a tu Nequi</div>',
  })?.amount, 120000);

  // Negative cases: debits, purchases, withdrawals, OTPs, ambiguous amounts
  assert.equal(parseBankCredit({
    bankId: 'bancolombia',
    subject: 'Alertas y Notificaciones',
    text: 'Bancolombia le informa Transferencia por $50,000 desde su cuenta *1234 a cuenta *5678.',
  }), null);
  assert.equal(parseBankCredit({
    bankId: 'bancolombia',
    subject: 'Alertas y Notificaciones',
    text: 'Bancolombia le informa Compra por $50,000 en COMERCIO.',
  }), null);
  assert.equal(parseBankCredit({
    bankId: 'bancolombia',
    subject: 'Clave dinamica',
    text: 'Tu clave dinamica es 123456. No la compartas.',
  }), null);
  assert.equal(parseBankCredit({
    bankId: 'bancolombia',
    subject: 'Alertas y Notificaciones',
    text: 'Recibiste una transferencia de $50.000. Tu saldo disponible es $200.000.',
  }), null);
  assert.equal(parseBankCredit({
    bankId: 'nequi',
    subject: 'Enviaste plata',
    text: 'Enviaste $45.000 desde tu Nequi a MARIA.',
  }), null);
  assert.equal(parseBankCredit({
    bankId: 'nequi',
    subject: 'Pagaste con Nequi',
    text: 'Pagaste $30.000 en TIENDA.',
  }), null);
  assert.equal(parseBankCredit({
    bankId: 'nequi',
    subject: 'Codigo de verificacion',
    text: 'Tu codigo de verificacion es 987654.',
  }), null);
});

test('DoH resolver parses quoted TXT chunks and maps NXDOMAIN errors', async () => {
  const resolver = createDohResolver(async url => {
    if (url.includes('sel1._domainkey.nequi.com.co')) {
      return new Response(JSON.stringify({
        Status: 0,
        Answer: [{ type: 16, data: '"v=DKIM1; k=rsa; " "p=QUJDRA=="' }],
      }), { status: 200, headers: { 'Content-Type': 'application/dns-json' } });
    }
    return new Response(JSON.stringify({ Status: 3 }), {
      status: 200,
      headers: { 'Content-Type': 'application/dns-json' },
    });
  });
  const records = await resolver('sel1._domainkey.nequi.com.co', 'TXT');
  assert.deepEqual(records, [['v=DKIM1; k=rsa; ', 'p=QUJDRA==']]);
  await assert.rejects(() => resolver('missing._domainkey.nequi.com.co', 'TXT'), { code: 'ENOTFOUND' });
});

test('unconfigured Worker refuses pairing and direct bank mode pairs without ISSUER_SPKI', async t => {
  const now = 1800000000000;
  t.mock.timers.enable({ apis: ['Date'], now });

  const unconfigured = createMemoryEnv(t, {
    MAIL_DOMAIN: 'alerts.example.invalid',
    ISSUER_SPKI: '',
    DIRECT_BANKS: 'bancolombia,nequi',
  });
  const code = 'f'.repeat(64);
  unconfigured.db.prepare('INSERT INTO devices(invite,expires) VALUES (?,?)')
    .run(createHash('sha256').update(code).digest('hex'), now + 1000);
  assert.equal((await unconfigured.call(code, 'POST')).status, 503);

  const directOnly = createMemoryEnv(t, {
    MAIL_DOMAIN: 'mail.rencash.test',
    ISSUER_SPKI: '',
    DIRECT_BANKS: 'bancolombia,nequi',
  });
  const device = await directOnly.pair('d', now);
  assert.match(device.address, /^[a-f0-9]{32}@mail\.rencash\.test$/);
});

test('direct bank forwarding verifies aligned DKIM and rejects forged, unaligned, tampered, stale, or debit emails', async t => {
  const dkimSign = await loadDkimSigner();
  if (!dkimSign) {
    t.skip('Install dependencies inside services/libre-mail to run cryptographic DKIM verification tests.');
    return;
  }

  const now = 1800000000000;
  t.mock.timers.enable({ apis: ['Date'], now });

  const makeKey = () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const pubB64 = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
    return { privPem, txt: `v=DKIM1; k=rsa; p=${pubB64}` };
  };

  const keys = {
    bancolombia: makeKey(),
    nequi: makeKey(),
    attacker: makeKey(),
  };

  const dnsRecords = new Map([
    ['s2026._domainkey.notificacionesbancolombia.com', [[keys.bancolombia.txt]]],
    ['n2026._domainkey.nequi.com.co', [[keys.nequi.txt]]],
    ['evil._domainkey.attacker.example', [[keys.attacker.txt]]],
  ]);

  const resolver = async (name, rrtype) => {
    assert.equal(String(rrtype).toUpperCase(), 'TXT');
    const entry = dnsRecords.get(name.toLowerCase());
    if (!entry) {
      const err = new Error('NXDOMAIN');
      err.code = 'ENOTFOUND';
      throw err;
    }
    return entry;
  };

  const { db, env, pair, feed } = createMemoryEnv(t, {
    MAIL_DOMAIN: 'alerts.test.example',
    DIRECT_BANKS: 'bancolombia,nequi',
    DKIM_RESOLVER: resolver,
  });

  const a = await pair('a', now);
  const b = await pair('b', now);

  async function buildSignedEmail({
    from,
    to = a.address,
    subject,
    date = new Date(now).toUTCString(),
    messageId = `<${Math.random().toString(16).slice(2)}@bank.test>`,
    contentType = 'text/plain; charset=utf-8',
    body,
    extraHeaders = [],
    signWith = null,
    maxBodyLength = null,
  }) {
    const rawHeaders = [
      `From: ${from}`,
      `To: merchant@gmail.com`,
      `Subject: ${subject}`,
      ...(date ? [`Date: ${date}`] : []),
      ...(messageId ? [`Message-ID: ${messageId}`] : []),
      'MIME-Version: 1.0',
      `Content-Type: ${contentType}`,
      ...extraHeaders,
    ].join('\r\n');
    const rawMessage = `${rawHeaders}\r\n\r\n${body}\r\n`;
    if (!signWith) return rawMessage;
    const signed = await dkimSign(rawMessage, {
      canonicalization: 'relaxed/relaxed',
      signatureData: [{
        signingDomain: signWith.domain,
        selector: signWith.selector,
        privateKey: signWith.privPem,
        algorithm: 'rsa-sha256',
        ...(maxBodyLength ? { maxBodyLength } : {}),
      }],
    });
    return signed.signatures + rawMessage;
  }

  // 1. Positive: valid DKIM-signed Bancolombia credit email
  const validBanco = await buildSignedEmail({
    from: 'Alertas Bancolombia <alertasynotificaciones@notificacionesbancolombia.com>',
    subject: 'Alertas y Notificaciones',
    messageId: '<bc-credit-001@notificacionesbancolombia.com>',
    body: 'Bancolombia le informa Recepcion transferencia de JUAN PEREZ por $50,000 en la cuenta *1234. Referencia: BC001234',
    signWith: { domain: 'notificacionesbancolombia.com', selector: 's2026', privPem: keys.bancolombia.privPem },
  });
  await worker.email({ to: a.address, headers: new Headers(), raw: toReadableStream(validBanco) }, env);
  // Duplicate delivery must deduplicate cleanly
  await worker.email({ to: a.address, headers: new Headers(), raw: toReadableStream(validBanco) }, env);

  // 2. Positive: valid DKIM-signed Bancolombia subdomain aligned with d=notificacionesbancolombia.com
  const validBancoSub = await buildSignedEmail({
    from: 'alertas@an.notificacionesbancolombia.com',
    subject: 'Recibiste una transferencia',
    messageId: '<bc-credit-002@an.notificacionesbancolombia.com>',
    body: 'Bancolombia te informa que recibiste una transferencia por $75.000,00 en tu cuenta *4321.',
    signWith: { domain: 'notificacionesbancolombia.com', selector: 's2026', privPem: keys.bancolombia.privPem },
  });
  await worker.email({ to: a.address, headers: new Headers(), raw: toReadableStream(validBancoSub) }, env);

  // 3. Positive: valid DKIM-signed multipart/HTML Nequi credit email
  const boundary = '----nequi-boundary-123';
  const validNequi = await buildSignedEmail({
    from: 'Nequi <notificaciones@nequi.com.co>',
    subject: 'Recibiste plata en tu Nequi',
    messageId: '<nq-credit-001@nequi.com.co>',
    contentType: `multipart/alternative; boundary="${boundary}"`,
    body: [
      `--${boundary}`,
      'Content-Type: text/html; charset=utf-8',
      '',
      '<html><body><h1>¡Recibiste $45.000 en tu Nequi!</h1><p>Referencia: NQ998877</p></body></html>',
      `--${boundary}--`,
    ].join('\r\n'),
    signWith: { domain: 'nequi.com.co', selector: 'n2026', privPem: keys.nequi.privPem },
  });
  await worker.email({ to: a.address, headers: new Headers(), raw: toReadableStream(validNequi) }, env);

  const accepted = await feed(a.token);
  assert.equal(accepted.length, 3);
  assert.deepEqual(accepted.map(r => r.amount), [50000, 75000, 45000]);
  assert.deepEqual(await feed(b.token), []);

  assert.deepEqual(accepted.map(r => r.app), ['Bancolombia', 'Bancolombia', 'Nequi']);
  for (const row of accepted) assert.deepEqual(Object.keys(row).sort(), ['amount', 'app', 'at', 'id', 'seq']);
  const columns = db.prepare('PRAGMA table_info(notices)').all().map(c => c.name);
  assert.deepEqual(columns, ['seq', 'mailbox', 'id', 'amount', 'at', 'app']);

  // --- NEGATIVE SECURITY TESTS (must all be rejected for device b) ---

  // N1. Spoofed From without DKIM
  const spoofedNoDkim = await buildSignedEmail({
    from: 'alertasynotificaciones@notificacionesbancolombia.com',
    subject: 'Alertas y Notificaciones',
    body: 'Bancolombia le informa Recepcion transferencia de ATACANTE por $900,000 en la cuenta *1234.',
  });
  await worker.email({ to: b.address, headers: new Headers(), raw: toReadableStream(spoofedNoDkim) }, env);

  // N2. Spoofed Authentication-Results header without valid DKIM
  const spoofedAuthResults = await buildSignedEmail({
    from: 'notificaciones@nequi.com.co',
    subject: 'Recibiste plata en tu Nequi',
    extraHeaders: ['Authentication-Results: mx.google.com; dkim=pass header.i=@nequi.com.co; spf=pass'],
    body: '¡Recibiste $800.000 en tu Nequi! Referencia: FAKE001',
  });
  await worker.email({ to: b.address, headers: new Headers(), raw: toReadableStream(spoofedAuthResults) }, env);

  // N3. Cryptographically valid DKIM from attacker.example (unaligned with From: notificacionesbancolombia.com)
  const unalignedDkim = await buildSignedEmail({
    from: 'alertasynotificaciones@notificacionesbancolombia.com',
    subject: 'Alertas y Notificaciones',
    body: 'Bancolombia le informa Recepcion transferencia por $700,000 en la cuenta *1234.',
    signWith: { domain: 'attacker.example', selector: 'evil', privPem: keys.attacker.privPem },
  });
  await worker.email({ to: b.address, headers: new Headers(), raw: toReadableStream(unalignedDkim) }, env);

  // N4. Tampered body after valid Bancolombia DKIM signing
  const tamperedBody = validBanco.replace('$50,000', '$950,000');
  await worker.email({ to: b.address, headers: new Headers(), raw: toReadableStream(tamperedBody) }, env);

  // N5. Tampered Subject after signing
  const tamperedSubject = validBanco.replace('Alertas y Notificaciones', 'Alertas Modificadas');
  await worker.email({ to: b.address, headers: new Headers(), raw: toReadableStream(tamperedSubject) }, env);

  // N6. DKIM l= body-length tag attack
  const limitedBodySigned = await buildSignedEmail({
    from: 'alertasynotificaciones@notificacionesbancolombia.com',
    subject: 'Alertas y Notificaciones',
    body: 'Bancolombia le informa Recepcion transferencia por $50,000 en la cuenta *1234.',
    signWith: { domain: 'notificacionesbancolombia.com', selector: 's2026', privPem: keys.bancolombia.privPem },
    maxBodyLength: 40,
  });
  assert.match(limitedBodySigned, /\bl=40;/);
  await worker.email({ to: b.address, headers: new Headers(), raw: toReadableStream(limitedBodySigned) }, env);

  // N7. Missing Date in h= signed headers (unsigned Date prepended after signing)
  const signedWithoutDate = await buildSignedEmail({
    from: 'notificaciones@nequi.com.co',
    subject: 'Recibiste plata en tu Nequi',
    date: null,
    body: '¡Recibiste $30.000 en tu Nequi!',
    signWith: { domain: 'nequi.com.co', selector: 'n2026', privPem: keys.nequi.privPem },
  });
  const unsignedDate = `Date: ${new Date(now).toUTCString()}\r\n` + signedWithoutDate;
  await worker.email({ to: b.address, headers: new Headers(), raw: toReadableStream(unsignedDate) }, env);

  // N8. Duplicate From header injection
  const duplicateFrom = await buildSignedEmail({
    from: 'alertasynotificaciones@notificacionesbancolombia.com',
    subject: 'Alertas y Notificaciones',
    extraHeaders: ['From: fake@attacker.example'],
    body: 'Bancolombia le informa Recepcion transferencia por $60,000 en la cuenta *1234.',
    signWith: { domain: 'notificacionesbancolombia.com', selector: 's2026', privPem: keys.bancolombia.privPem },
  });
  await worker.email({ to: b.address, headers: new Headers(), raw: toReadableStream(duplicateFrom) }, env);

  // N9. Stale / replayed bank email (Date 20 minutes before now)
  const staleBankEmail = await buildSignedEmail({
    from: 'alertasynotificaciones@notificacionesbancolombia.com',
    subject: 'Alertas y Notificaciones',
    date: new Date(now - 20 * 60 * 1000).toUTCString(),
    body: 'Bancolombia le informa Recepcion transferencia por $50,000 en la cuenta *1234.',
    signWith: { domain: 'notificacionesbancolombia.com', selector: 's2026', privPem: keys.bancolombia.privPem },
  });
  await worker.email({ to: b.address, headers: new Headers(), raw: toReadableStream(staleBankEmail) }, env);

  // N10. Valid DKIM-signed debit/outgoing emails from both banks
  const bancoDebit = await buildSignedEmail({
    from: 'alertasynotificaciones@notificacionesbancolombia.com',
    subject: 'Alertas y Notificaciones',
    body: 'Bancolombia le informa Compra por $50,000 en SUPERMERCADO.',
    signWith: { domain: 'notificacionesbancolombia.com', selector: 's2026', privPem: keys.bancolombia.privPem },
  });
  const nequiDebit = await buildSignedEmail({
    from: 'notificaciones@nequi.com.co',
    subject: 'Enviaste plata desde tu Nequi',
    body: 'Enviaste $45.000 desde tu Nequi.',
    signWith: { domain: 'nequi.com.co', selector: 'n2026', privPem: keys.nequi.privPem },
  });
  await worker.email({ to: b.address, headers: new Headers(), raw: toReadableStream(bancoDebit) }, env);
  await worker.email({ to: b.address, headers: new Headers(), raw: toReadableStream(nequiDebit) }, env);

  // N11. Invalid X-Rencash-Signature header fails closed (does not fall back to DKIM path)
  await worker.email({
    to: b.address,
    headers: new Headers({ 'X-Rencash-Payment': 'v1 COP credit 50000 ' + now + ' ' + 'e'.repeat(32), 'X-Rencash-Signature': 'bad' }),
    raw: toReadableStream(validBanco),
  }, env);

  // N12. Oversized raw email (> 512 KiB) is rejected
  const oversized = validBanco + 'A'.repeat(600 * 1024);
  await worker.email({ to: b.address, headers: new Headers(), raw: toReadableStream(oversized) }, env);

  // Device B must have received ZERO notices from all negative cases
  assert.deepEqual(await feed(b.token), []);
});

test('additive migration preserves existing notices without attributing a bank', () => {
  const db = new DatabaseSync(':memory:');
  db.exec("CREATE TABLE notices(id TEXT); INSERT INTO notices VALUES ('old')");
  db.exec(readFileSync(new URL('./add-app.sql', import.meta.url), 'utf8'));
  assert.equal(db.prepare("SELECT app FROM notices WHERE id='old'").get().app, null);
  assert.throws(() => db.exec("UPDATE notices SET app='sender@example.invalid'"), /CHECK/);
  db.close();
});
