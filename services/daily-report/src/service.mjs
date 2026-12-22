import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';

const fail = code => { throw Object.assign(new Error(code), { code }); };
const phoneOK = value => typeof value === 'string' && /^\+573\d{9}$/.test(value);
const fields = ({ ownerPhone, dailyReport, verified, codeHash, codeExpires, attempts, sentAt }) =>
  ({ ownerPhone, dailyReport, verified, codeHash, codeExpires, attempts, sentAt });
const clearCode = { codeHash: null, codeExpires: 0, attempts: 0 };
const OTP_TTL = 10 * 60_000;
const OTP_COOLDOWN = 60_000;
const MAX_ATTEMPTS = 5;
const BATCH = 100;

export function createDailyReportService({ store, env = {}, transport = fetch, now = Date.now, templatesApproved = async () => true }) {
  const configured = () => typeof env.KAPSO_API_KEY === 'string' && !!env.KAPSO_API_KEY.trim()
    && /^\d+$/.test(env.KAPSO_PHONE_NUMBER_ID || '')
    && /^[a-z0-9_]+$/.test(env.KAPSO_OTP_TEMPLATE || '')
    && /^[a-z0-9_]+$/.test(env.KAPSO_REPORT_TEMPLATE || '')
    && /^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(env.KAPSO_LANGUAGE || '')
    && /^[a-f\d]{64}$/i.test(env.VAULT_KEY_HEX || '');
  const available = async () => {
    try { return configured() && await templatesApproved() === true; } catch { return false; }
  };
  const status = async s => ({ ownerPhone: s.ownerPhone, dailyReport: s.dailyReport, verified: s.verified, available: await available() });
  const hash = (merchantId, phone, code) => createHmac('sha256', Buffer.from(env.VAULT_KEY_HEX, 'hex'))
    .update(JSON.stringify(['rencash-daily-report-otp-v1', merchantId, phone, code])).digest('hex');
  const write = (id, state, next) => store.write(id, state.version, fields(next));
  const send = async (phone, template, components) => {
    const response = await transport(`https://api.kapso.ai/meta/whatsapp/v24.0/${env.KAPSO_PHONE_NUMBER_ID}/messages`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
      headers: { 'content-type': 'application/json', 'X-API-Key': env.KAPSO_API_KEY },
      body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: phone.slice(1), type: 'template',
        template: { name: template, language: { code: env.KAPSO_LANGUAGE }, components } }),
    });
    if (!response.ok) fail('unavailable');
    // An HTTP success is accepted by the provider, not proof of delivery.
  };

  async function getDailyReport(id) { return status(await store.read(id)); }

  async function putDailyReport(id, input) {
    if (!input || Object.keys(input).length !== 2 || !(input.ownerPhone === null || phoneOK(input.ownerPhone))
      || typeof input.dailyReport !== 'boolean' || (input.dailyReport && !input.ownerPhone)) fail('invalid_input');
    for (let i = 0; i < 8; i++) {
      const state = await store.read(id);
      const changed = state.ownerPhone !== input.ownerPhone;
      const next = { ...state, ...input, ...(changed ? { verified: false, ...clearCode, sentAt: 0 } : {}),
        ...(!input.dailyReport ? clearCode : {}) };
      if (await write(id, state, next)) return status(next);
    }
    fail('conflict');
  }

  async function requestDailyReportCode(id) {
    if (!await available()) fail('unavailable');
    const state = await store.read(id);
    if (!state.ownerPhone || !state.dailyReport || state.verified) fail('conflict');
    const time = now();
    if (state.sentAt && time - state.sentAt < OTP_COOLDOWN) fail('rate_limited');
    if (!await store.limit(state.ownerPhone, time)) fail('rate_limited');
    const code = String(randomInt(1_000_000)).padStart(6, '0');
    const next = { ...state, codeHash: hash(id, state.ownerPhone, code), codeExpires: time + OTP_TTL, attempts: 0, sentAt: time };
    if (!await write(id, state, next)) fail('conflict');
    try {
      await send(state.ownerPhone, env.KAPSO_OTP_TEMPLATE, [
        { type: 'body', parameters: [{ type: 'text', text: code }] },
        { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: code }] },
      ]);
    } catch { fail('unavailable'); }
  }

  async function verifyDailyReportCode(id, code) {
    if (typeof code !== 'string' || !/^\d{6}$/.test(code)) fail('invalid_input');
    if (!configured()) fail('unavailable');
    for (let i = 0; i < 8; i++) {
      const state = await store.read(id);
      if (!state.dailyReport || !state.ownerPhone || state.verified || !state.codeHash || state.codeExpires <= now() || state.attempts >= MAX_ATTEMPTS) fail('conflict');
      const actual = Buffer.from(hash(id, state.ownerPhone, code), 'hex');
      const expected = /^[a-f\d]{64}$/i.test(state.codeHash) ? Buffer.from(state.codeHash, 'hex') : Buffer.alloc(32);
      const valid = timingSafeEqual(actual, expected);
      const next = valid ? { ...state, verified: true, ...clearCode } : { ...state, attempts: state.attempts + 1 };
      if (!await write(id, state, next)) continue;
      if (!valid) fail('invalid_input');
      return;
    }
    fail('conflict');
  }

  async function sendDue() {
    if (!configured()) fail('unavailable');
    // Colombia is UTC-05:00; subtract one further day to select yesterday.
    const day = new Date(now() - 5 * 3_600_000 - 86_400_000).toISOString().slice(0, 10);
    if (!await available()) return { day, sent: 0, review: 0 };
    const seen = new Set();
    let sent = 0; let review = 0;
    for (;;) {
      const rows = await store.due(day, BATCH);
      if (!Array.isArray(rows)) fail('unavailable');
      let fresh = 0;
      for (const row of rows) {
        if (!row || typeof row.merchantId !== 'string' || !row.merchantId || !phoneOK(row.ownerPhone)
          || !Number.isSafeInteger(row.count) || row.count < 0 || typeof row.amount !== 'string'
          || !/^(?:0|[1-9]\d*)\.\d{2}$/.test(row.amount)) fail('unavailable');
        if (seen.has(row.merchantId)) continue;
        seen.add(row.merchantId); fresh++;
        if (!await store.claim(row.merchantId, day, row.ownerPhone)) continue;
        let outcome = 'review';
        try {
          await send(row.ownerPhone, env.KAPSO_REPORT_TEMPLATE, [{ type: 'body', parameters: [
            { type: 'text', text: day }, { type: 'text', text: String(row.count) }, { type: 'text', text: row.amount },
          ] }]);
          outcome = 'sent';
        } catch { /* A failed or ambiguous send must be reviewed, never automatically retried. */ }
        await store.finish(row.merchantId, day, outcome);
        if (outcome === 'sent') sent++; else review++;
      }
      if (rows.length < BATCH || fresh === 0) break;
    }
    return { day, sent, review };
  }
  return { getDailyReport, putDailyReport, requestDailyReportCode, verifyDailyReportCode, sendDue };
}
