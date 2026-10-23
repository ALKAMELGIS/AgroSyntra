# Security model

- **Passwords**: Argon2id (`argon2-cffi` defaults), minimum 10 chars (owner CLI: 12).
- **Tokens**: 15-min HS256 access JWT (`typ=access`); 30-day opaque refresh tokens stored as SHA-256 hashes,
  rotated on every refresh; reuse of a rotated token revokes all of the user’s sessions. Password change and
  account disable revoke all refresh tokens. Mobile stores tokens in Keystore/Keychain.
- **Tenant isolation**: `org_id` on every tenant table; `X-Org-Id` validated against the caller’s membership on
  every request; lookups by ID use `get_owned()` which returns 404 for other tenants. Suspended orgs get 403.
- **RBAC**: permission checks on every mutating route (`require(Perm.…)`); role assignment limited by
  `ASSIGNABLE_BY`; last owner cannot be demoted/removed.
- **Owner panel**: `/admin/*` requires `is_superadmin`; every mutation writes `audit_logs` (actor, IP, payload).
  Owners cannot remove their own owner flag.
- **Rate limiting**: login (10/min per IP+email) and registration (5/min per IP).
- **Uploads**: size-capped, content-type allow-list for photos, storage keys are server-generated (no user paths),
  path traversal guarded in `storage.py`.
- **Payments**: card data never touches AgroSyntra (Stripe Checkout); webhooks require a valid Stripe signature;
  invoice settlement is idempotent.
- **HTTP**: CORS allow-list, `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, HSTS in production.
- **Secrets**: production refuses to boot with the default `JWT_SECRET`.

Known gaps (planned): email verification & password reset (needs SMTP), MFA/SSO, distributed rate limiting,
antivirus scanning of uploads.
