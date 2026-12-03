# Daily project quota

- Free: 2 new projects per day. Pro: 7 per day. `PLAN_LIMITS` in `services/quota.ts` is the only source; the client cannot send a limit or plan.
- Counts projects **created**, not projects that exist. Old projects stay and are never deleted at reset.
- Day boundary: **UTC** (`quota_date` = `YYYY-MM-DD` UTC). For Cairo (UTC+2 in winter) the reset is 02:00 local. The dashboard shows the next reset time.
- Table `daily_project_usage` has `UNIQUE(user_id, quota_date)`. Nothing ever decrements it; `deleteProject` does not touch it, so deleting does not refund.
- Atomicity: `createProject` runs in one `BEGIN IMMEDIATE` transaction: re-read user plan, read today's count, refuse if at limit, upsert count, insert project. Concurrent requests are serialized by SQLite's write lock plus an in-process FIFO lock. Tested with 20 and 30 parallel requests.
- Plan expiry: `plan='pro'` with a past `plan_expires_at` is treated as Free. Projects and data are untouched. The dashboard shows a notice.
- Plans are changed manually: `node scripts/set-plan.ts`. No billing exists.
- Limit message (HTTP 429): `وصلت حد إنشاء المشاريع النهاردة، بيتجدد بكرة`.
