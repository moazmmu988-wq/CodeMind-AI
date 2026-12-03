# Changelog

## 0.1.0 - Phase 1 foundation
Added: local-first Node server (zero runtime deps) + SQLite with migrations (all spec section 23 tables); direct registration/login (no verification) with scrypt, server-side sessions, rotation, logout, rate limits, CSRF check, audit log; daily project quota (Free 2 / Pro 7, UTC, transactional, delete does not refund); manual plan switch script; RTL Arabic dashboard and projects pages; automated tests; docs.

Deferred by product decision (not removed from the schema): email OTP verification, password reset email, Resend adapter, subscription/payment UI and billing (Pro is a manual value on `users.plan`).
Deferred by phase plan: ZIP upload, AI providers, agents, memory, patches, GitHub, admin dashboard, Cloudflare deployment.
