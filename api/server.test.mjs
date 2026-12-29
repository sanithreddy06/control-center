import { createHash } from "node:crypto";
import { promisify } from "node:util";
import { execFile } from "node:child_process";
import { createClient } from "@libsql/client";
import { createServer } from "node:http";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
test("Private workspace integration", async (t) => {
  const dir = mkdtempSync(tmpdir() + "/centra-");
  const objects = new Map();
  let stored;
  const storage = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    if (req.method === "PUT") {
      stored = Buffer.concat(chunks);
      objects.set(req.url.split("?")[0], stored);
    }
    if (req.method === "DELETE") objects.delete(req.url.split("?")[0]);
    res.end(
      req.method === "GET" ? objects.get(req.url.split("?")[0]) : undefined,
    );
  });
  await new Promise((resolve) => storage.listen(0, "127.0.0.1", resolve));
  t.after(() => storage.close());
  const env = {
    ...process.env,
    AWS_REGION: "us-east-1",
    AWS_ACCESS_KEY_ID: "local",
    AWS_SECRET_ACCESS_KEY: crypto.randomUUID(),
    S3_ENDPOINT: "http://127.0.0.1:" + storage.address().port,
    S3_BUCKET: "testing",
    VAULT_KEY: Buffer.alloc(32, 1).toString("base64"),

    RESEND_API_KEY: "",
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
  const meta = { id: doc.id, tags: "sample", folder: "Personal/QA" };
  assert.equal(
    (await call("vault/metadata", { ...meta, project: "not-owned" })).status,
    400,
  );
  assert.equal((await call("vault/metadata", meta)).status, 200);
  const version = await fetch(
    "http://127.0.0.1:43898/vault?name=update&previous=" + doc.id,
    {
      method: "POST",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/octet-stream",
      },
      body: "revised",
    },
  );
  assert.equal(version.status, 200);
  const versions = await (await call("vault")).json();
  const latest = versions.find((x) => x.version === 2);
  assert.equal(latest.series, doc.id);
  assert.equal(latest.tags, "sample");
  assert.equal(
    (await call("vault/metadata", { ...meta, expiry: "2020-01-01" })).status,
    200,
  );
  assert.equal(
    await (await call("vault/" + doc.id)).text(),
    "private contents",
  );
  assert.equal(await (await call("vault/" + latest.id)).text(), "revised");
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
      documents: [
        {
          id: "private",
          user_id: "u",
          file_path: "u/sample.txt",
          name: "Sample",
        },
      ],
      notes: [{ id: "n", title: "Test", user_id: "u" }],
    }),
  );
  for (let i = 0; i < 2; i++)
    execFileSync(process.execPath, ["migrate.mjs", dir + "/source.json"], {
      env,
    });
  assert.equal((await (await call("items")).json()).length, 3);
  const { mkdirSync } = await import("node:fs");
  mkdirSync(dir + "/u");
  writeFileSync(dir + "/u/sample.txt", "private sample");
  await promisify(execFile)(process.execPath, ["migrate-files.mjs", dir], {
    env,
  });
  assert.ok(!stored.includes("private sample"));
  await call("unlock", { password: login.password });
  assert.equal(
    await (await call("vault/legacy-private")).text(),
    "private sample",
  );
  const site = (
    await (
      await call("items", { kind: "Sites", title: "https://example.invalid" })
    ).json()
  ).id;
  const track = (extra = {}) =>
    fetch("http://127.0.0.1:43898/collect", {
      method: "POST",
      headers: { Origin: "https://example.invalid" },
      body: JSON.stringify({
        id: site,
        event: "pageview",
        session: crypto.randomUUID(),
        visitor: crypto.randomUUID(),
        path: "/sample",
        ...extra,
      }),
    });
  assert.equal((await track()).status, 403);
  const db = createClient({ url: env.TURSO_DATABASE_URL });
  await db.execute({
    sql: "insert into verified values(?,?,?)",
    args: [site, "https://example.invalid", Date.now()],
  });
  assert.equal((await track()).status, 204);
  const traffic = await (
    await call("traffic?until=" + (Date.now() + 1000))
  ).json();
  assert.equal(traffic.path[0].views, 1);
  assert.equal((await track({ event: "invalid event" })).status, 400);
  assert.equal((await track({ event: "signup" })).status, 204);
  assert.equal(
    (
      await (
        await call("traffic?group=event&until=" + (Date.now() + 1000))
      ).json()
    ).event.length,
    2,
  );
  assert.equal(
    (await (await call("traffic?from=1&until=2")).json()).path.length,
    0,
  );
  assert.equal((await (await call("stats")).json()).length, 2);
  const other = (
    await (
      await call("items", { kind: "Sites", title: "https://other.invalid" })
    ).json()
  ).id;
  assert.equal((await track({ id: other })).status, 403);
  await db.execute({
    sql: "insert into events select ?,at,event,visitor,session,path,ref,device,browser,os,campaign,country,landing from events where event='pageview'",
    args: [other],
  });
  await db.execute({
    sql: "insert into events select site,1,event,visitor,session,path,ref,device,browser,os,campaign,country,landing from events where site=? and event='pageview'",
    args: [other],
  });
  assert.equal(
    (await db.execute("select sum(total) n from daily_events")).rows[0].n,
    4,
  );
  const summary = await (await call("traffic/overview")).json();
  assert.deepEqual(
    summary.sites.map((x) => x.views),
    [1, 1],
  );
  assert.equal(
    (
      await (
        await call("traffic?site=" + site + "&until=" + (Date.now() + 1000))
      ).json()
    ).path[0].views,
    1,
  );
  const task = {
    kind: "Tasks",
    title: "Recurring",
    frequency: "monthly",
    due: "2024-01-31",
    operation: crypto.randomUUID(),
  };
  const created = await (await call("items", task)).json();
  assert.equal((await (await call("items", task)).json()).replayed, true);
  const changed = {
    ...task,
    ...created,
    operation: crypto.randomUUID(),
    done: true,
  };
  assert.equal((await call("items", changed)).status, 200);
  assert.equal(
    (await call("items", { ...changed, operation: crypto.randomUUID() }))
      .status,
    409,
  );
  assert.equal(
    (await call("items", { ...task, operation: null, project: "missing" }))
      .status,
    400,
  );
  const all = await (await call("items")).json();
  assert.ok(all.some((x) => x.due === "2024-02-29"));
  for (const done of [false, true]) {
    const current = (await (await call("items")).json()).find(
      (x) => x.id === created.id,
    );
    assert.equal(
      (
        await call("items", {
          ...task,
          id: created.id,
          updated: current.updated,
          done,
          operation: crypto.randomUUID(),
        })
      ).status,
      200,
    );
  }
  assert.equal(
    (await (await call("items")).json()).filter((x) => x.due === "2024-02-29")
      .length,
    1,
  );
  for (let i = 0; i < 2; i++)
    execFileSync(process.execPath, ["jobs.mjs"], { env });
  assert.equal(
    (await db.execute("select sum(total) n from daily_events")).rows[0].n,
    3,
  );
  const inbox = await (await call("notifications")).json();
  assert.equal(inbox.filter((x) => x.kind === "Vault").length, 0);
  assert.equal(inbox.length, 1);
  assert.equal(
    (await call("notifications", { id: inbox[0].id, seen: true })).status,
    200,
  );
  assert.equal((await (await call("notifications")).json())[0].seen, 1);
  assert.equal((await call("settings", { lead: "3" })).status, 200);
  const inThree = new Date(Date.now() + 3 * 86400000)
    .toISOString()
    .slice(0, 10);
  await call("items", {
    kind: "Bills",
    title: "Upcoming synthetic bill",
    due: inThree,
  });
  const runScheduler = () =>
    promisify(execFile)(process.execPath, ["scheduler.mjs", "--once"], {
      env: { ...env, MONITOR_ORIGINS: "" },
    });
  await runScheduler();
  await runScheduler();
  const automation = await (await call("automation")).json();
  assert.equal(automation.runs.length, 2);
  assert.ok(automation.runs.every((r) => r.status === "success"));
  const reminders = await (await call("notifications")).json();
  assert.equal(reminders.filter((r) => r.kind === "Bills").length, 1);
  await db.execute({
    sql: "insert into delivery values(?, 'email','failed',5,0)",
    args: [inbox[0].id],
  });
  assert.equal(
    (await (await call("automation/retry", { id: inbox[0].id })).json()).queued,
    1,
  );
  assert.equal(
    (await (await call("automation/retry", { id: inbox[0].id })).json()).queued,
    0,
  );
  const fixture = dir + "/provider.mjs";
  writeFileSync(
    fixture,
    `
  import {syncBuiltinESMExports} from "node:module"
  import https from "node:https"
  import {EventEmitter} from "node:events"
  import dns from "node:dns/promises"
  dns.lookup=async()=>({address:"192.0.2.3"})
  https.request=(url,options,callback)=>{
    if(url.hostname!=="example.invalid")throw Error("Unexpected fixture")
    const request=new EventEmitter()
    request.end=()=>callback({statusCode:Number(process.env.PROBE),resume(){},socket:{getPeerCertificate:()=>({valid_to:new Date(Date.now()+86400000*2).toUTCString()})}})
    return request
  }
  syncBuiltinESMExports()
  globalThis.fetch=async(url,opts)=>{
    if(url!=="https://api.resend.com/emails"||!opts.headers["Idempotency-Key"]||JSON.parse(opts.body).to!=="test@example.invalid")throw Error("Unexpected mail")
    return new Response("{}",{status:Number(process.env.MAIL)})
  }
  `,
  );
  const job = (name, params) =>
    promisify(execFile)(
      process.execPath,
      ["--import", fixture, name + ".mjs"],
      { env: { ...env, ...params } },
    );
  const mockSend = (MAIL) =>
    job("jobs", {
      MAIL: String(MAIL),
      EMAIL_FROM: "test@example.invalid",
      RESEND_API_KEY: "stub",
    });
  await mockSend(429);
  const deliveries = async () =>
    (await db.execute("select * from delivery where channel='email'")).rows;
  assert.ok(
    (await deliveries()).every(
      (r) => r.status === "failed" && r.attempts === 1 && r.retry > Date.now(),
    ),
  );
  await db.execute("update delivery set retry=0");
  await mockSend(200);
  await mockSend(200);
  assert.ok(
    (await deliveries()).every((r) => r.status === "sent" && r.attempts === 2),
  );
  for (const PROBE of ["503", "200", "200"])
    await job("monitor", { PROBE, MONITOR_ORIGINS: "https://example.invalid" });
  const health = (await (await call("traffic/overview")).json()).health[0];
  assert.equal(health.samples, 3);
  assert.equal(health.good, 2);
  assert.ok(health.failure && health.success);
  const notices = await (await call("notifications")).json();
  assert.equal(notices.filter((n) => n.kind === "Sites").length, 2);
  assert.equal(notices.filter((n) => n.kind === "TLS").length, 1);
  const entries = [];
  for (const amount of [500, -500])
    entries.push(
      await (
        await call("items", { kind: "Finance", title: "Move", amount })
      ).json(),
    );
  assert.equal((await call("transfer", { entries })).status, 200);
  assert.equal((await call("transfer", { entries })).status, 409);
  assert.equal(
    (await (await call("items")).json()).filter((x) => x.type === "transfer")
      .length,
    2,
  );
  const duplicateData = {
    account: "Cash",
    csv: "Date,Description,Amount\n2026-03-21,Cafe,-32\n2026-03-21,Cafe,-32",
  };
  const possible = await (await call("import", duplicateData)).json();
  assert.equal(possible.duplicates.length, 1);
  const confirmed = {
    ...duplicateData,
    commit: true,
    include: [possible.duplicates[0].choice],
  };
  assert.equal((await (await call("import", confirmed)).json()).count, 2);
  assert.equal((await (await call("import", confirmed)).json()).count, 0);
  await (await import("../qa/offline.mjs")).exercise(token);
  const recovery = crypto.randomUUID(),
    newPassword = crypto.randomUUID();
  await db.execute({
    sql: "insert into recovery values(1,?,?)",
    args: [
      createHash("sha256").update(recovery).digest("hex"),
      Date.now() + 60000,
    ],
  });
  assert.equal(
    (await call("reset", { code: recovery, password: newPassword })).status,
    200,
  );
  assert.equal((await call("items")).status, 401);
  assert.equal(
    (await call("reset", { code: recovery, password: newPassword })).status,
    401,
  );
  assert.equal((await call("login", login)).status, 401);
  token = (
    await (await call("login", { ...login, password: newPassword })).json()
  ).token;
  assert.ok(token);
  const extra = (
    await (await call("login", { ...login, password: newPassword })).json()
  ).token;
  const next = crypto.randomUUID();
  assert.equal(
    (await call("settings/password", { current: "invalid", password: next }))
      .status,
    403,
  );
  assert.equal(
    (await call("settings/password", { current: newPassword, password: next }))
      .status,
    200,
  );
  assert.equal(
    (await call("items", undefined, { Authorization: "Bearer " + extra }))
      .status,
    401,
  );
  assert.equal(
    (await call("notifications/read", { through: Date.now() })).status,
    200,
  );
  assert.ok((await (await call("notifications")).json()).every((x) => x.seen));
  const secret = crypto.randomUUID();
  const saved = await call("settings/backup", { secret });
  assert.equal(saved.status, 200);
  const { archive } = await saved.json();
  assert.equal(
    (await call("settings/backup", { secret: next, archive })).status,
    422,
  );
  assert.equal(
    (
      await call("settings/backup", {
        secret,
        archive: archive.slice(0, -6) + "AAAAAA",
      })
    ).status,
    422,
  );
  await db.execute({ sql: "delete from items where id=?", args: [other] });
  await db.execute({
    sql: "delete from attributes where item=?",
    args: [other],
  });
  const preview = await (
    await call("settings/backup", { secret, archive })
  ).json();
  assert.equal(preview.missing, 1);
  assert.equal(
    (
      await db.execute({
        sql: "select id from items where id=?",
        args: [other],
      })
    ).rows.length,
    0,
  );
  for (const missing of [1, 0])
    assert.equal(
      (
        await (
          await call("settings/backup", { secret, archive, commit: true })
        ).json()
      ).missing,
      missing,
    );
  db.close();
  assert.equal((await call("logout", {})).status, 200);
  assert.equal((await call("items")).status, 401);
});
