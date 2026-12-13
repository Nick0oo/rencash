import type { canAccess, Principal } from './merchant-access.ts';

type Credentials = { email: string; password: string };
type Connection = 'not_checked' | 'connected' | 'failed';
type RecordValue = { version: string; secretRef: string; connection: Connection };
type Status = { configured: boolean; environment: 'sandbox'; connection: Connection; webhook: 'unknown' };

/** Ports are trusted server-side adapters; references and credentials must never leave them. */
export type FactusSettingsPorts = {
  access: typeof canAccess;
  repository: {
    read(merchantId: string): Promise<RecordValue | null>;
    // Atomic compare-and-swap; null means no existing record. Never commit on throw.
    replace(merchantId: string, expectedVersion: string | null, next: RecordValue): Promise<boolean>;
  };
  vault: {
    // Creates a new immutable merchant-scoped version; never overwrites an existing secret.
    put(merchantId: string, credentials: Credentials): Promise<string>;
    get(merchantId: string, ref: string): Promise<Credentials>;
  };
  // Returns only a fixed outcome, never a token or vendor response.
  provider: { authenticate(input: { environment: 'sandbox'; credentials: Credentials }): Promise<'authenticated' | 'failed'> };
};

const statusOf = (record: RecordValue | null): Status => ({
  configured: record !== null, environment: 'sandbox',
  connection: record?.connection ?? 'not_checked', webhook: 'unknown',
});

function authorize(access: FactusSettingsPorts['access'], principal: Principal | null, merchantId: string): void {
  // Keep settings-specific membership requirements even if team.manage expands later.
  if (typeof merchantId !== 'string' || !merchantId.trim() || principal === null ||
      !access(principal, { action: 'team.manage', merchantId })) throw new Error('Forbidden');
  const memberships = principal.memberships.filter((membership) => membership.merchantId === merchantId);
  if (memberships.length !== 1 || memberships[0].active !== true || memberships[0].role !== 'admin') {
    throw new Error('Forbidden');
  }
}

function validate(input: unknown): Credentials {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid credentials');
  const value = input as Record<string, unknown>;
  if (Object.keys(value).length !== 2 || typeof value.email !== 'string' ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.email) ||
      typeof value.password !== 'string' || !value.password.trim()) throw new Error('Invalid credentials');
  return { email: value.email, password: value.password };
}

export function createFactusSettingsService({ access, repository, vault, provider }: FactusSettingsPorts) {
  return {
    async status(principal: Principal | null, merchantId: string): Promise<Status> {
      authorize(access, principal, merchantId);
      try { return statusOf(await repository.read(merchantId)); }
      catch { throw new Error('Settings unavailable'); }
    },
    async replaceCredentials(principal: Principal | null, merchantId: string, input: unknown): Promise<Status> {
      authorize(access, principal, merchantId);
      const credentials = validate(input);
      try {
        const previous = await repository.read(merchantId);
        const secretRef = await vault.put(merchantId, credentials);
        const next: RecordValue = { version: globalThis.crypto.randomUUID(), secretRef, connection: 'not_checked' };
        if (!await repository.replace(merchantId, previous?.version ?? null, next)) throw new Error();
        return statusOf(next);
      } catch { throw new Error('Settings unavailable'); }
    },
    async checkConnection(principal: Principal | null, merchantId: string): Promise<Status> {
      authorize(access, principal, merchantId);
      try {
        const previous = await repository.read(merchantId);
        if (!previous) return statusOf(null);
        const credentials = await vault.get(merchantId, previous.secretRef);
        // A transport failure cannot tell us whether the saved credentials are valid.
        const outcome = await provider.authenticate({ environment: 'sandbox', credentials });
        const connection: Connection = outcome === 'authenticated' ? 'connected' : 'failed';
        const next: RecordValue = { ...previous, version: globalThis.crypto.randomUUID(), connection };
        if (!await repository.replace(merchantId, previous.version, next)) throw new Error();
        return statusOf(next);
      } catch { throw new Error('Settings unavailable'); }
    },
  };
}
