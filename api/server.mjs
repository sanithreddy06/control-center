import { backups } from "./backup.mjs";
import { automation } from "./automation.mjs";
import { providers } from "./providers.mjs";
import { tracker, reporting } from "./analytics.mjs";
import { notifications } from "./notifications.mjs";
import { records } from "./records.mjs";
import { files } from "./files.mjs";
import { send } from "./mail.mjs";
import express from "express";
import helmet from "helmet";
import cors from "cors";
import { rateLimit } from "express-rate-limit";
import { createClient } from "@libsql/client";
import { randomBytes, createHash, randomUUID } from "node:crypto";
import argon from "argon2";
import { statementRows } from "./statements.mjs";

const env = process.env;
const db = createClient({
  url: env.TURSO_DATABASE_URL,
  authToken: env.TURSO_AUTH_TOKEN,
});
const sql = (sql, ...args) => db.execute({ sql, args });
await db.batch(
  [
    "CREATE TABLE IF NOT EXISTS recovery(id integer primary key,token text,expiry integer)",
    "CREATE TABLE IF NOT EXISTS admin(id INTEGER PRIMARY KEY CHECK(id=1), email TEXT UNIQUE, hash TEXT)",
    "CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, owner INTEGER, expires INTEGER)",
    "CREATE TABLE IF NOT EXISTS items(id TEXT PRIMARY KEY, owner INTEGER, kind TEXT, title TEXT, detail TEXT, due TEXT, done INTEGER, amount INTEGER, fingerprint TEXT, updated INTEGER, UNIQUE(owner,fingerprint))",
    "CREATE INDEX IF NOT EXISTS timeline ON items(owner,updated)",
    "CREATE TABLE IF NOT EXISTS audit(event TEXT, at INTEGER)",
    "CREATE TABLE IF NOT EXISTS diagnostics(site text,at integer,dns text,expires text,error text,primary key(site,at))",
    "CREATE TABLE IF NOT EXISTS checks(site text,at integer,status integer,ms integer)",
    "CREATE INDEX IF NOT EXISTS check_time ON checks(site,at)",
    "CREATE TABLE IF NOT EXISTS visits(site TEXT,event TEXT,at INTEGER)",
  ],
  "write",
);
const hash = (s) => createHash("sha256").update(s).digest("hex");
if (
  env.BOOTSTRAP_EMAIL &&
  env.BOOTSTRAP_PASSWORD &&
  !(await sql("select id from admin")).rows.length
) {
  if (env.BOOTSTRAP_PASSWORD.length < 16 || env.BOOTSTRAP_PASSWORD.length > 512)
    throw Error("Invalid bootstrap password length");
  await sql(
    "insert or ignore into admin values(1,?,?)",
    env.BOOTSTRAP_EMAIL.toLowerCase(),
    await argon.hash(env.BOOTSTRAP_PASSWORD),
  );
}
const app = express();
const web = env.WEB_ORIGIN || "http://localhost:3000";
if (env.NODE_ENV === "production" && !web.startsWith("https://"))
  throw Error("Production WEB_ORIGIN requires HTTPS");
if (env.TRUST_PROXY_HOPS && /^[1-5]$/.test(env.TRUST_PROXY_HOPS))
  app.set("trust proxy", Number(env.TRUST_PROXY_HOPS));
const cookie = {
  httpOnly: true,
  secure: web.startsWith("https:"),
  sameSite: "strict",
  path: "/",
};
const limit = rateLimit({ windowMs: 900000, limit: 10 });
app.use(helmet(), express.json({ limit: "1mb" }), (req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
app.get("/health", async (req, res) => {
  await sql("select 1");
  res.json({ ok: true });
});
app.get("/centra.js", (req, res) => {
  res.set("Cross-Origin-Resource-Policy", "cross-origin");
  res
    .type("application/javascript")
    .sendFile("centra.js", { root: import.meta.dirname });
});
await tracker(app, sql, db);
app.use(
  (req, res, next) => {
    if (
      (req.headers.origin && req.headers.origin !== web) ||
      (req.method === "POST" &&
        !req.is("application/json") &&
        !req.is("application/octet-stream"))
    )
      return res.sendStatus(403);
    next();
  },
  cors({ origin: web, credentials: true }),
);
app.post("/recover", limit, async (req, res) => {
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM) return res.sendStatus(503);
  const user = (await sql("select email from admin")).rows[0];
  if (user && user.email === String(req.body.email).toLowerCase()) {
    const token = randomBytes(32).toString("hex");
    await sql(
      "insert or replace into recovery values(1,?,?)",
      hash(token),
      Date.now() + 900000,
    );
    await send(
      user.email,
      "Centra password recovery",
      "Enter this one-time code within 15 minutes: " + token,
      randomUUID(),
    );
  }
  res.json({ ok: true });
});
app.post("/reset", limit, async (req, res) => {
  const { code, password } = req.body;
  if (
    typeof password !== "string" ||
    password.length < 16 ||
    password.length > 512 ||
    typeof code !== "string"
  )
    return res.sendStatus(400);
  const secret = hash(code);
  const digest = await argon.hash(password);
  const tx = await db.transaction("write");
  try {
    const reset = await tx.execute({
      sql: "delete from recovery where token=? and expiry>?",
      args: [secret, Date.now()],
    });
    if (!reset.rowsAffected) {
      await tx.rollback();
      return res.sendStatus(401);
    }
    await tx.execute({
      sql: "update admin set hash=? where id=1",
      args: [digest],
    });
    await tx.execute("delete from sessions");
    await tx.execute({
      sql: "insert into notifications values(?,1,'Security','Password changed. All sessions revoked.',?,0)",
      args: [randomUUID(), Date.now()],
    });
    await tx.commit();
    res.json({ ok: true });
  } finally {
    tx.close();
  }
});
app.post("/login", limit, async (req, res) => {
  const { email, password } = req.body;
  const user = (await sql("select * from admin")).rows[0];
  const ok =
    user &&
    typeof password === "string" &&
    password.length <= 512 &&
    (await argon.verify(user.hash, password)) &&
    user.email === String(email).toLowerCase();
  await sql(
    "insert into audit values(?,?)",
    ok ? "login" : "denied",
    Date.now(),
  );
  if (!ok) return res.sendStatus(401);
  const token = randomBytes(32).toString("hex"),
    maxAge = 86400000 * 7;
  await sql("delete from sessions where expires<=?", Date.now());
  await sql(
    "insert into sessions values(?,?,?)",
    hash(token),
    user.id,
    Date.now() + maxAge,
  );
  if (req.headers.origin) res.cookie("centra", token, { ...cookie, maxAge });
  res.json(req.headers.origin ? { ok: true } : { token });
});
app.use(async (req, res, next) => {
  const token =
    req.headers.authorization?.replace(/^Bearer /, "") ||
    req.headers.cookie?.match(/(?:^|; *)centra=([a-f0-9]+)/)?.[1];
  const session =
    token &&
    (
      await sql(
        "select * from sessions where id=? and expires>?",
        hash(token),
        Date.now(),
      )
    ).rows[0];
  if (!session) return res.sendStatus(401);
  req.session = session;
  next();
});
await files(app, sql, db);
providers(app, sql);
await notifications(app, db, sql);
await automation(app, sql);
backups(app, db, sql);
app.post("/settings/password", limit, async (req, res) => {
  const { current, password } = req.body;
  if (
    typeof current !== "string" ||
    typeof password !== "string" ||
    password.length < 16 ||
    password.length > 512 ||
    current === password
  )
    return res.sendStatus(400);
  const { owner, id } = req.session;
  const user = (await sql("select hash from admin where id=?", owner)).rows[0];
  if (!(await argon.verify(user.hash, current))) return res.sendStatus(403);
  const digest = await argon.hash(password);
  const tx = await db.transaction("write");
  try {
    const changed = await tx.execute({
      sql: "update admin set hash=? where id=? and hash=?",
      args: [digest, owner, user.hash],
    });
    if (!changed.rowsAffected) {
      await tx.rollback();
      return res.sendStatus(409);
    }
    await tx.execute({
      sql: "delete from sessions where owner=? and id<>?",
      args: [owner, id],
    });
    await tx.execute({ sql: "delete from recovery where id=?", args: [owner] });
    await tx.execute({
      sql: "insert into notifications values(?,?,'Security','Password updated. Other sessions revoked.',?,0)",
      args: [randomUUID(), owner, Date.now()],
    });
    await tx.execute({
      sql: "insert into audit values('password updated',?)",
      args: [Date.now()],
    });
    await tx.commit();
    res.json({ ok: true });
  } finally {
    tx.close();
  }
});
app.post("/logout", async (req, res) => {
  await sql("delete from sessions where id=?", req.session.id);
  await sql("insert into audit values('logout',?)", Date.now());
  res.clearCookie("centra", cookie).json({ ok: true });
});
app.post("/revoke", async (req, res) => {
  await sql("delete from sessions where owner=?", req.session.owner);
  res.clearCookie("centra", cookie).json({ ok: true });
});
await records(app, db, sql);
reporting(app, sql);
app.get("/checks", async (req, res) =>
  res.json(
    (
      await sql(
        "select site,status,ms,at,dns,expires,error from checks left join diagnostics using(site,at) where site in (select title from items where kind='Sites' and owner=?) order by at desc limit 20",
        req.session.owner,
      )
    ).rows,
  ),
);
app.get("/stats", async (req, res) =>
  res.json(
    (
      await sql(
        "select i.title site,d.event,sum(d.total) total from daily_events d join items i on i.id=d.site where i.owner=? and i.kind=? and d.day>=cast(strftime('%s','now') as integer)/86400-29 group by i.id,d.event order by total desc limit 100",
        req.session.owner,
        "Sites",
      )
    ).rows,
  ),
);
app.post("/import", async (req, res) => {
  const { csv, account, commit, include = [] } = req.body;
  if (
    !Array.isArray(include) ||
    include.length > 1000 ||
    include.some((v) => typeof v !== "string" || !/^[a-f0-9]{64}$/.test(v))
  )
    return res.sendStatus(400);
  const selected = new Set(include);
  const occurrences = new Map();
  if (typeof csv !== "string" || typeof account !== "string" || !account.trim())
    return res.sendStatus(400);
  let rows;
  try {
    rows = statementRows(csv);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
  const seen = new Set(
    (
      await sql(
        "select fingerprint from items where owner=? and fingerprint is not null",
        req.session.owner,
      )
    ).rows.map((x) => x.fingerprint),
  );
  const preview = [],
    statement = hash(csv);
  const batch = [],
    review = [];
  for (const {
    date,
    description,
    amount,
    reference = "",
    category = "Other",
    balance = "",
    posting_date = "",
    currency = "INR",
    type = "",
    merchant = "",
  } of rows) {
    const cents = Math.round(Number(amount) * 100);
    let key = hash(
      JSON.stringify([
        account.trim().toLowerCase(),
        date,
        cents,
        reference,
        description.toLowerCase(),
      ]),
    );
    const occurrence = occurrences.get(key) || 0;
    occurrences.set(key, occurrence + 1);
    if (seen.has(key)) {
      const alternative = hash(
        JSON.stringify([key, "confirmed", occurrence, balance]),
      );
      const already = seen.has(alternative);
      if (already || !selected.has(alternative)) {
        review.push({
          date,
          description,
          amount,
          reference,
          balance,
          type,
          choice: already ? "" : alternative,
        });
        continue;
      }
      key = alternative;
    }
    seen.add(key);
    const id = randomUUID();
    preview.push({
      date,
      description,
      amount,
      reference,
      category,
      type,
      balance,
    });
    batch.push({
      sql: "insert into attributes(item,data) values(?,?)",
      args: [
        id,
        JSON.stringify({
          account,
          reference,
          category,
          balance,
          posting_date,
          currency,
          type,
          merchant,
          statement,
        }),
      ],
    });
    batch.push({
      sql: "insert into items values(?,?,?,?,?,?,?,?,?,?)",
      args: [
        id,
        req.session.owner,
        "Finance",
        description,
        [category, account, reference].join(" · "),
        date,
        0,
        cents,
        key,
        Date.now(),
      ],
    });
  }
  if (commit === true && batch.length) await db.batch(batch, "write");
  res.json({ count: preview.length, duplicates: review, preview });
});
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = [400, 413, 415].includes(err.status) ? err.status : 500;
  console.error(
    JSON.stringify({
      event: "api_error",
      status,
      method: req.method,
      route: req.route?.path || "request",
      at: Date.now(),
    }),
  );
  res.sendStatus(status);
});
app.listen(Number(env.PORT || 4000));
