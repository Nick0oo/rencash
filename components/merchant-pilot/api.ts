export type Merchant = { id: string; role: 'admin' | 'seller'; name?: string };
export type Factus = {
  configured: boolean;
  connection: 'not_checked' | 'connected' | 'failed';
  webhook: 'unknown' | 'verified';
};
export type Collection = {
  id: string;
  amount: string;
  status: 'ready' | 'paid' | 'pending_verification';
  qr: string | null;
  expiresAt: string | null;
  note?: string | null;
  createdAt?: string | null;
};
export type HistoryItem = Omit<Collection, 'status' | 'qr'> & {
  status: Collection['status'] | 'expired';
  createdAt: string | null;
};
export type Attempt = { amount: string; requestId: string; note?: string };
type DailyReportPreference = { ownerPhone: string | null; dailyReport: boolean };
export type DailyReportStatus = DailyReportPreference & { verified: boolean; available: boolean };
type Registration = {
  activationCode?: string;
  email: string;
  password: string;
  merchantName: string;
  consent: 'ren-tech-v1';
} & (DailyReportPreference | { ownerPhone?: never; dailyReport?: never });
export type Period = 'today' | 'week' | 'month';
export type Summary = {
  period: Period;
  paidAmount: string;
  paidCount: number;
  openAmount: string;
  openCount: number;
  pendingCount: number;
  expiredCount: number;
  days: { date: string; amount: string; count: number }[];
};
const messages: Record<string, string> = {
  activation_required: 'Revisa tu código de activación y el correo autorizado por Rencash. Si el código venció, solicita otro por WhatsApp.',
  invalid_input: 'Revisa los datos ingresados.',
  unauthenticated: 'Tu sesión no es válida. Ingresa de nuevo.',
  forbidden: 'No tienes permiso para realizar esta acción.',
  not_found: 'No se encontró el recurso.',
  conflict: 'La solicitud está en conflicto. Revisa los datos.',
  unavailable: 'Servicio no disponible. Intenta de nuevo.',
};
const dailyReportPath = '/v1/merchant/daily-report';

export function createClient(origin: string | undefined, transport: typeof fetch = fetch) {
  let onUnauthorized: ((token: string) => Promise<void>) | undefined;
  async function request<T>(path: string, method: string, token?: string, body?: unknown): Promise<T> {
    let base: URL;
    try {
      base = new URL(origin || '');
      if (
        base.protocol !== 'https:' ||
        base.username ||
        base.password ||
        base.pathname !== '/' ||
        base.search ||
        base.hash
      )
        throw Error();
    } catch {
      throw new Error('Configura un origen HTTPS válido para la API antes de continuar.');
    }
    let response: Response;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 35000);
    try {
      response = await transport(`${base.origin}${path}`, {
        method,
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        redirect: 'error',
      });
    } catch {
      throw new Error('No se pudo contactar el servicio. Revisa tu conexión e intenta de nuevo.');
    } finally {
      clearTimeout(timer);
    }
    if (!response.ok) {
      const data = await response.json().catch(() => null);
      if (response.status === 401 && token && onUnauthorized) await onUnauthorized(token);
      const error = new Error(
        response.status === 429
          ? 'Demasiados intentos. Espera unos minutos y vuelve a intentar.'
          : messages[data?.error?.code] || 'La solicitud no pudo completarse. Intenta de nuevo.',
      );
      Object.assign(error, { status: response.status });
      throw error;
    }
    if (response.status === 204) return undefined as T;
    return response.json();
  }
  return {
    setUnauthorizedHandler: (handler?: (token: string) => Promise<void>) => {
      onUnauthorized = handler;
    },
    register: (body: Registration) =>
      request<{ merchantId: string; registry?: 'saved' | 'unavailable' }>('/v1/merchant/register', 'POST', undefined, body),
    getDailyReport: (token: string) => request<DailyReportStatus>(dailyReportPath, 'GET', token),
    putDailyReport: (token: string, body: DailyReportPreference) =>
      request<DailyReportStatus>(dailyReportPath, 'PUT', token, body),
    requestDailyReportCode: (token: string) => request<void>(`${dailyReportPath}/code`, 'POST', token),
    verifyDailyReportCode: (token: string, code: string) =>
      request<void>(`${dailyReportPath}/verify`, 'POST', token, { code }),
    summary: (token: string, period: Period) =>
      request<Summary>('/v1/merchant/summary?period=' + period, 'GET', token),
    history: (
      token: string,
      filters: { cursor?: string; status?: HistoryItem['status']; q?: string; period?: Period } = {},
    ) => {
      const query = new URLSearchParams();
      for (const [key, value] of Object.entries(filters)) if (value) query.set(key, value);
      return request<{ items: HistoryItem[]; nextCursor: string | null }>(
        '/v1/merchant/collections' + (query.toString() ? '?' + query.toString() : ''),
        'GET',
        token,
      );
    },
    signIn: (email: string, password: string, activationCode?: string) =>
      request<{ token: string; merchant: Merchant }>('/v1/merchant/session', 'POST', undefined, {
        email,
        password,
        ...(activationCode ? { activationCode } : {}),
      }),
    session: (token: string) => request<{ merchant: Merchant }>('/v1/merchant/session', 'GET', token),
    signOut: (token: string) => request<void>('/v1/merchant/session', 'DELETE', token),
    status: (token: string) => request<Factus>('/v1/merchant/factus', 'GET', token),
    credentials: (token: string, email: string, password: string) =>
      request<Factus>('/v1/merchant/factus/credentials', 'PUT', token, { email, password }),
    check: (token: string) => request<Factus>('/v1/merchant/factus/check', 'POST', token),
    webhook: (token: string) =>
      request<{ url: string; key: string }>('/v1/merchant/factus/webhook', 'POST', token),
    createCollection: (token: string, attempt: Attempt) =>
      request<Collection>('/v1/merchant/collections', 'POST', token, attempt),
    collection: (token: string, id: string) =>
      request<Collection>(`/v1/merchant/collections/${encodeURIComponent(id)}`, 'GET', token),
  };
}
