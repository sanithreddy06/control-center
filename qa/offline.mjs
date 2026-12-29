import { offline } from "../native/ui/offline.mjs";
import assert from "node:assert/strict";
export async function exercise(token) {
  let disk = {},
    connected = true,
    status,
    drop = false;
  async function send(path, method, data) {
    if (path === "/local") {
      if (data) disk = JSON.parse(JSON.stringify(data));
      return Response.json(disk);
    }
    if (!connected) return new Response(null, { status: 503 });
    const response = await fetch("http://127.0.0.1:43898" + path, {
      method,
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(data),
    });
    if (drop && method === "POST") {
      drop = false;
      connected = false;
      return new Response(null, { status: 503 });
    }
    return response;
  }
  const launch = () => offline(send, (s) => (status = s));
  let client = launch();
  const rows = async () => (await client("/items", "GET")).json();
  const save = async (data) => (await client("/items", "POST", data)).json();
  await rows();
  assert(!disk.items.some((x) => x.kind === "Finance"));
  connected = false;
  const { id } = await save({ kind: "Projects", title: "Local" });
  const task = await save({ kind: "Tasks", title: "Child", project: id });
  const habit = await save({ kind: "Habits", title: "Routine" });
  await client("/habits", "POST", {
    id: habit.id,
    day: "2026-01-01",
    checked: true,
  });
  client = launch();
  const project = (await rows()).find((x) => x.id === id);
  assert.equal(project.title, "Local");
  await save({ ...project, title: "Edited" });
  assert.equal(status.count, 5);
  connected = true;
  drop = true;
  await rows();
  client = launch();
  connected = true;
  const restored = await rows();
  assert.equal(status.count, 0);
  assert.equal(restored.find((x) => x.id === id).title, "Edited");
  assert.equal(restored.find((x) => x.id === task.id).project, id);
  assert(
    (await (await client("/habits", "GET")).json()).some(
      (x) => x.item === habit.id,
    ),
  );
  await client("/finance-cache", "POST", {});
  await rows();
  connected = false;
  await save({ kind: "Finance", title: "Local expense", amount: -140 });
  await client("/items/" + task.id, "DELETE");
  const current = restored.find((x) => x.id === id);
  await save({ ...current, title: "Mine" });
  connected = true;
  assert((await send("/items", "POST", { ...current, title: "Theirs" })).ok);
  const synced = await rows();
  assert(!synced.some((x) => x.id === task.id));
  assert(synced.some((x) => x.title === "Local expense"));
  assert.match(status.issue, /Changed/);
  await client("/resolve", "POST", { copy: true });
  const copies = await rows();
  assert(
    copies.some((x) => x.title === "Mine") &&
      copies.some((x) => x.title === "Theirs"),
  );
  assert.equal(status.count, 0);
  assert.equal(
    (await send("/items/" + id + "?updated=" + current.updated, "DELETE"))
      .status,
    409,
  );
  await client("/finance-cache", "POST", {});
  assert(!JSON.stringify(disk).includes("Local expense"));
  connected = false;
  await rows();
  await assert.rejects(
    save({ kind: "Finance", title: "Not cached", amount: 110 }),
    /finance storage/,
  );
  assert(!JSON.stringify(disk).includes("Not cached"));
  connected = true;
  await client("/finance-cache", "POST", {});
  await rows();
  connected = false;
  const { kinds } = await import("../api/records.mjs");
  const ids = [];
  for (const kind of kinds) {
    const row = { kind, title: "Test " + kind, detail: "First" };
    const { id } = await save(row);
    ids.push(id);
    await save({ ...row, id, detail: "Revised" });
  }
  client = launch();
  const before = await rows();
  assert.equal(
    before.filter((x) => ids.includes(x.id) && x.detail === "Revised").length,
    kinds.length,
  );
  connected = true;
  const after = await rows();
  assert.equal(status.count, 0);
  assert.equal(
    after.filter((x) => ids.includes(x.id) && x.detail === "Revised").length,
    kinds.length,
  );
  connected = false;
  for (const id of ids) await client("/items/" + id, "DELETE");
  connected = true;
  assert(!(await rows()).some((x) => ids.includes(x.id)));
  assert.equal(status.count, 0);
  console.log(
    "Offline create, edit, restart, replay and delete passed for",
    kinds.length,
    "record types",
  );
}
