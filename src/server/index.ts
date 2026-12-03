import { createServer } from "node:http";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { openSqlite } from "./adapters/sqlite.ts";
import { loadConfig } from "./config.ts";
import { migrate } from "./db/migrate.ts";
import { createApp } from "./http/app.ts";

const config = loadConfig();
if (config.dbPath !== ":memory:") mkdirSync(dirname(config.dbPath), { recursive: true });
const db = openSqlite(config.dbPath);
const applied = await migrate(db);
if (applied.length) console.log("migrations applied:", applied.join(", "));

mkdirSync(config.projectsDir, { recursive: true });
const app = createApp({ db, config });
await app.ai.tasks.recoverStale();
const server = createServer(app);
server.listen(config.port, config.host, () => {
  console.log(`CodeMind AI listening on http://${config.host}:${config.port}`);
  if (config.host !== "127.0.0.1" && !config.cookieSecure)
    console.warn("WARNING: listening beyond loopback over plain HTTP. Put it behind HTTPS and set COOKIE_SECURE=true.");
});
for (const sig of ["SIGINT", "SIGTERM"] as const)
  process.on(sig, () => server.close(() => { db.close(); process.exit(0); }));
