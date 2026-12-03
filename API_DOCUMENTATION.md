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

## Phase 2
| Method | Path | Notes |
|---|---|---|
| GET | /api/projects/:id/files | list `{path,size,language}` |
| GET | /api/projects/:id/files?path=P | `{content}` for text, `{binary:true}` for images/fonts |
| PUT | /api/projects/:id/files | `{path,content}` text files only, max 512KB, project max 5MB / 300 files |
| DELETE | /api/projects/:id/files?path=P | |
| POST | /api/projects/:id/upload | body = raw ZIP (`Content-Type: application/zip`, max 5MB) -> `{added[], skipped[{path,reason}]}` |
| POST | /api/projects/:id/preview | -> `{url:"/p/<token>/", expiresAt}`; GET that URL needs no cookie, valid 1 hour |
| GET | /api/teams | `{teams:[{id,name,agents:[{name,role,state,task,since}]}]}` state: idle/working/done/failed |
| POST | /api/teams | `{name}` (max 5 teams) |
| GET | /api/teams/stream | Server-Sent Events, event `teams` with the same payload, sent on change |

Allowed file types: html htm css js mjs json txt md svg xml ts tsx jsx csv webmanifest (editable); png jpg jpeg gif webp ico woff woff2 ttf mp3 ogg wav (upload only). Rejected: `.env`, keys (`*.pem`, `id_rsa`...), `.git/`, `node_modules/`, `..`, absolute and backslash paths.

## AI (Phase 3)
GET /api/settings/ai; POST /api/settings/ai/keys; DELETE /api/settings/ai/keys/:id; POST /api/settings/ai/probe (owner only). POST/GET /api/projects/:id/ai (`kind`, `request`, optional `thinking`); GET /api/ai/tasks/:id (includes phases). See AI.md.
