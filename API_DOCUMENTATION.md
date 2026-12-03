# API (Phase 1)

JSON over HTTP, same origin as the UI. Session cookie `cm_session` (HttpOnly, SameSite=Strict). Every POST/DELETE needs either a same-host `Origin` header or `X-Requested-With: codemind`, and `Content-Type: application/json` when sending a body (max 16 KB). Errors: `{"error":{"code","message"}}`.

| Method | Path | Auth | Notes |
|---|---|---|---|
| POST | /api/auth/register | no | `{email,password,passwordConfirm,displayName?}` -> 201 + cookie. Always Free/user. 409 `email_taken`, 400 validation, 429 rate limit |
| POST | /api/auth/login | no | `{email,password}` -> 200 + new cookie (old session revoked). 401 `invalid_credentials`, 403 suspended, 429 |
| POST | /api/auth/logout | yes | revokes current session |
| POST | /api/auth/logout-all | yes | revokes all sessions of the user |
| GET | /api/me | yes | `{user, quota}` |
| GET | /api/quota | yes | `{quota}` (plan, dailyLimit, usedToday, remainingToday, quotaDate, resetsAt, planExpired) |
| GET | /api/projects?limit&offset | yes | own projects, newest first, max 50 per page |
| POST | /api/projects | yes | `{name (1-80), description? (<=1000)}` -> 201 `{project, quota}`; 429 `quota_exceeded` |
| GET | /api/projects/:id | yes | 404 if not yours |
| DELETE | /api/projects/:id | yes | does not refund quota |

Quota error message (exact): `وصلت حد إنشاء المشاريع النهاردة، بيتجدد بكرة`.
