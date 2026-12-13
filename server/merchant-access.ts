export type Principal = {
  userId: string;
  memberships: readonly {
    merchantId: string;
    role: 'seller' | 'admin';
    active: boolean;
  }[];
};

export type AccessRequest =
  | {
      action: 'collection.read';
      merchantId: string;
      collection: { merchantId: string; sellerId: string };
    }
  | {
      action: 'collection.create' | 'team.manage' | 'reports.read' | 'billing.read';
      merchantId: string;
    };

/** Accepts only a server-verified principal and server-loaded collection ownership. */
export function canAccess(principal: Principal | null, request: AccessRequest): boolean {
  if (principal === null) return false;

  const memberships = principal.memberships.filter(({ merchantId }) => merchantId === request.merchantId);
  if (memberships.length !== 1 || memberships[0].active !== true) return false;
  const { role } = memberships[0];

  switch (request.action) {
    case 'collection.create':
      return role === 'seller' || role === 'admin';
    case 'collection.read':
      return request.collection?.merchantId === request.merchantId &&
        (role === 'admin' || (role === 'seller' && request.collection.sellerId === principal.userId));
    case 'team.manage':
    case 'reports.read':
    case 'billing.read':
      return role === 'admin';
    default:
      return false;
  }
}
