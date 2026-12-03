import type { Db } from "../adapters/db.ts";
import { HttpError, QUOTA_MESSAGE } from "../errors.ts";
import { audit } from "./audit.ts";
import type { UserRow } from "./auth.ts";
import { parseProjectInput } from "./validation.ts";

/** New projects per user per UTC calendar day. Quota accounting timezone: UTC (see docs/QUOTA_SYSTEM.md). */
export const PLAN_LIMITS = { free: 2, pro: 7 } as const;
export type Plan = keyof typeof PLAN_LIMITS;

export const utcDate = (d: Date): string => d.toISOString().slice(0, 10);
export const nextUtcMidnight = (d: Date): Date =>
  new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1));

/** A Pro plan whose expiry has passed is treated as Free. Projects and data are untouched. */
export function effectivePlan(u: Pick<UserRow, "plan" | "plan_expires_at">, now: Date): Plan {
  if (u.plan === "pro" && (!u.plan_expires_at || new Date(u.plan_expires_at).getTime() > now.getTime())) return "pro";
  return "free";
}

export interface QuotaStatus {
  plan: Plan; planExpiresAt: string | null; planExpired: boolean;
  dailyLimit: number; usedToday: number; remainingToday: number;
  quotaDate: string; resetsAt: string; timezone: "UTC";
}

export async function getQuota(db: Db, userId: string, now: Date): Promise<QuotaStatus> {
  const u = await db.get<UserRow>("SELECT * FROM users WHERE id = ?", [userId]);
  if (!u) throw new HttpError(404, "not_found", "المستخدم مش موجود");
  const plan = effectivePlan(u, now);
  const date = utcDate(now);
  const row = await db.get<{ projects_created: number }>(
    "SELECT projects_created FROM daily_project_usage WHERE user_id = ? AND quota_date = ?", [userId, date]);
  const used = row?.projects_created ?? 0;
  const limit = PLAN_LIMITS[plan];
  return {
    plan, planExpiresAt: u.plan_expires_at, planExpired: u.plan === "pro" && plan === "free",
    dailyLimit: limit, usedToday: used, remainingToday: Math.max(0, limit - used),
    quotaDate: date, resetsAt: nextUtcMidnight(now).toISOString(), timezone: "UTC",
  };
}

export interface ProjectRow {
  id: string; user_id: string; name: string; description: string | null;
  status: string; created_at: string; updated_at: string;
}

/**
 * Creates a project and consumes one unit of today's quota in ONE transaction.
 * The user's plan is re-read inside the transaction (BEGIN IMMEDIATE holds the write lock),
 * so concurrent requests are serialized and cannot exceed the limit.
 * Nothing in the request can influence the limit.
 */
export async function createProject(db: Db, userId: string, input: Record<string, unknown>, now: Date):
  Promise<{ project: ProjectRow; quota: QuotaStatus }> {
  const { name, description } = parseProjectInput(input);
  const date = utcDate(now);
  const ts = now.toISOString();
  const id = crypto.randomUUID();
  const denied = await db.transaction(async (tx) => {
    const u = await tx.get<UserRow>("SELECT * FROM users WHERE id = ?", [userId]);
    if (!u || u.account_status !== "active") throw new HttpError(403, "forbidden", "مش مسموح");
    const limit = PLAN_LIMITS[effectivePlan(u, now)];
    const row = await tx.get<{ projects_created: number }>(
      "SELECT projects_created FROM daily_project_usage WHERE user_id = ? AND quota_date = ?", [userId, date]);
    const used = row?.projects_created ?? 0;
    if (used >= limit) return true;
    await tx.run(
      `INSERT INTO daily_project_usage (user_id, quota_date, projects_created) VALUES (?,?,1)
       ON CONFLICT(user_id, quota_date) DO UPDATE SET projects_created = projects_created + 1`,
      [userId, date]);
    await tx.run(
      "INSERT INTO projects (id, user_id, name, description, status, created_at, updated_at) VALUES (?,?,?,?, 'active', ?, ?)",
      [id, userId, name, description, ts, ts]);
    return false;
  });
  if (denied) {
    await audit(db, now, userId, "project.quota_denied", undefined, { quotaDate: date });
    throw new HttpError(429, "quota_exceeded", QUOTA_MESSAGE);
  }
  await audit(db, now, userId, "project.create", { type: "project", id });
  const project = (await db.get<ProjectRow>("SELECT * FROM projects WHERE id = ?", [id]))!;
  return { project, quota: await getQuota(db, userId, now) };
}

/** Deleting never touches daily_project_usage: the creation allowance is not refunded. */
export async function deleteProject(db: Db, userId: string, projectId: string, now: Date): Promise<void> {
  const r = await db.run("DELETE FROM projects WHERE id = ? AND user_id = ?", [projectId, userId]);
  if (r.changes === 0) throw new HttpError(404, "not_found", "المشروع مش موجود");
  await audit(db, now, userId, "project.delete", { type: "project", id: projectId });
}

export async function listProjects(db: Db, userId: string, limit: number, offset: number): Promise<{ items: ProjectRow[]; total: number }> {
  const items = await db.all<ProjectRow>(
    "SELECT * FROM projects WHERE user_id = ? ORDER BY created_at DESC, id LIMIT ? OFFSET ?", [userId, limit, offset]);
  const t = await db.get<{ n: number }>("SELECT count(*) AS n FROM projects WHERE user_id = ?", [userId]);
  return { items, total: t?.n ?? 0 };
}

export async function getProject(db: Db, userId: string, projectId: string): Promise<ProjectRow> {
  const p = await db.get<ProjectRow>("SELECT * FROM projects WHERE id = ? AND user_id = ?", [projectId, userId]);
  if (!p) throw new HttpError(404, "not_found", "المشروع مش موجود");
  return p;
}
