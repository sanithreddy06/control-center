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
import { parse } from "csv-parse/sync";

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
await tracker(app, sql);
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
await files(app, sql);
providers(app, sql);
await notifications(app, db, sql);
app.post("/logout", async (req, res) => {
  await sql("delete from sessions where id=?", req.session.id);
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
        "select site,event,count(*) total from visits where site in (select title from items where owner=? and kind=?) group by site,event",
        req.session.owner,
        "Sites",
      )
    ).rows,
  ),
);
app.post("/import", async (req, res) => {
  const { csv, account, commit } = req.body;
  if (typeof csv !== "string" || typeof account !== "string" || !account.trim())
    return res.sendStatus(400);
  let rows;
  try {
    rows = parse(csv, {
      columns: (headers) =>
        headers.map((h) => h.trim().toLowerCase().replace(/\s+/g, "_")),
      trim: true,
      bom: true,
      skip_empty_lines: true,
    });
  } catch {
    return res.sendStatus(400);
  }
  if (!rows.length || rows.length > 1000) return res.sendStatus(400);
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
    amount: raw,
    reference = "",
    category = "Other",
    balance = "",
    posting_date = "",
    currency = "INR",
    type = "",
    merchant = "",
    credit = "",
    debit = "",
  } of rows) {
    if (credit && debit && Number(credit) && Number(debit))
      return res.sendStatus(400);
    const amount = raw || (Number(debit) ? "-" + debit : credit);
    if (
      ![
        "",
        "posted",
        "failed",
        "pending",
        "refund",
        "reversal",
        "transfer",
      ].includes(type) ||
      currency !== "INR"
    )
      return res.sendStatus(400);
    if (
      !/^\d{4}-\d\d-\d\d$/.test(date) ||
      !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0, 10) !== date ||
      !description ||
      !/^-?\d{1,10}(\.\d{1,2})?$/.test(amount)
    )
      return res.sendStatus(400);
    const cents = Math.round(Number(amount) * 100);
    const key = hash(
      JSON.stringify([
        account.trim().toLowerCase(),
        date,
        cents,
        reference,
        description.toLowerCase(),
      ]),
    );
    if (seen.has(key)) {
      review.push({ date, description, amount });
      continue;
    }
    seen.add(key);
    const id = randomUUID();
    preview.push({ date, description, amount, reference, category });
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
app.use((err, req, res, next) =>
  res.headersSent ? next(err) : res.sendStatus(err.status === 400 ? 400 : 500),
);
app.listen(Number(env.PORT || 4000));
