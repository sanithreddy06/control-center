import { createClient } from "@libsql/client";
import { send } from "./mail.mjs";
import { randomUUID } from "node:crypto";
const db = createClient({
  url: process.env.TURSO_DATABASE_URL,
  authToken: process.env.TURSO_AUTH_TOKEN,
});
const sites = (
  await db.execute(
    "select distinct title,email from items join admin on items.owner=admin.id where kind='Sites'",
  )
).rows;
const allowed = new Set((process.env.MONITOR_ORIGINS || "").split(","));
for (const { title, email } of sites) {
  if (
    !allowed.has(title) ||
    !title.startsWith("https://") ||
    new URL(title).origin !== title
  )
    continue;
  const start = Date.now();
  let status = 0;
  try {
    const response = await fetch(title, {
      method: "HEAD",
      redirect: "manual",
      signal: AbortSignal.timeout(8000),
    });
    status = response.status;
  } catch {}
  const previous = (
    await db.execute({
      sql: "select status from checks where site=? order by at desc limit 1",
      args: [title],
    })
  ).rows[0];
  await db.execute({
    sql: "insert into checks values(?,?,?,?)",
    args: [title, start, status, Date.now() - start],
  });
  const up = (n) => n >= 200 && n < 400;
  if (
    process.env.RESEND_API_KEY &&
    up(status) !== (previous ? up(previous.status) : true)
  ) {
    await send(
      email,
      "Centra website status",
      title + " " + (up(status) ? "recovered" : "failed") + " · HTTP " + status,
      randomUUID(),
    );
  }
}
db.close();
