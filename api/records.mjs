import { createHash, randomUUID } from "node:crypto";
export const kinds =
  "Tasks Notes Projects Habits Calendar Exams Bookmarks Knowledge Domains Sites Finance Budgets Goals Reminders Accounts Bills Subscriptions Milestones".split(
    " ",
  );
const fields =
  "tags folder category priority start stage favorite url frequency registrar registered renewal nameservers dns hosting status account reference type currency bank accountType merchant balance posting_date".split(
    " ",
  );
const date = (s) =>
  typeof s === "string" &&
  /^\d{4}-\d\d-\d\d$/.test(s) &&
  Number.isFinite(Date.parse(s)) &&
  new Date(s).toISOString().slice(0, 10) === s;
export async function records(app, db, sql) {
  await db.batch(
    [
      "create table if not exists attributes(item text primary key, project text, parent text, data text)",
      "create index if not exists by_project on attributes(project)",
      "create table if not exists changes(owner integer,item text,at integer,action text,operation text,unique(owner,operation))",
      "create table if not exists habit_days(owner integer,item text,day text,primary key(owner,item,day))",
    ],
    "write",
  );
  app.post("/transfer", async (req, res) => {
    const { entries } = req.body;
    if (
      !Array.isArray(entries) ||
      entries.length !== 2 ||
      entries[0].id === entries[1].id
    )
      return res.sendStatus(400);
    const tx = await db.transaction("write");
    try {
      const rows = (
        await tx.execute({
          sql: "select i.*,a.data from items i left join attributes a on a.item=i.id where kind='Finance' and owner=? and id in (?,?)",
          args: [req.session.owner, entries[0].id, entries[1].id],
        })
      ).rows;
      if (
        rows.length !== 2 ||
        !rows[0].amount ||
        rows[0].amount !== -rows[1].amount ||
        rows.some(
          (x) => !entries.some((e) => e.id === x.id && e.updated === x.updated),
        )
      )
        return res.sendStatus(409);
      for (const row of rows) {
        const data = JSON.stringify({
          ...JSON.parse(row.data || "{}"),
          type: "transfer",
        });
        await tx.execute({
          sql: "insert into attributes(item,data) values(?,?) on conflict(item) do update set data=excluded.data",
          args: [row.id, data],
        });
        await tx.execute({
          sql: "update items set updated=? where id=?",
          args: [Math.max(Date.now(), row.updated + 1), row.id],
        });
      }
      await tx.commit();
      res.json({ ok: true });
    } finally {
      tx.close();
    }
  });
  app.get("/items", async (req, res) => {
    const rows = (
      await sql(
        "select i.*,a.project,a.parent,a.data from items i left join attributes a on i.id=a.item where owner=? order by updated desc",
        req.session.owner,
      )
    ).rows;
    res.json(
      rows.map(({ data, ...x }) => ({ ...x, ...JSON.parse(data || "{}") })),
    );
  });
  app.get("/history", async (req, res) =>
    res.json(
      (
        await sql(
          "select item,at,action from changes where owner=? order by at desc limit 300",
          req.session.owner,
        )
      ).rows,
    ),
  );
  app.get("/habits", async (req, res) =>
    res.json(
      (
        await sql(
          "select item,day from habit_days where owner=? order by day desc",
          req.session.owner,
        )
      ).rows,
    ),
  );
  app.post("/habits", async (req, res) => {
    const { id, day, checked } = req.body;
    if (!date(day) || typeof checked !== "boolean") return res.sendStatus(400);
    const owner = req.session.owner;
    if (
      !(
        await sql(
          "select id from items where id=? and owner=? and kind='Habits'",
          id,
          owner,
        )
      ).rows.length
    )
      return res.sendStatus(404);
    await sql(
      checked
        ? "insert or ignore into habit_days values(?,?,?)"
        : "delete from habit_days where owner=? and item=? and day=?",
      owner,
      id,
      day,
    );
    res.json({ ok: true });
  });
  app.post("/items", async (req, res) => {
    const body = req.body;
    const {
      id,
      kind,
      title,
      detail = "",
      due = "",
      done = false,
      amount = 0,
      operation = null,
      updated,
    } = body;
    if (
      !kinds.includes(kind) ||
      typeof title !== "string" ||
      !title.trim() ||
      title.length > 500 ||
      typeof detail !== "string" ||
      detail.length > 50000 ||
      (due !== "" && !date(due)) ||
      !Number.isSafeInteger(amount) ||
      (operation !== null && !/^[a-f0-9-]{36}$/i.test(operation))
    )
      return res.sendStatus(400);
    const owner = req.session.owner,
      item = id || (body.localCreate && operation ? operation : randomUUID());
    const tx = await db.transaction("write");
    const run = (sql, ...args) => tx.execute({ sql, args });
    try {
      if (operation) {
        const prior = (
          await run(
            "select item,at from changes where owner=? and operation=?",
            owner,
            operation,
          )
        ).rows[0];
        if (prior) {
          await tx.rollback();
          return res.json({
            id: prior.item,
            updated: prior.at,
            replayed: true,
          });
        }
      }
      const previous = (
        await run(
          "select i.*,a.project,a.parent,a.data from items i left join attributes a on i.id=a.item where owner=? and id=?",
          owner,
          item,
        )
      ).rows[0];
      if (!id && previous) return res.sendStatus(409);
      if (id && !previous) return res.sendStatus(404);
      if (previous && (previous.kind !== kind || updated !== previous.updated))
        return res.sendStatus(409);
      const project =
        body.project === undefined
          ? previous?.project || null
          : body.project || null;
      const parent =
        body.parent === undefined
          ? previous?.parent || null
          : body.parent || null;
      if (
        project &&
        (kind === "Projects" ||
          !(
            await run(
              "select id from items where id=? and owner=? and kind='Projects'",
              project,
              owner,
            )
          ).rows.length)
      )
        return res.sendStatus(400);
      if (
        parent &&
        (kind !== "Tasks" ||
          parent === item ||
          !(
            await run(
              "select i.id from items i left join attributes a on i.id=a.item where i.id=? and i.owner=? and i.kind='Tasks' and a.parent is null",
              parent,
              owner,
            )
          ).rows.length ||
          (await run("select item from attributes where parent=?", item)).rows
            .length)
      )
        return res.sendStatus(400);
      const data = JSON.parse(previous?.data || "{}");
      for (const k of fields)
        if (body[k] !== undefined) {
          if (typeof body[k] !== "string" || body[k].length > 1000)
            return res.sendStatus(400);
          data[k] = body[k];
        }
      const at = Math.max(Date.now(), (previous?.updated || 0) + 1);
      const values = [
        kind,
        title.trim(),
        detail,
        due,
        done ? 1 : 0,
        amount,
        at,
        owner,
        item,
      ];
      if (previous)
        await run(
          "update items set kind=?,title=?,detail=?,due=?,done=?,amount=?,updated=? where owner=? and id=?",
          ...values,
        );
      else
        await run(
          "insert into items(kind,title,detail,due,done,amount,updated,owner,id) values(?,?,?,?,?,?,?,?,?)",
          ...values,
        );
      await run(
        "insert or replace into attributes values(?,?,?,?)",
        item,
        project,
        parent,
        JSON.stringify(data),
      );
      await run(
        "insert into changes values(?,?,?,?,?)",
        owner,
        item,
        at,
        !previous
          ? "created"
          : previous.done !== Number(!!done)
            ? done
              ? "completed"
              : "reopened"
            : "updated",
        operation,
      );
      if (
        done &&
        previous &&
        !previous.done &&
        ["Tasks", "Bills", "Subscriptions", "Reminders"].includes(kind) &&
        due &&
        ["daily", "weekly", "monthly", "yearly"].includes(data.frequency)
      ) {
        const next = new Date(due),
          day = next.getUTCDate();
        if (["monthly", "yearly"].includes(data.frequency)) {
          next.setUTCDate(1);
          next.setUTCMonth(
            next.getUTCMonth() + (data.frequency === "monthly" ? 1 : 12),
          );
          next.setUTCDate(
            Math.min(
              day,
              new Date(
                Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0),
              ).getUTCDate(),
            ),
          );
        } else next.setUTCDate(day + (data.frequency === "daily" ? 1 : 7));
        const following = createHash("sha256")
          .update(JSON.stringify([owner, item, next.toISOString()]))
          .digest("hex")
          .slice(0, 32)
          .replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-");
        if (
          !(await run("select id from items where id=?", following)).rows.length
        ) {
          await run(
            "insert into items values(?,?,?,?,?,?,0,?,null,?)",
            following,
            owner,
            kind,
            title,
            detail,
            next.toISOString().slice(0, 10),
            amount,
            at,
          );
          await run(
            "insert into attributes values(?,?,?,?)",
            following,
            project,
            parent,
            JSON.stringify(data),
          );
        }
      }
      await tx.commit();
      res.json({ id: item, updated: at });
    } finally {
      tx.close();
    }
  });
  app.delete("/items/:id", async (req, res) => {
    const id = req.params.id,
      owner = req.session.owner;
    const version = req.query.updated;
    if (version !== undefined && !/^\d+$/.test(version))
      return res.sendStatus(400);
    const result = await db.batch(
      [
        "update attributes set project=null where project=?",
        "update revisions set project=null where project=?",
        "update attributes set parent=null where parent=?",
        "delete from attributes where item=?",
        "delete from habit_days where item=?",
        "delete from items where id=?",
      ].map((q) => ({
        sql:
          q +
          " and exists(select 1 from items where id=? and owner=? and (? is null or updated=?))",
        args: [id, id, owner, version ?? null, version ?? null],
      })),
      "write",
    );
    if (
      !result.at(-1).rowsAffected &&
      (await sql("select id from items where id=? and owner=?", id, owner)).rows
        .length
    )
      return res.sendStatus(409);
    res.json({ ok: true });
  });
}
