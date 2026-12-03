// Usage: node scripts/set-plan.ts <email> <free|pro> [days]
// Manually sets a user's plan. Pro with [days] expires automatically (user then behaves as Free).
import { openSqlite } from "../src/server/adapters/sqlite.ts";
import { loadConfig } from "../src/server/config.ts";
import { migrate } from "../src/server/db/migrate.ts";
import { audit } from "../src/server/services/audit.ts";

const [email, plan, days] = process.argv.slice(2);
if (!email || (plan !== "free" && plan !== "pro")) {
  console.error("usage: node scripts/set-plan.ts <email> <free|pro> [days]");
  process.exit(2);
}
const db = openSqlite(loadConfig().dbPath);
await migrate(db);
const now = new Date();
const expires = plan === "pro" && days ? new Date(now.getTime() + Number(days) * 86_400_000).toISOString() : null;
const r = await db.run("UPDATE users SET plan = ?, plan_expires_at = ?, updated_at = ? WHERE email = ?",
  [plan, expires, now.toISOString(), email.trim().toLowerCase()]);
if (r.changes === 0) { console.error("no such user"); process.exit(1); }
await audit(db, now, null, "admin.set_plan", undefined, { email: email.toLowerCase(), plan, expires });
console.log(`ok: ${email} -> ${plan}${expires ? ` until ${expires}` : ""}`);
db.close();
