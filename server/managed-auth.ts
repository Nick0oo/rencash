type Unavailable = { status: 'unavailable' };
type SignInResult =
  | { status: 'signed_in'; accessToken: string; expiresIn: number }
  | { status: 'invalid_credentials' }
  | Unavailable;
type IdentityResult =
  | { status: 'verified'; userId: string }
  | { status: 'unauthenticated' }
  | Unavailable;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isToken(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && !/[\s\x00-\x1f\x7f]/.test(value);
}

/** This adapter does not decide merchant roles or persist any credential. */
export function createManagedAuth({ origin, publishableKey, transport = fetch }: {
  origin: string;
  publishableKey: string;
  transport?: typeof fetch;
}) {
  const url = new URL(origin);
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Managed Auth requires an HTTPS project origin.');
  }
  if (!isToken(publishableKey)) throw new Error('Managed Auth requires a publishable key.');

  async function request(path: string, method: string, headers: Record<string, string>, body?: string) {
    try {
      const response = await transport(new URL(path, url), {
        method,
        headers: { Accept: 'application/json', apikey: publishableKey, ...headers },
        body,
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(8_000),
      });
      const data: unknown = await response.json().catch(() => null);
      return { status: response.status, ok: response.ok, data: isObject(data) ? data : null };
    } catch {
      return null;
    }
  }

  return {
    async signIn(email: string, password: string): Promise<SignInResult> {
      const result = await request('/auth/v1/token?grant_type=password', 'POST',
        { 'Content-Type': 'application/json' }, JSON.stringify({ email: email.trim(), password }));
      const errorCode = result?.data?.error_code;
      if (result?.status === 400 && (errorCode === 'invalid_credentials' || errorCode === 'email_not_confirmed')) {
        return { status: 'invalid_credentials' };
      }
      const data = result?.data;
      if (!result?.ok || !data || data.token_type !== 'bearer' || !isToken(data.access_token) ||
        typeof data.expires_in !== 'number' || !Number.isSafeInteger(data.expires_in) || data.expires_in <= 0) {
        return { status: 'unavailable' };
      }
      return { status: 'signed_in', accessToken: data.access_token, expiresIn: data.expires_in };
    },

    async verifyIdentity(accessToken: string): Promise<IdentityResult> {
      if (!isToken(accessToken)) return { status: 'unauthenticated' };
      const result = await request('/auth/v1/user', 'GET', { Authorization: `Bearer ${accessToken}` });
      if (result?.status === 401 || result?.status === 403) return { status: 'unauthenticated' };
      const userId = result?.data?.id;
      if (!result?.ok || typeof userId !== 'string' || !userId.trim()) return { status: 'unavailable' };
      return { status: 'verified', userId };
    },
  };
}
