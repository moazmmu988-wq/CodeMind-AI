# Security (Phase 1, as implemented)

Implemented and tested: scrypt password hashing (N=16384,r=8,p=1, random salt; Argon2id is not in Node's stdlib); session tokens 256-bit random, only SHA-256 stored; HttpOnly + SameSite=Strict cookie (`Secure` when `COOKIE_SECURE=true`); session rotation on login/register, revocation on logout, 7-day expiry; login rate limit (10 per 15 min per ip+email, 50 per ip) and registration limit (10/h per ip), stored in the DB; identical error and one password verification for unknown email vs wrong password; Origin / `X-Requested-With` check on state changing requests; JSON-only bodies with a size cap; parameterized SQL only; CSP `default-src 'self'` (no inline script/style), `X-Frame-Options: DENY`, `nosniff`; UI renders user text with `textContent`; per-user data isolation (404 for others' projects); audit log of auth and project events with no secrets; static file path traversal blocked; server listens on loopback by default.

Phase 2 additions, tested: ZIP import never writes unvalidated names (traversal, absolute, secrets, symlinks, encrypted, unsupported types are skipped and reported), declared sizes are not trusted (CRC and length verified, inflate bounded to 512KB per file), 5MB archive/project and 1000-entry limits; file store refuses paths outside the project directory; preview runs in a sandboxed iframe (no allow-same-origin) served with `sandbox allow-scripts` CSP, `default-src 'none'` plus `'self'` for scripts/styles/images, so previewed code cannot read the app cookie or DOM or call the API (checked in real Chrome: `document.cookie` and `parent.document` blocked, `fetch('/api/me')` blocked by CORS); preview tokens are 192-bit, stored hashed, expire in 1 hour, and die with the project. Teams data is per user.

Known limits, stated plainly:
- Preview code can still make requests to its own preview URL and run any JavaScript inside the sandbox (CPU use, alert loops). Only open ZIPs you trust.
- Anyone holding a live preview URL can view that project's files for up to an hour.
- **No email verification** (product decision). Anyone can register any email address, and registering an existing email reveals that it exists (409). Email enumeration is therefore possible. Do not treat `email` as proven ownership.
- No password reset yet (needs email delivery).
- No CAPTCHA/bot protection beyond the per-IP limit. Behind a reverse proxy all users share the proxy IP; there is no trusted-proxy header handling yet.
- Over plain HTTP on a LAN, traffic and cookies are unencrypted. Use HTTPS and set `COOKIE_SECURE=true` before exposing it.
- No security review or penetration test has been done. Not production-ready.

## Phase 3
Keys only in `data/secrets.json` (600, gitignored), never logged, UI shows last 4. Runner sandbox: `node --permission` limited to a temp dir, stripped env, no child processes; network is NOT blocked. Browser behavior is not verified.
