import type { Db } from "../adapters/db.ts";
import { HttpError } from "../errors.ts";

export const DEFAULT_TEAM_NAME = "فريق CodeMind";
export const ROSTER: { name: string; role: string }[] = [
  { name: "Team Leader", role: "قائد الفريق" },
  { name: "Code Analyst", role: "محلل الكود" },
  { name: "Bug Hunter", role: "صائد الأخطاء" },
  { name: "Code Engineer", role: "مهندس الكود" },
  { name: "Security Reviewer", role: "مراجع الأمان" },
  { name: "Test Engineer", role: "مهندس الاختبارات" },
];
const MAX_TEAMS = 5;

export type AgentState = "idle" | "working" | "done" | "failed";
export interface AgentView { id: string; name: string; role: string; state: AgentState; task: string | null; since: string | null }
export interface TeamView { id: string; name: string; agents: AgentView[] }

const mapState = (s: string | undefined): AgentState =>
  s === "running" || s === "working" ? "working" : s === "done" || s === "completed" ? "done" : s === "failed" ? "failed" : "idle";

async function createTeam(db: Db, userId: string, name: string, now: Date): Promise<boolean> {
  return db.transaction(async (tx) => {
    const id = crypto.randomUUID();
    const r = await tx.run("INSERT OR IGNORE INTO teams (id, user_id, name, created_at) VALUES (?,?,?,?)", [id, userId, name, now.toISOString()]);
    if (r.changes === 0) return false;
    for (let i = 0; i < ROSTER.length; i++)
      await tx.run("INSERT INTO team_agents (id, team_id, name, role, position) VALUES (?,?,?,?,?)",
        [crypto.randomUUID(), id, ROSTER[i].name, ROSTER[i].role, i]);
    return true;
  });
}

/** Lists the user's teams. State is derived from agent_runs/ai_tasks rows; nothing is simulated. */
export async function listTeams(db: Db, userId: string, now: Date): Promise<TeamView[]> {
  const n = await db.get<{ n: number }>("SELECT count(*) AS n FROM teams WHERE user_id = ?", [userId]);
  if (!n || n.n === 0) await createTeam(db, userId, DEFAULT_TEAM_NAME, now);
  const teams = await db.all<{ id: string; name: string }>("SELECT id, name FROM teams WHERE user_id = ? ORDER BY created_at, id", [userId]);
  const out: TeamView[] = [];
  for (const t of teams) {
    const agents = await db.all<{ id: string; name: string; role: string }>(
      "SELECT id, name, role FROM team_agents WHERE team_id = ? ORDER BY position", [t.id]);
    const views: AgentView[] = [];
    for (const a of agents) {
      const run = await db.get<{ status: string; input_summary: string | null; created_at: string }>(
        `SELECT r.status, COALESCE(r.label, k.input_summary) AS input_summary, r.created_at FROM agent_runs r JOIN ai_tasks k ON k.id = r.task_id
         WHERE k.user_id = ? AND k.team_id = ? AND r.agent_name = ?
         ORDER BY CASE WHEN r.status IN ('running','working') THEN 0 ELSE 1 END, r.created_at DESC, r.rowid DESC LIMIT 1`,
        [userId, t.id, a.name]);
      views.push({ id: a.id, name: a.name, role: a.role, state: mapState(run?.status),
        task: run ? run.input_summary : null, since: run ? run.created_at : null });
    }
    out.push({ id: t.id, name: t.name, agents: views });
  }
  return out;
}

export async function addTeam(db: Db, userId: string, rawName: unknown, now: Date): Promise<void> {
  const name = typeof rawName === "string" ? rawName.trim() : "";
  if (name.length < 1 || name.length > 40) throw new HttpError(400, "invalid_team_name", "اسم الفريق لازم يكون من 1 لـ 40 حرف");
  await listTeams(db, userId, now); // makes sure the default team exists first
  const n = await db.get<{ n: number }>("SELECT count(*) AS n FROM teams WHERE user_id = ?", [userId]);
  if ((n?.n ?? 0) >= MAX_TEAMS) throw new HttpError(409, "too_many_teams", "الحد الأقصى 5 فرق");
  if (!(await createTeam(db, userId, name, now))) throw new HttpError(409, "team_exists", "فيه فريق بنفس الاسم");
}
