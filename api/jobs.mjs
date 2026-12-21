import { createClient } from "@libsql/client";
import { createHash } from "node:crypto";
import { schema, push } from "./notifications.mjs";
import { send } from "./mail.mjs";
const db = createClient({
  url: process.env.TURSO_DATABASE_URL,
  authToken: process.env.TURSO_AUTH_TOKEN,
});
const sql = (sql, ...args) => db.execute({ sql, args });
await schema(db);
const now = Date.now(),
  today = new Date().toISOString().slice(0, 10);
await sql(
  "delete from devices where session not in (select id from sessions where expires>?)",
  now,
);
const hash = (s) => createHash("sha256").update(s).digest("hex");
const rows = (
  await sql(
    "select id,owner,kind,title,due from items where kind in ('Reminders','Tasks','Exams','Bills','Subscriptions','Milestones','Projects','Domains','Calendar') and due<>'' and due<=? and done=0",
    today,
  )
).rows;
for (const doc of (
  await sql(
    "select d.id,d.owner,m.expiry from documents d join document_meta m on d.id=m.item where expiry<>'' and expiry<=?",
    new Date(now + 7 * 86400000).toISOString().slice(0, 10),
  )
).rows)
  rows.push({
    ...doc,
    due: doc.expiry,
    kind: "Vault",
    title: "Private document expiry",
  });
for (const r of rows) {
  await sql(
    "insert or ignore into notifications(id,owner,kind,title,at) values(?,?,?,?,?)",
    hash(r.id + r.due),
    r.owner,
    r.kind,
    r.title + " · " + r.due,
    now,
  );
}
if (new Date(now).getUTCDay() === 1) {
  for (const { owner, data } of (
    await sql("select owner,data from preferences")
  ).rows) {
    if (JSON.parse(data).weekly !== "on") continue;
    const summary = (
      await sql(
        "select kind,count(*) total from items where owner=? and kind in ('Tasks','Projects','Reminders','Bills') and done=0 group by kind",
        owner,
      )
    ).rows;
    const title =
      summary.map((x) => x.total + " " + x.kind).join(" · ") || "No open items";
    await sql(
      "insert or ignore into notifications values(?,?,'Weekly',?,?,0)",
      hash(owner + "weekly" + today),
      owner,
      title,
      now,
    );
  }
}
const messages = (
  await sql(
    "select n.*,a.email,p.data from notifications n join admin a on n.owner=a.id left join preferences p on p.owner=n.owner where n.at>?",
    now - 7 * 86400000,
  )
).rows;
for (const n of messages) {
  const prefs = JSON.parse(n.data || "{}");
  const start = prefs.quietStart,
    end = prefs.quietEnd,
    time = new Date().toISOString().slice(11, 16);
  if (
    (prefs.mute || "")
      .split(",")
      .map((x) => x.trim())
      .includes(n.kind) ||
    (start &&
      end &&
      (start < end ? time >= start && time < end : time >= start || time < end))
  )
    continue;
  const targets = [];
  if (prefs.email !== "off" && process.env.RESEND_API_KEY)
    targets.push({ channel: "email" });
  if (prefs.push !== "off")
    for (const d of (
      await sql(
        "select d.* from devices d join sessions s on s.id=d.session where s.owner=? and s.expires>?",
        n.owner,
        now,
      )
    ).rows)
      targets.push({ ...d, channel: d.platform + hash(d.token) });
  for (const target of targets) {
    const channel = target.channel;
    const claimed = await sql(
      "insert into delivery values(?,?,'sending',1,?) on conflict(alert,channel) do update set attempts=attempts+1,status='sending',retry=excluded.retry where status!='sent' and attempts<5 and retry<=?",
      n.id,
      channel,
      now + 600000,
      now,
    );
    if (!claimed.rowsAffected) continue;
    let status = "sent";
    try {
      if (channel === "email")
        await send(n.email, "Centra · " + n.kind, n.title, n.id);
      else await push(target.platform, target.token, n.id);
    } catch {
      status = "failed";
    }
    await sql(
      "update delivery set status=? where alert=? and channel=?",
      status,
      n.id,
      channel,
    );
  }
}
db.close();
