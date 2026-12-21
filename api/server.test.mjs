import { createServer } from "node:http";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
test("Private workspace integration", async (t) => {
  const dir = mkdtempSync(tmpdir() + "/centra-");
  let stored;
  const storage = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    if (req.method === "PUT") stored = Buffer.concat(chunks);
    if (req.method === "DELETE") stored = undefined;
    res.end(req.method === "GET" ? stored : undefined);
  });
  await new Promise((resolve) => storage.listen(0, "127.0.0.1", resolve));
  t.after(() => storage.close());
  const env = {
    AWS_REGION: "us-east-1",
    AWS_ACCESS_KEY_ID: "local",
    AWS_SECRET_ACCESS_KEY: crypto.randomUUID(),
    S3_ENDPOINT: "http://127.0.0.1:" + storage.address().port,
    S3_BUCKET: "testing",
    VAULT_KEY: Buffer.alloc(32, 1).toString("base64"),

    ...process.env,
    PORT: "43898",
    WEB_ORIGIN: "http://localhost:3000",
    TURSO_DATABASE_URL: "file:" + dir + "/test.db",
    TURSO_AUTH_TOKEN: "",
    BOOTSTRAP_EMAIL: "test@example.invalid",
    BOOTSTRAP_PASSWORD: crypto.randomUUID(),
  };
  const child = spawn(process.execPath, ["server.mjs"], {
    env,
    stdio: "inherit",
  });
  t.after(() => {
    child.kill();
    rmSync(dir, { recursive: true, force: true });
  });
  let token = "";
  const call = (path, data, headers = {}) =>
    fetch("http://127.0.0.1:43898/" + path, {
      method: data ? "POST" : "GET",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + token,
        ...headers,
      },
      body: JSON.stringify(data),
    });
  for (let i = 0; i < 60; i++) {
    try {
      if ((await call("health")).ok) break;
    } catch {}
    await delay(100);
  }
  assert.equal((await call("items")).status, 401);
  const login = {
    email: env.BOOTSTRAP_EMAIL,
    password: env.BOOTSTRAP_PASSWORD,
  };
  assert.equal(
    (await call("login", login, { Origin: "https://untrusted.invalid" }))
      .status,
    403,
  );
  assert.equal(
    (await call("login", { ...login, password: "bad" })).status,
    401,
  );
  token = (await (await call("login", login)).json()).token;
  assert.ok(token);
  assert.equal((await call("vault")).status, 403);
  assert.equal(
    (await call("unlock", { password: login.password })).status,
    200,
  );
  const upload = await fetch("http://127.0.0.1:43898/vault?name=example", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/octet-stream",
    },
    body: "private contents",
  });
  assert.equal(upload.status, 200);
  assert.ok(!stored.includes("private contents"));
  const [doc] = await (await call("vault")).json();
  assert.equal(
    await (await call("vault/" + doc.id)).text(),
    "private contents",
  );
  await call("vault/lock", {});
  assert.equal((await call("vault/" + doc.id)).status, 403);

  assert.equal(
    (await call("items", { kind: "Tasks", title: "Test" })).status,
    200,
  );
  const csv = "date,description,amount,reference\n2026-01-01,Sample,-12.34,a";
  const data = { csv, account: "example" };
  assert.equal((await (await call("import", data)).json()).count, 1);
  assert.equal(
    (
      await call("import", {
        ...data,
        commit: true,
        csv: csv + "\ninvalid,row,x,y",
      })
    ).status,
    400,
  );
  assert.equal((await (await call("items")).json()).length, 1);
  assert.equal((await call("import", { ...data, commit: true })).status, 200);
  assert.equal(
    (await (await call("import", data)).json()).duplicates.length,
    1,
  );
  assert.equal((await (await call("items")).json())[0].amount, -1234);
  writeFileSync(
    dir + "/source.json",
    JSON.stringify({
      users: [{ id: "u", email: login.email }],
      notes: [{ id: "n", title: "Test", user_id: "u" }],
    }),
  );
  for (let i = 0; i < 2; i++)
    execFileSync(process.execPath, ["migrate.mjs", dir + "/source.json"], {
      env,
    });
  assert.equal((await (await call("items")).json()).length, 3);
  await call("items", { kind: "Sites", title: "https://example.invalid" });
  const track = await fetch("http://127.0.0.1:43898/collect", {
    method: "POST",
    headers: { Origin: "https://example.invalid" },
    body: "pageview",
  });
  assert.equal(track.status, 204);
  assert.equal((await (await call("stats")).json())[0].total, 1);
  assert.equal((await call("logout", {})).status, 200);
  assert.equal((await call("items")).status, 401);
});
