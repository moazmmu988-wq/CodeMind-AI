# Changelog

## 0.2.0 - Phase 2: files, preview, teams
Added: per-project file storage on disk (`data/projects/<id>/`, indexed in `project_files`), file tree + text editor, new-file/delete, starter files for new projects; safe ZIP import (custom reader, no dependencies: path traversal / absolute / secrets / symlinks / encrypted / bad types skipped and reported, size and entry limits, CRC and size verified, deflate bomb bounded); sandboxed live preview (capability URL `/p/<token>/`, 1 hour, iframe without allow-same-origin, strict CSP); teams screen (default team with the 6 spec roles, create named teams, agent state read from `agent_runs`/`ai_tasks`, live updates via SSE with polling fallback); migration 0002; http util split.
Not included: any AI call, any agent execution (states are real but nothing writes them yet outside tests).

## 0.1.0 - Phase 1 foundation
Added: local-first Node server (zero runtime deps) + SQLite with migrations (all spec section 23 tables); direct registration/login (no verification) with scrypt, server-side sessions, rotation, logout, rate limits, CSRF check, audit log; daily project quota (Free 2 / Pro 7, UTC, transactional, delete does not refund); manual plan switch script; RTL Arabic dashboard and projects pages; automated tests; docs.

Deferred by product decision (not removed from the schema): email OTP verification, password reset email, Resend adapter, subscription/payment UI and billing (Pro is a manual value on `users.plan`).
Deferred by phase plan: ZIP upload, AI providers, agents, memory, patches, GitHub, admin dashboard, Cloudflare deployment.

## 0.3.0 - Phase 3: Gemini AI and phased build
Added: Gemini adapter (pinned `gemini-3.5-flash-lite`), key store and rotating key pool, engine (cache, cooldown, 503 bounded retry, 3-parallel cap, usage incl. thinking tokens), task kinds review/tests/fix/full/build, thinking levels, Team Leader phased build with real verification (sandboxed runner), settings page, AI panel, per-phase labels on the teams screen; limits raised (project 100MB, 5000 files, ZIP 30MB); migrations 0003, 0004.
Not done: model-based staged file selection for very large repos, Termux/Cloudflare tests.

## 0.3.1 - build guards and adaptive phases
Fixer sees the literal checks and may not weaken them; `expect`/`contains` kept only if language-neutral (digit or present in the request); anti-cheat heuristic (special-casing test inputs); no-op attempts fail; planner stops on a contradictory request; adaptive phase budget (4/8/12 by request size, last phase = integration), call cap scales (3 + 3 x phases, max 70).

## 0.3.5 - the phone layout follows the device; measured thinking defaults
Changed: the layout mode is no longer a width media query. `public/mode.js` (blocking script in `<head>`) sets `mobile`/`desk` on `<html>` from the device (coarse pointer or a mobile UA) or, on a desktop, from the window width; every breakpoint rule is now `.mobile …` / `.desk …`. A phone gets the phone layout in every browser mode, including "desktop site" where the layout viewport is ~980px: no sidebar, topbar, tabs, single-column workspace, no phone mockup frame. A narrow desktop window still gets the mobile layout.
Changed: default build thinking is plan=high, build=high, fix=medium, from a measured run against gemini-3.5-flash-lite (plan 12s high vs 3.6s medium, code 12s vs 11s, a fix 46s vs 37s, and a phase can need 3 fixes). Still overridable per task (`thinking` as one level or `{plan,build,fix}`).
Verified in Chrome: 360x800 and 412x915 with a phone UA, 980x800 with a phone UA (desktop-site), 360x800 with a desktop UA, and 1440x900 desktop. Sidebar hidden and tabs shown in all three phone cases and the narrow window; split view and mockup only at 1440. No horizontal overflow anywhere (scrollWidth == innerWidth).

## 0.3.4 - settings on a phone: keys can be added, no desktop sidebar
Fixed (blocker): the Gemini key field was disabled and the save button dead for any account that was not the first one registered, because key management was owner-only. Keys are instance-wide, so every signed-in account can now add, delete and probe them; the settings page confirms a save and tells you to run the probe. Saving with an empty field says so instead of doing nothing.
Fixed: a phone got the desktop sidebar when the layout viewport was wide (desktop-site mode). The shell breakpoint moved from 760px to 900px, and app.js adds a `phone` class on a coarse-pointer or mobile-UA browser so `.side` is always hidden and the topbar always shows; the topbar wraps its nav in one row per line instead of scrolling sideways.
Verified in Chrome at 360x800, 412x915, 980x800 (desktop-site) and 1440x900: sidebar hidden on the three phone cases, visible on desktop, field focusable and typable, save persists, probe returns a real result.

## 0.3.3 - tests required per stage, unchecked evidence
Added: the builder must write its own `node:test` tests for every logic phase (a phase that adds logic without adding test cases fails with a `no-tests` check and is sent back once); a phase is `done` only when a test that imports the code ran and passed, otherwise it is stored and shown as `unchecked` (printed output or an http response alone is not evidence); own test-case counting understands an aliased `node:test` runner. Docs for the check guards and plan repair shipped in 0.3.2/1ea2067.

## 0.3.2 - Atoms-style workspace
Desktop (>= 901px): full-width workspace, top bar in one row (project menu, run counter, refresh, preview/code toggle, new file, ZIP, frame toggle, language), conversation feed on the left (prompt bubbles with expand, agent messages with avatar, role, time, copy, preview button, day separators), live preview on the right in a CSS phone frame (rounded body, thin bezel, notch, side buttons) or a browser frame; composer with +, settings and send. No credit/balance bar. Phone (< 901px): the tabbed layout (files | code | preview) stays. Also: minimum phases by request size, independent behaviour checks written from the request, protected checks/ files, model-based file pick for projects over 40 files, thin-test honesty line.
