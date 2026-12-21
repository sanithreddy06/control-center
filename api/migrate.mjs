// Input is a private JSON export keyed by table name. Source is never written.
import { readFileSync } from "node:fs";
import { createClient } from "@libsql/client";
import assert from "node:assert/strict";
const source = JSON.parse(readFileSync(process.argv[2], "utf8"));
const db = createClient({
  url: process.env.TURSO_DATABASE_URL,
  authToken: process.env.TURSO_AUTH_TOKEN,
});
const user = source.users[0];
assert.equal(source.users.length, 1);
const admin = (await db.execute("select id,email from admin")).rows[0];
assert.ok(
  user.id && admin.email === user.email.toLowerCase(),
  "Check source owner",
);
const types = {
  todos: "Tasks",
  notes: "Notes",
  calendar_events: "Calendar",
  bookmarks: "Bookmarks",
  exams: "Exams",
};
const batch = [
  "create table if not exists archive(source text,id text,payload text,primary key(source,id))",
];
const pending = [];
for (const [table, rows] of Object.entries(source)) {
  assert.ok(Array.isArray(rows));
  for (const record of rows) {
    assert.ok(record.id);
    if (types[table] || table === "documents" || record.user_id)
      assert.ok(record.user_id === user.id);
    const copy = { ...record };
    if (table === "users") {
      delete copy.password_hash;
      delete copy.vault_password_hash;
    }
    const payload = JSON.stringify(copy);
    batch.push({
      sql: "insert or ignore into archive values(?,?,?)",
      args: [table, record.id, payload],
    });
    pending.push([table, record.id, payload]);
    if (types[table])
      batch.push({
        sql: "insert or ignore into items values(?,?,?,?,?,?,?,?,?,?)",
        args: [
          table + "-" + record.id,
          admin.id,
          types[table],
          record.title || record.name || "Untitled",
          [
            record.url,
            record.subject,
            record.description,
            record.content,
            record.notes,
          ]
            .filter(Boolean)
            .join("\n"),
          record.due_date || record.exam_date || record.event_date || "",
          Number(!!record.is_completed),
          0,
          null,
          Date.parse(record.updated_at) || Date.now(),
        ],
      });
  }
}
assert.equal(
  new Set(pending.map(([t, id]) => t + ":" + id)).size,
  pending.length,
);
await db.batch(batch, "write");
for (const [table, id, payload] of pending) {
  const row = (
    await db.execute({
      sql: "select payload from archive where source=? and id=?",
      args: [table, id],
    })
  ).rows[0];
  assert.ok(row?.payload === payload, "Archive mismatch");
  if (types[table])
    assert.equal(
      (
        await db.execute({
          sql: "select id from items where id=? and owner=?",
          args: [table + "-" + id, admin.id],
        })
      ).rows.length,
      1,
    );
}
console.log("Validated archive rows:", pending.length);
db.close();
