import { createHash, randomBytes } from "node:crypto";
import type { Db } from "../adapters/db.ts";
import { dummyHash, hashPassword, verifyPassword } from "../adapters/passwords.ts";
import { HttpError } from "../errors.ts";
import { audit } from "./audit.ts";
import { hit } from "./rateLimit.ts";
import { parseDisplayName, parseEmail, parsePassword } from "./validation.ts";

export interface UserRow {
  id: string; email: string; password_hash: string; display_name: string | null;
  email_verified_at: string | null; account_status: "active" | "suspended";
  role: "user" | "admin"; plan: "free" | "pro"; plan_expires_at: string | null;
  created_at: string; updated_at: string;
}
export interface PublicUser {
  id: string; email: string; displayName: string | null; role: "user" | "admin"; createdAt: string;
}
export interface Session { token: string; expiresAt: Date }

const MIN = 60_000;
export const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");
export const toPublicUser = (u: UserRow): PublicUser =>
  ({ id: u.id, email: u.email, displayName: u.display_name, role: u.role, createdAt: u.created_at });

async function createSession(db: Db, userId: string, now: Date, ttlSeconds: number): Promise<Session> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + ttlSeconds * 1000);
  await db.run("DELETE FROM sessions WHERE expires_at <= ?", [now.toISOString()]);
  await db.run(
    "INSERT INTO sessions (id, user_id, session_hash, expires_at, created_at) VALUES (?,?,?,?,?)",
    [crypto.randomUUID(), userId, hashToken(token), expiresAt.toISOString(), now.toISOString()]);
  return { token, expiresAt };
}

export interface AuthCtx { db: Db; now: Date; ip: string; sessionTtlSeconds: number; registerLimitPerHour: number }

/** Registration is direct (no email verification by product decision). New accounts are always Free. */
export async function register(ctx: AuthCtx, body: Record<string, unknown>, oldToken?: string):
  Promise<{ user: PublicUser; session: Session }> {
  const { db, now } = ctx;
  if (!(await hit(db, `register:${ctx.ip}`, ctx.registerLimitPerHour, 60 * MIN, now)))
    throw new HttpError(429, "rate_limited", "محاولات كتير، جرب بعد شوية");
  const email = parseEmail(body.email);
  const password = parsePassword(body.password);
  if (body.passwordConfirm !== password)
    throw new HttpError(400, "password_mismatch", "الباسورد وتأكيده مش متطابقين");
  const displayName = parseDisplayName(body.displayName);
  const passwordHash = await hashPassword(password);
  const id = crypto.randomUUID();
  const ts = now.toISOString();
  try {
    await db.run(
      `INSERT INTO users (id, email, password_hash, display_name, plan, created_at, updated_at)
       VALUES (?,?,?,?, 'free', ?, ?)`,
      [id, email, passwordHash, displayName, ts, ts]);
  } catch (e) {
    if (String((e as Error).message).includes("UNIQUE"))
      // Without email verification the duplicate must be reported to be usable; documented in SECURITY.md.
      throw new HttpError(409, "email_taken", "الإيميل ده متسجل قبل كده");
    throw e;
  }
  if (oldToken) await db.run("DELETE FROM sessions WHERE session_hash = ?", [hashToken(oldToken)]);
  const session = await createSession(db, id, now, ctx.sessionTtlSeconds);
  await audit(db, now, id, "auth.register", { type: "user", id });
  const row = (await db.get<UserRow>("SELECT * FROM users WHERE id = ?", [id]))!;
  return { user: toPublicUser(row), session };
}

export async function login(ctx: AuthCtx, body: Record<string, unknown>, oldToken?: string):
  Promise<{ user: PublicUser; session: Session }> {
  const { db, now } = ctx;
  const fail = () => new HttpError(401, "invalid_credentials", "الإيميل أو الباسورد غلط");
  let email: string;
  try { email = parseEmail(body.email); } catch { throw fail(); }
  const password = typeof body.password === "string" ? body.password.slice(0, 128) : "";
  const okIp = await hit(db, `login-ip:${ctx.ip}`, 50, 15 * MIN, now);
  const okAcct = await hit(db, `login:${ctx.ip}:${email}`, 10, 15 * MIN, now);
  if (!okIp || !okAcct) {
    await audit(db, now, null, "auth.login_rate_limited", undefined, { ip: ctx.ip });
    throw new HttpError(429, "rate_limited", "محاولات دخول كتير، جرب بعد 15 دقيقة");
  }
  const user = await db.get<UserRow>("SELECT * FROM users WHERE email = ?", [email]);
  // Always run one password verification so timing does not reveal whether the email exists.
  const valid = await verifyPassword(password, user?.password_hash ?? (await dummyHash()));
  if (!user || !valid) {
    await audit(db, now, user?.id ?? null, "auth.login_failed", undefined, { ip: ctx.ip });
    throw fail();
  }
  if (user.account_status !== "active") {
    await audit(db, now, user.id, "auth.login_blocked", { type: "user", id: user.id });
    throw new HttpError(403, "account_suspended", "الحساب موقوف");
  }
  // Session rotation: the presented session is revoked and a fresh token issued.
  if (oldToken) await db.run("DELETE FROM sessions WHERE session_hash = ?", [hashToken(oldToken)]);
  const session = await createSession(db, user.id, now, ctx.sessionTtlSeconds);
  await audit(db, now, user.id, "auth.login", { type: "user", id: user.id });
  return { user: toPublicUser(user), session };
}

export async function authenticate(db: Db, token: string | undefined, now: Date): Promise<UserRow | null> {
  if (!token) return null;
  const row = await db.get<UserRow & { expires_at: string }>(
    `SELECT u.*, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.session_hash = ?`,
    [hashToken(token)]);
  if (!row) return null;
  if (new Date(row.expires_at).getTime() <= now.getTime()) {
    await db.run("DELETE FROM sessions WHERE session_hash = ?", [hashToken(token)]);
    return null;
  }
  if (row.account_status !== "active") return null;
  return row;
}

export async function logout(db: Db, token: string | undefined, user: UserRow | null, now: Date): Promise<void> {
  if (!token) return;
  await db.run("DELETE FROM sessions WHERE session_hash = ?", [hashToken(token)]);
  if (user) await audit(db, now, user.id, "auth.logout", { type: "user", id: user.id });
}

export async function logoutAll(db: Db, user: UserRow, now: Date): Promise<void> {
  await db.run("DELETE FROM sessions WHERE user_id = ?", [user.id]);
  await audit(db, now, user.id, "auth.logout_all", { type: "user", id: user.id });
}
