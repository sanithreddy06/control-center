import {
  randomBytes,
  createCipheriv,
  createDecipheriv,
  randomUUID,
} from "node:crypto";
import argon from "argon2";
import { rateLimit } from "express-rate-limit";
import { kinds } from "./records.mjs";
const derive = (secret, salt) =>
  argon.hash(secret, {
    type: argon.argon2id,
    salt,
    hashLength: 32,
    memoryCost: 65536,
    timeCost: 3,
    parallelism: 1,
    raw: true,
  });
const validDate = (s) =>
  typeof s === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  Number.isFinite(Date.parse(s)) &&
  new Date(s).toISOString().slice(0, 10) === s;
const validId = (s) => typeof s === "string" && /^[\w-]{1,160}$/.test(s);
function validate(items, days) {
  if (
    !Array.isArray(items) ||
    !Array.isArray(days) ||
    items.length + days.length > 10000
  )
    return false;
  const map = new Map(items.map((x) => [x.id, x.kind]));
  return (
    items.length === map.size &&
    items.every(
      (x) =>
        validId(x.id) &&
        kinds.includes(x.kind) &&
        typeof x.title === "string" &&
        x.title.length <= 500 &&
        typeof x.detail === "string" &&
        x.detail.length <= 50000 &&
        (!x.due || validDate(x.due)) &&
        [0, 1].includes(x.done) &&
        Number.isSafeInteger(x.amount) &&
        (!x.fingerprint || /^[a-f0-9]{64}$/.test(x.fingerprint)) &&
        (!x.project || map.get(x.project) === "Projects") &&
        (!x.parent ||
          (x.kind === "Tasks" &&
            x.id !== x.parent &&
            map.get(x.parent) === "Tasks")) &&
        (!x.data ||
          Object.entries(JSON.parse(x.data)).every(
            ([k, v]) =>
              /^(tags|folder|category|priority|start|stage|favorite|url|frequency|registrar|registered|renewal|nameservers|dns|hosting|status|account|reference|type|currency|bank|accountType|merchant|balance|posting_date|statement)$/.test(
                k,
              ) &&
              typeof v === "string" &&
              v.length <= 1000,
          )),
    ) &&
    days.every((x) => map.get(x.item) === "Habits" && validDate(x.day))
  );
}
export function backups(app, db, sql) {
  app.post(
    "/settings/backup",
    rateLimit({ windowMs: 600000, limit: 12 }),
    async (req, res) => {
      const { secret, archive, commit } = req.body;
      if (
        typeof secret !== "string" ||
        secret.length < 16 ||
        secret.length > 512
      )
        return res.sendStatus(400);
      const owner = req.session.owner;
      const email = (await sql("select email from admin where id=?", owner))
        .rows[0].email;
      if (archive === undefined) {
        const [records, habits] = await db.batch(
          [
            {
              sql: "select i.id,i.kind,i.title,i.detail,i.due,i.done,i.amount,i.fingerprint,a.project,a.parent,a.data from items i left join attributes a on a.item=i.id where i.owner=?",
              args: [owner],
            },
            {
              sql: "select item,day from habit_days where owner=?",
              args: [owner],
            },
          ],
          "read",
        );
        if (!validate(records.rows, habits.rows)) return res.sendStatus(422);
        const input = Buffer.from(
          JSON.stringify({
            version: 1,
            email,
            items: records.rows,
            days: habits.rows,
          }),
        );
        if (input.length > 740000) return res.sendStatus(413);
        const salt = randomBytes(16),
          iv = randomBytes(12),
          key = await derive(secret, salt);
        const cipher = createCipheriv("aes-256-gcm", key, iv);
        const data = Buffer.concat([
          salt,
          iv,
          cipher.update(input),
          cipher.final(),
          cipher.getAuthTag(),
        ]);
        key.fill(0);
        input.fill(0);
        return res.json({ archive: data.toString("base64") });
      }
      let decoded;
      try {
        if (typeof archive !== "string") throw Error();
        const raw = Buffer.from(archive, "base64");
        const key = await derive(secret, raw.subarray(0, 16));
        const decipher = createDecipheriv(
          "aes-256-gcm",
          key,
          raw.subarray(16, 28),
        );
        key.fill(0);
        decipher.setAuthTag(raw.subarray(-16));
        decoded = JSON.parse(
          Buffer.concat([
            decipher.update(raw.subarray(28, -16)),
            decipher.final(),
          ]).toString(),
        );
        if (
          decoded.version !== 1 ||
          decoded.email !== email ||
          !validate(decoded.items, decoded.days)
        )
          throw Error();
      } catch {
        return res.sendStatus(422);
      }
      const tx = await db.transaction("write");
      try {
        const run = (sql, ...args) => tx.execute({ sql, args });
        const current = (
          await run("select id,fingerprint from items where owner=?", owner)
        ).rows;
        const ids = new Set(current.map((x) => x.id)),
          prints = new Set(current.map((x) => x.fingerprint));
        const missing = decoded.items.filter(
          (x) =>
            !ids.has(x.id) && (!x.fingerprint || !prints.has(x.fingerprint)),
        );
        const summary = {
          missing: missing.length,
          skipped: decoded.items.length - missing.length,
        };
        if (commit !== true) {
          await tx.rollback();
          return res.json(summary);
        }
        const stamp = Date.now(),
          remap = new Map(missing.map((x) => [x.id, randomUUID()]));
        // Keep the original record key for repeatable restores. Never inherit verification of deleted sites.
        for (const x of missing) {
          if (x.kind === "Sites")
            await run(
              "delete from verified where id=? and not exists(select 1 from items where id=?)",
              x.id,
              x.id,
            );
          await run(
            "insert into items values(?,?,?,?,?,?,?,?,?,?)",
            x.id,
            owner,
            x.kind,
            x.title,
            x.detail,
            x.due || "",
            x.done,
            x.amount,
            x.fingerprint || null,
            stamp,
          );
          await run(
            "insert into attributes values(?,?,?,?)",
            x.id,
            x.project || null,
            x.parent || null,
            x.data || "{}",
          );
          await run(
            "insert into changes values(?,?,?,?,?)",
            owner,
            x.id,
            stamp,
            "restored",
            remap.get(x.id),
          );
        }
        for (const day of decoded.days)
          if (remap.has(day.item))
            await run(
              "insert or ignore into habit_days values(?,?,?)",
              owner,
              day.item,
              day.day,
            );
        await run("insert into audit values('records restored',?)", stamp);
        await tx.commit();
        res.json(summary);
      } finally {
        tx.close();
      }
    },
  );
}
