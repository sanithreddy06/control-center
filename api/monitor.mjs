import { createClient } from "@libsql/client";
import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { setTimeout as delay } from "node:timers/promises";
import { randomUUID } from "node:crypto";
const db = createClient({
  url: process.env.TURSO_DATABASE_URL,
  authToken: process.env.TURSO_AUTH_TOKEN,
});
const sql = (sql, ...args) => db.execute({ sql, args });
const allowed = new Set((process.env.MONITOR_ORIGINS || "").split(","));
async function probe(url) {
  const start = Date.now();
  let dns = "",
    expires = "",
    status = 0,
    error = "";
  try {
    const signal = AbortSignal.timeout(10000);
    dns = (await lookup(url.hostname)).address;
    await new Promise((resolve, reject) => {
      const req = request(url, { method: "HEAD", signal }, (response) => {
        status = response.statusCode;
        const cert = response.socket.getPeerCertificate();
        if (cert.valid_to)
          expires = new Date(cert.valid_to).toISOString().slice(0, 10);
        response.resume();
        resolve();
      });
      req.on("error", reject);
      req.end();
    });
  } catch (err) {
    error = err.code || "NETWORK";
  }
  return { status, dns, expires, error, ms: Date.now() - start };
}
const up = (n) => n >= 200 && n < 400;
for (const { title, owner } of (
  await sql("select distinct title,owner from items where kind='Sites'")
).rows) {
  if (
    !allowed.has(title) ||
    !title.startsWith("https://") ||
    new URL(title).origin !== title
  )
    continue;
  const previous = (
    await sql(
      "select status from checks where site=? order by at desc limit 1",
      title,
    )
  ).rows[0];
  let result = await probe(new URL(title));
  if (!up(result.status)) {
    await delay(3000);
    result = await probe(new URL(title));
  }
  const { status, dns, expires, error, ms } = result,
    at = Date.now();
  await db.batch(
    [
      {
        sql: "insert into checks values(?,?,?,?)",
        args: [title, at, status, ms],
      },
      {
        sql: "insert into diagnostics values(?,?,?,?,?)",
        args: [title, at, dns, expires, error],
      },
    ],
    "write",
  );
  if (up(status) !== (previous ? up(previous.status) : true))
    await sql(
      "insert into notifications values(?,?,'Sites',?,?,0)",
      randomUUID(),
      owner,
      title + (up(status) ? " recovered" : " unavailable"),
      at,
    );
  if (expires && Date.parse(expires) < at + 30 * 86400000)
    await sql(
      "insert or ignore into notifications values(?,?,'TLS',?,?,0)",
      title + expires,
      owner,
      title + " certificate expires " + expires,
      at,
    );
}
db.close();
