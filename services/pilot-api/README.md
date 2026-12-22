# Pilot identity runtime

`createPilotRuntime({ pool, secret, origin, allowLoopbackHttp })` returns a merchant port with `register`, `signIn`, `verifySession`, `revokeSession` and `memberships`. The caller owns the pool and must never mount a Better Auth handler.

Merchant session tokens have a distinct persisted audience prefix. Memberships query active grants and active merchants each time. Merchant sessions expire after eight hours and do not refresh. Failed post-mint admission attempts are deleted when possible and otherwise expire within that bound. The HTTP layer must still re-check membership on every private request, enforce exactly one membership for admission, and revoke on post-mint denial, including when the principal no longer has a membership. All port errors are sanitized. Do not log credentials, tokens or cookies.
