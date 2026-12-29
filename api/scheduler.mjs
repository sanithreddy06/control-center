import { createClient } from "@libsql/client";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
const db = createClient({
  url: process.env.TURSO_DATABASE_URL,
  authToken: process.env.TURSO_AUTH_TOKEN,
});
const sql = (sql, ...args) => db.execute({ sql, args });
const controller = new AbortController();
for (const event of ["SIGTERM", "SIGINT"])
  process.once(event, () => controller.abort());
const minutes = (name, defaultValue) =>
  Math.min(1440, Math.max(1, Number(process.env[name]) || defaultValue)) *
  60000;
const jobs = {
  jobs: minutes("DELIVERY_INTERVAL_MINUTES", 5),
  monitor: minutes("MONITOR_INTERVAL_MINUTES", 5),
};
await sql(
  "create table if not exists schedules(name text primary key,lease text,expiry integer,due integer,failures integer)",
);
await sql(
  "create table if not exists runs(id text primary key,name text,started integer,finished integer,status text)",
);
async function run(name, period) {
  const now = Date.now(),
    id = randomUUID();
  const claim = await sql(
    "insert into schedules values(?,?,?,0,0) on conflict(name) do update set lease=excluded.lease,expiry=excluded.expiry where expiry<=? and due<=?",
    name,
    id,
    now + 620000,
    now,
    now,
  );
  if (!claim.rowsAffected) return;
  await sql(
    "update runs set status='interrupted',finished=? where name=? and status='running'",
    now,
    name,
  );
  await sql("insert into runs values(?,?,?,null,'running')", id, name, now);
  let status = "success";
  try {
    await promisify(execFile)(
      process.execPath,
      [fileURLToPath(new URL("./" + name + ".mjs", import.meta.url))],
      { timeout: 600000, signal: controller.signal },
    );
  } catch (error) {
    console.error(name, "worker exit", error.code);
    status = controller.signal.aborted ? "interrupted" : "failed";
  }
  const end = Date.now();
  await db.batch(
    [
      {
        sql: "update runs set finished=?,status=? where id=?",
        args: [end, status, id],
      },
      {
        sql: "update schedules set expiry=0,due=?+case when ?='success' then ? else min(600000,30000*(1<<min(failures,5))) end, failures=case when ?='success' then 0 else failures+1 end where name=? and lease=?",
        args: [end, status, period, status, name, id],
      },
      { sql: "delete from runs where finished<?", args: [end - 30 * 86400000] },
    ],
    "write",
  );
  if (status === "failed" && process.argv.includes("--once"))
    process.exitCode = 1;
}
try {
  do {
    for (const [name, period] of Object.entries(jobs))
      if (!controller.signal.aborted) await run(name, period);
    if (process.argv.includes("--once") || controller.signal.aborted) break;
    await delay(15000, null, { signal: controller.signal }).catch(() => {});
  } while (!controller.signal.aborted);
} finally {
  db.close();
}
