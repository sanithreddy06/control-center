import { send } from "./mail.mjs";
import { randomUUID, createHash } from "node:crypto";
import { rateLimit } from "express-rate-limit";
export async function schema(db) {
  await db.batch(
    [
      "create table if not exists preferences(owner integer primary key,data text)",
      "create table if not exists devices(session text primary key,platform text,token text unique)",
      "create table if not exists notifications(id text primary key,owner integer,kind text,title text,at integer,seen integer default 0)",
      "create table if not exists delivery(alert text,channel text,status text,attempts integer,retry integer,primary key(alert,channel))",
      "create index if not exists inbox on notifications(owner,at)",
    ],
    "write",
  );
}
export async function notifications(app, db, sql) {
  await schema(db);
  app.get("/notifications", async (req, res) =>
    res.json(
      (
        await sql(
          "select n.*,group_concat(d.status) delivery from notifications n left join delivery d on d.alert=n.id where owner=? group by n.id order by at desc limit 200",
          req.session.owner,
        )
      ).rows,
    ),
  );
  app.post("/notifications/read", async (req, res) => {
    if (!Number.isSafeInteger(req.body.through)) return res.sendStatus(400);
    await sql(
      "update notifications set seen=1 where owner=? and at<=?",
      req.session.owner,
      req.body.through,
    );
    res.json({ ok: true });
  });
  app.post("/notifications", async (req, res) => {
    await sql(
      "update notifications set seen=? where id=? and owner=?",
      req.body.seen ? 1 : 0,
      req.body.id,
      req.session.owner,
    );
    res.json({ ok: true });
  });
  app.get("/settings", async (req, res) => {
    const owner = req.session.owner;
    const sessions = (
      await sql(
        "select s.id,s.expires,d.platform from sessions s left join devices d on d.session=s.id where owner=? and s.expires>?",
        owner,
        Date.now(),
      )
    ).rows;
    const settings = JSON.parse(
      (await sql("select data from preferences where owner=?", owner)).rows[0]
        ?.data || "{}",
    );
    res.json({
      settings,
      security: (
        await sql("select event,at from audit order by at desc limit 10")
      ).rows,
      sessions: sessions.map((s) => ({
        id: createHash("sha256").update(s.id).digest("hex"),
        expires: s.expires,
        platform: s.platform || "Session",
        current: s.id === req.session.id,
      })),
      email: (await sql("select email from admin where id=?", owner)).rows[0]
        .email,
      configured: {
        cloudflare: !!process.env.CLOUDFLARE_READ_TOKEN,
        vercel: !!process.env.VERCEL_READ_TOKEN,
        email: !!process.env.RESEND_API_KEY,
        storage: !!process.env.S3_BUCKET,
        android: !!process.env.GOOGLE_APPLICATION_CREDENTIALS,
        mac: !!process.env.APNS_KEY_PATH,
      },
    });
  });
  app.post("/settings", async (req, res) => {
    const values = JSON.parse(
      (
        await sql(
          "select data from preferences where owner=?",
          req.session.owner,
        )
      ).rows[0]?.data || "{}",
    );
    for (const k of [
      "name",
      "theme",
      "mute",
      "weekly",
      "lead",
      "overdue",
      "quietStart",
      "quietEnd",
      "email",
      "push",
      "home",
      "dashboard",
    ]) {
      const v = req.body[k];
      if (v !== undefined && typeof v === "string" && v.length <= 500)
        values[k] = v;
    }
    await sql(
      "insert or replace into preferences values(?,?)",
      req.session.owner,
      JSON.stringify(values),
    );
    res.json({ ok: true });
  });
  app.post("/devices", async (req, res) => {
    const { platform, token } = req.body;
    if (
      !["android", "mac"].includes(platform) ||
      typeof token !== "string" ||
      !/^[\w:-]{32,4096}$/.test(token)
    )
      return res.sendStatus(400);
    await sql(
      "insert or replace into devices values(?,?,?)",
      req.session.id,
      platform,
      token,
    );
    res.json({ ok: true });
  });
  app.post("/sessions/revoke", async (req, res) => {
    const rows = (
      await sql("select id from sessions where owner=?", req.session.owner)
    ).rows;
    const session = rows.find(
      (s) => createHash("sha256").update(s.id).digest("hex") === req.body.id,
    );
    if (!session) return res.sendStatus(404);
    await sql("delete from sessions where id=?", session.id);
    await sql("insert into audit values('session revoked',?)", Date.now());
    res.json({ ok: true });
  });
  app.post(
    "/email/test",
    rateLimit({ limit: 3, windowMs: 600000 }),
    async (req, res) => {
      const user = (
        await sql("select email from admin where id=?", req.session.owner)
      ).rows[0];
      await send(
        user.email,
        "Centra · Test email",
        "Email delivery is connected to your workspace.",
        randomUUID(),
      );
      res.json({ ok: true });
    },
  );
}
export async function push(platform, token, id) {
  if (platform === "android") {
    const { initializeApp, getApps } = await import("firebase-admin/app");
    const { getMessaging } = await import("firebase-admin/messaging");
    if (!getApps().length) initializeApp();
    await getMessaging().send({
      token,
      notification: { title: "Centra", body: "New workspace reminder" },
      data: { alert: id },
      android: { notification: { channelId: "due", tag: id } },
    });
  } else {
    const { default: apn } = await import("@parse/node-apn");
    const provider = new apn.Provider({
      token: {
        key: process.env.APNS_KEY_PATH,
        keyId: process.env.APNS_KEY_ID,
        teamId: process.env.APNS_TEAM_ID,
      },
      production: true,
    });
    try {
      const note = new apn.Notification();
      note.topic = "cv.centraa.mac";
      note.alert = "New workspace reminder";
      note.payload = { alertId: id };
      note.pushType = "alert";
      const result = await provider.send(note, token);
      if (result.failed.length) throw Error("Push failed");
    } finally {
      provider.shutdown();
    }
  }
}
