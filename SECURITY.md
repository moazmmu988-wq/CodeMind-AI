# Security (Phase 1, as implemented)

Implemented and tested: scrypt password hashing (N=16384,r=8,p=1, random salt; Argon2id is not in Node's stdlib); session tokens 256-bit random, only SHA-256 stored; HttpOnly + SameSite=Strict cookie (`Secure` when `COOKIE_SECURE=true`); session rotation on login/register, revocation on logout, 7-day expiry; login rate limit (10 per 15 min per ip+email, 50 per ip) and registration limit (10/h per ip), stored in the DB; identical error and one password verification for unknown email vs wrong password; Origin / `X-Requested-With` check on state changing requests; JSON-only bodies with a size cap; parameterized SQL only; CSP `default-src 'self'` (no inline script/style), `X-Frame-Options: DENY`, `nosniff`; UI renders user text with `textContent`; per-user data isolation (404 for others' projects); audit log of auth and project events with no secrets; static file path traversal blocked; server listens on loopback by default.

Known limits, stated plainly:
- **No email verification** (product decision). Anyone can register any email address, and registering an existing email reveals that it exists (409). Email enumeration is therefore possible. Do not treat `email` as proven ownership.
- No password reset yet (needs email delivery).
- No CAPTCHA/bot protection beyond the per-IP limit. Behind a reverse proxy all users share the proxy IP; there is no trusted-proxy header handling yet.
- Over plain HTTP on a LAN, traffic and cookies are unencrypted. Use HTTPS and set `COOKIE_SECURE=true` before exposing it.
- No security review or penetration test has been done. Not production-ready.
