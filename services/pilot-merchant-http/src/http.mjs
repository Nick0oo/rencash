const errors = { invalid_input: 400, unauthenticated: 401, forbidden: 403, activation_required: 403, not_found: 404, conflict: 409, rate_limited: 429, unavailable: 503 };
const fail = (code) => { throw Object.assign(new Error(code), { code }); };
const text = (value) => typeof value === 'string' && value.length > 0;
const money = (value) => typeof value === 'string' && /^(?:0|[1-9]\d*)\.\d{2}$/.test(value);
const count = (value) => Number.isSafeInteger(value) && value >= 0;
const periodDays = { today: 1, week: 7, month: 30 };
const response = (status, value) => new Response(status === 204 ? null : JSON.stringify(value), { status, headers: { 'cache-control': 'no-store', ...(status === 204 ? {} : { 'content-type': 'application/json; charset=utf-8' }), ...(status === 429 ? { 'retry-after': '3' } : {}) } });
const requirePort = (ports, name) => typeof ports[name] === 'function' ? ports[name] : fail('unavailable');

async function bodyJson(request) {
  if (!/^application\/json(?:\s*;\s*charset\s*=\s*"?utf-8"?)?\s*$/i.test(request.headers.get('content-type') || '') || !/^(?:identity)?$/i.test(request.headers.get('content-encoding') || '')) fail('invalid_input');
  const reader = request.body?.getReader();
  if (!reader) fail('invalid_input');
  const chunks = []; let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 16384) { await reader.cancel().catch(() => {}); fail('invalid_input'); }
      chunks.push(value);
    }
    const data = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.byteLength; }
    const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data));
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail('invalid_input');
    return value;
  } catch { fail('invalid_input'); }
}
function fields(input, names) {
  const out = {};
  for (const name of names) { if (!text(input[name])) fail('invalid_input'); out[name] = input[name]; }
  return out;
}
function dailyReportInput(input) {
  if (Object.keys(input).length !== 2 || !(input.ownerPhone === null || (typeof input.ownerPhone === 'string' && /^\+573\d{9}$/.test(input.ownerPhone))) || typeof input.dailyReport !== 'boolean' || (input.dailyReport && input.ownerPhone === null)) fail('invalid_input');
  return { ownerPhone: input.ownerPhone, dailyReport: input.dailyReport };
}
function dailyReportStatus(value) {
  if (!value || !(value.ownerPhone === null || (typeof value.ownerPhone === 'string' && /^\+573\d{9}$/.test(value.ownerPhone))) || typeof value.dailyReport !== 'boolean' || typeof value.verified !== 'boolean' || typeof value.available !== 'boolean' || (value.verified && value.ownerPhone === null)) fail('unavailable');
  return { ownerPhone: value.ownerPhone, dailyReport: value.dailyReport, verified: value.verified, available: value.available };
}
function status(value) {
  if (!value || typeof value.configured !== 'boolean' || !['not_checked', 'connected', 'failed'].includes(value.connection) || !['unknown', 'verified'].includes(value.webhook)) fail('unavailable');
  return { configured: value.configured, connection: value.connection, webhook: value.webhook };
}
function collection(value) {
  if (!value || !text(value.id) || !text(value.amount) || !['ready', 'paid', 'pending_verification'].includes(value.status) || !(value.qr === null || (typeof value.qr === 'string' && value.qr.startsWith('data:image/png;base64,'))) || !(value.expiresAt === null || typeof value.expiresAt === 'string')) fail('unavailable');
  return { id: value.id, amount: value.amount, status: value.status, qr: value.qr, expiresAt: value.expiresAt };
}
function collectionMetadata(value) {
  if (!(value?.createdAt === null || text(value?.createdAt)) || !(value.note === null || typeof value.note === 'string')) fail('unavailable');
  return { createdAt: value.createdAt, note: value.note };
}
function collectionPage(value) {
  if (!Array.isArray(value?.items) || !(value.nextCursor === null || text(value.nextCursor))) fail('unavailable');
  const items = value.items.map(item => {
    if (!item || !text(item.id) || !text(item.amount) || !['ready', 'paid', 'pending_verification', 'expired'].includes(item.status) || !(item.expiresAt === null || text(item.expiresAt))) fail('unavailable');
    return { id: item.id, amount: item.amount, status: item.status, expiresAt: item.expiresAt, ...collectionMetadata(item) };
  });
  return { items, nextCursor: value.nextCursor };
}
function collectionPeriod(searchParams, required = false) {
  const values = searchParams.getAll('period');
  if (!required && values.length === 0) return undefined;
  if (values.length !== 1 || !Object.hasOwn(periodDays, values[0])) fail('invalid_input');
  return values[0];
}
function collectionSummary(value, period) {
  if (!value || value.period !== period) fail('unavailable');
  const { paidAmount, paidCount, openAmount, openCount, pendingCount, expiredCount, days } = value;
  if (!money(paidAmount) || !money(openAmount) || ![paidCount, openCount, pendingCount, expiredCount].every(count) || !Array.isArray(days) || days.length !== periodDays[period]) fail('unavailable');
  const daily = days.map(day => {
    if (typeof day?.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day.date) || !money(day.amount) || !count(day.count)) fail('unavailable');
    return { date: day.date, amount: day.amount, count: day.count };
  });
  return { period, paidAmount, paidCount, openAmount, openCount, pendingCount, expiredCount, days: daily };
}

export async function registerCommunityEmail(email, transport = fetch) {
  const response = await transport('https://rencash.nico-salas2205.workers.dev/community/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, consent: 'ren-tech-v1' }),
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  });
  if (response.status !== 204) throw Error('Registry unavailable');
}

export function createMerchantHttp({ origin, allowInsecureLoopback = false, ports = {}, registerEmail = registerCommunityEmail, authorizeRegistration } = {}) {
  let parsed;
  try { parsed = new URL(origin); } catch { throw new TypeError('Invalid configured origin'); }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
  if (origin !== parsed.origin || parsed.username || parsed.password || !(parsed.protocol === 'https:' || (parsed.protocol === 'http:' && allowInsecureLoopback === true && loopback))) throw new TypeError('Invalid configured origin');
  return async function handle(request) {
    try {
      const { pathname: path, searchParams } = new URL(request.url); const method = request.method;
      if (path === '/v1/merchant/register' && method === 'POST') {
        const payload = await bodyJson(request);
        // Older clients have no privacy notice. Never infer authorization from signup.
        const accepted = payload.consent === 'ren-tech-v1';
        const withReport = Object.hasOwn(payload, 'ownerPhone') || Object.hasOwn(payload, 'dailyReport');
        if (authorizeRegistration) {
          if (!await authorizeRegistration(payload.email, payload.activationCode)) fail('activation_required');
          if (!accepted || !withReport || !payload.ownerPhone) fail('invalid_input');
          delete payload.activationCode;
        }
        if (Object.keys(payload).length !== (accepted ? 4 : 3) + (withReport ? 2 : 0)) fail('invalid_input');
        const input = fields(payload, ['email', 'password', 'merchantName']);
        // A single port must create both records atomically; never silently drop
        // the preference or create an account before discovering it is unavailable.
        const result = withReport
          ? await requirePort(ports, 'registerWithDailyReport')({ ...input, ...dailyReportInput({ ownerPhone: payload.ownerPhone, dailyReport: payload.dailyReport }) })
          : await requirePort(ports, 'register')(input);
        if (!text(result?.merchantId)) fail('unavailable');
        const receipt = { merchantId: result.merchantId };
        if (accepted) {
          try {
            await registerEmail(input.email.trim().toLowerCase());
            receipt.registry = 'saved';
          } catch {
            // The merchant exists already. Retrying account creation would cause a conflict.
            receipt.registry = 'unavailable';
          }
        }
        return response(201, receipt);
      }
      if (path === '/v1/merchant/session' && method === 'POST') {
          const credentials = await bodyJson(request);
          const input = fields(credentials, ['email', 'password']);
          if (authorizeRegistration && Object.hasOwn(credentials, 'activationCode')) input.activationCode = credentials.activationCode;
        const result = await requirePort(ports, 'signIn')(input);
        if (!result) fail('unauthenticated');
        if (!text(result.token) || !text(result.userId)) fail('unavailable');
        const merchant = await membership(ports, result.userId);
        return response(200, { token: result.token, merchant });
      }
      const isSession = path === '/v1/merchant/session' && ['GET', 'DELETE'].includes(method);
      const isStatus = path === '/v1/merchant/factus' && method === 'GET';
      const isCredentials = path === '/v1/merchant/factus/credentials' && method === 'PUT';
      const isCheck = path === '/v1/merchant/factus/check' && method === 'POST';
      const isWebhook = path === '/v1/merchant/factus/webhook' && method === 'POST';
      const isCreate = path === '/v1/merchant/collections' && method === 'POST';
      const isHistory = path === '/v1/merchant/collections' && method === 'GET';
      const isSummary = path === '/v1/merchant/summary' && method === 'GET';
      const isDailyReport = path === '/v1/merchant/daily-report' && ['GET', 'PUT'].includes(method);
      const isDailyReportCode = path === '/v1/merchant/daily-report/code' && method === 'POST';
      const isDailyReportVerify = path === '/v1/merchant/daily-report/verify' && method === 'POST';
      const match = method === 'GET' && /^\/v1\/merchant\/collections\/([^/]+)$/.exec(path);
      if (!(isSession || isStatus || isCredentials || isCheck || isWebhook || isCreate || isHistory || isSummary || isDailyReport || isDailyReportCode || isDailyReportVerify || match)) fail('not_found');
      const auth = /^Bearer ([^\s]+)$/i.exec(request.headers.get('authorization') || '');
      if (!auth) fail('unauthenticated');
      const identity = await requirePort(ports, 'verifySession')(auth[1]);
      if (!identity) fail('unauthenticated');
      if (!text(identity.userId)) fail('unavailable');
      const merchant = await membership(ports, identity.userId);
      if (isSession) {
        if (method === 'DELETE') { await requirePort(ports, 'revokeSession')(auth[1]); return response(204); }
        return response(200, { merchant });
      }
      if ((isStatus || isCredentials || isCheck || isWebhook || isDailyReport || isDailyReportCode || isDailyReportVerify) && merchant.role !== 'admin') fail('forbidden');
      if (isDailyReport) {
        const result = method === 'GET'
          ? await requirePort(ports, 'getDailyReport')(merchant.id)
          : await requirePort(ports, 'putDailyReport')(merchant.id, dailyReportInput(await bodyJson(request)));
        return response(200, dailyReportStatus(result));
      }
      if (isDailyReportCode) {
        if (request.body !== null) fail('invalid_input');
        await requirePort(ports, 'requestDailyReportCode')(merchant.id);
        return response(204);
      }
      if (isDailyReportVerify) {
        const input = await bodyJson(request);
        if (Object.keys(input).length !== 1 || typeof input.code !== 'string' || !/^\d{6}$/.test(input.code)) fail('invalid_input');
        await requirePort(ports, 'verifyDailyReportCode')(merchant.id, input.code);
        return response(204);
      }
      if (isStatus) return response(200, status(await requirePort(ports, 'factusStatus')(merchant.id, identity.userId)));
      if (isCredentials) return response(200, status(await requirePort(ports, 'saveCredentials')(merchant.id, fields(await bodyJson(request), ['email', 'password']), identity.userId)));
      if (isCheck) return response(200, status(await requirePort(ports, 'checkFactus')(merchant.id, identity.userId)));
      if (isWebhook) {
        const result = await requirePort(ports, 'issueWebhook')(merchant.id);
        if (!text(result?.url) || !text(result?.key)) fail('unavailable');
        return response(200, { url: result.url, key: result.key });
      }
      if (isCreate) {
        const body = await bodyJson(request);
        const input = fields(body, ['amount', 'requestId']);
        if (!/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(input.amount) || !/[1-9]/.test(input.amount) || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.requestId)) fail('invalid_input');
        if (Object.hasOwn(body, 'note')) {
          if (body.note !== null && typeof body.note !== 'string') fail('invalid_input');
          input.note = body.note;
        }
        const result = await requirePort(ports, 'createCollection')(merchant.id, input);
        if (typeof result?.created !== 'boolean') fail('unavailable');
        return response(result.created ? 201 : 200, collection(result.collection));
      }
      if (isSummary) {
        const period = collectionPeriod(searchParams, true);
        const result = await requirePort(ports, 'summarizeCollections')(merchant.id, period);
        return response(200, collectionSummary(result, period));
      }
      if (isHistory) {
        const filters = {};
        for (const name of ['cursor', 'status', 'q']) {
          const values = searchParams.getAll(name);
          if (values.length > 1) fail('invalid_input');
          if (values.length) filters[name] = values[0];
        }
        const period = collectionPeriod(searchParams);
        if (period !== undefined) filters.period = period;
        return response(200, collectionPage(await requirePort(ports, 'listCollections')(merchant.id, filters)));
      }
      let id; try { id = decodeURIComponent(match[1]); } catch { fail('invalid_input'); }
      if (!id || id.includes('/')) fail('invalid_input');
      const result = await requirePort(ports, 'getCollection')(merchant.id, id);
      if (!result) fail('not_found');
      return response(200, { ...collection(result), ...collectionMetadata(result) });
    } catch (error) {
      const code = Object.hasOwn(errors, error?.code) ? error.code : 'unavailable';
      return response(errors[code], { error: { code } });
    }
  };
}
async function membership(ports, userId) {
  const grants = await requirePort(ports, 'memberships')(userId);
  if (!Array.isArray(grants)) fail('unavailable');
  if (grants.length !== 1 || !text(grants[0]?.id) || !['admin', 'seller'].includes(grants[0]?.role)) fail('forbidden');
  const { id, role, name } = grants[0];
  return { id, role, ...(text(name) ? { name } : {}) };
}
