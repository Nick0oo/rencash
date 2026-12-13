import type { Principal } from './merchant-access.ts';
import type { createManagedAuth } from './managed-auth.ts';

type Auth = Pick<ReturnType<typeof createManagedAuth>, 'signIn' | 'verifyIdentity'>;
type Access = { memberships: Principal['memberships'] };

/** A provisional transport-neutral boundary; dependencies are supplied by the caller. */
export function createSessionService({ auth, loadAccess }: {
  auth: Auth;
  loadAccess: (userId: string) => Promise<Access | null>;
}) {
  async function resolvePrincipal(accessToken: string) {
    try {
      const identity = await auth.verifyIdentity(accessToken);
      if (identity?.status === 'unauthenticated') return { status: 'unauthenticated' } as const;
      if (identity?.status !== 'verified' || typeof identity.userId !== 'string' || !identity.userId.trim()) {
        return { status: 'unavailable' } as const;
      }
      const access = await loadAccess(identity.userId);
      if (access === null) return { status: 'unprovisioned' } as const;
      if (!access || !Array.isArray(access.memberships) ||
        !access.memberships.every((m) => m && typeof m.merchantId === 'string' && !!m.merchantId.trim() &&
          (m.role === 'seller' || m.role === 'admin') && typeof m.active === 'boolean')) {
        return { status: 'unavailable' } as const;
      }
      if (!access.memberships.some(({ active }) => active)) {
        return { status: 'unprovisioned' } as const;
      }
      const principal: Principal = {
        userId: identity.userId,
        memberships: access.memberships.map(({ merchantId, role, active }) => ({ merchantId, role, active })),
      };
      return { status: 'authenticated', principal } as const;
    } catch {
      return { status: 'unavailable' } as const;
    }
  }

  return {
    resolvePrincipal,
    async signIn(email: string, password: string) {
      try {
        const result = await auth.signIn(email, password);
        if (result?.status === 'invalid_credentials') return { status: 'invalid_credentials' } as const;
        if (result?.status !== 'signed_in' || typeof result.accessToken !== 'string' ||
          !result.accessToken || /[\s\x00-\x1f\x7f]/.test(result.accessToken) ||
          !Number.isSafeInteger(result.expiresIn) || result.expiresIn <= 0) return { status: 'unavailable' } as const;
        const resolved = await resolvePrincipal(result.accessToken);
        if (resolved.status !== 'authenticated') return resolved;
        return { status: 'signed_in', accessToken: result.accessToken, expiresIn: result.expiresIn, principal: resolved.principal } as const;
      } catch {
        return { status: 'unavailable' } as const;
      }
    },
  };
}
