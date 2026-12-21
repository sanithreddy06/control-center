import { createClient } from "@libsql/client";
import { send } from "./mail.mjs";
const db = createClient({
  url: process.env.TURSO_DATABASE_URL,
  authToken: process.env.TURSO_AUTH_TOKEN,
});
await db.execute(
  "create table if not exists delivered(id text primary key,at integer)",
);
const rows = (
  await db.execute({
    sql: "select items.id,items.title,items.due,admin.email from items join admin on admin.id=items.owner where kind in ('Reminders','Exams','Tasks','Calendar','Domains') and due<>'' and due<=? and done=0 and items.id||due not in (select id from delivered)",
    args: [new Date().toISOString().slice(0, 10)],
  })
).rows;
for (const row of rows) {
  const id = row.id + row.due;
  await send(row.email, "Centra reminder", row.title + " · " + row.due, id);
  await db.execute({
    sql: "insert or ignore into delivered values(?,?)",
    args: [id, Date.now()],
  });
}
db.close();
