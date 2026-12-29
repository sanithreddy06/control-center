import { createServer } from "node:http";
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { PDFDocument } from "pdf-lib";
import { extract } from "../api/files.mjs";
import assert from "node:assert/strict";
const pdf = await PDFDocument.create();
pdf.addPage().drawText("2026-01-01 Test -15.75 abc");
assert.equal(
  (await extract("pdf", Buffer.from(await pdf.save())))[1][2],
  "-15.75",
);
console.log("PDF pass");
const env = {
  ...process.env,
  BOOTSTRAP_EMAIL: "qa@example.invalid",
  BOOTSTRAP_PASSWORD: crypto.randomUUID(),
  TURSO_DATABASE_URL: "file:/tmp/" + crypto.randomUUID() + ".db",
  AUTH_SECRET: crypto.randomUUID(),
  PORT: "4000",
};
const api = spawn("node", ["api/server.mjs"], {
  cwd: "..",
  env,
  stdio: "inherit",
});
const web = spawn(
  "node",
  ["node_modules/next/dist/bin/next", "start", "-p", "3000"],
  { cwd: "..", env, stdio: "inherit" },
);
let browser;
try {
  await delay(1800);
  if (api.exitCode !== null || web.exitCode !== null)
    throw Error("Server unavailable");
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const p = await browser.newPage();
  p.setDefaultTimeout(15000);
  const errors = [];
  p.on("pageerror", (error) => errors.push(error.message));
  const tracking = await browser.newPage();
  const events = [];
  await tracking.route("http://localhost:4000/collect", (route) => {
    events.push(JSON.parse(route.request().postData()));
    return route.fulfill({ status: 204 });
  });
  const fixture = createServer((_, res) => {
    res.setHeader("content-type", "text/html");
    res.end(
      '<script src="http://localhost:4000/centra.js" data-site="sample" data-api="http://localhost:4000"></script>',
    );
  });
  await new Promise((resolve) => fixture.listen(0, "127.0.0.1", resolve));
  try {
    await tracking.goto(
      "http://127.0.0.1:" +
        fixture.address().port +
        "/check/123?private=hidden",
    );
  } finally {
    fixture.close();
  }
  await tracking.evaluate(() => {
    window.centra("download");
    history.pushState({}, "", "/second");
  });
  await tracking.waitForLoadState("networkidle");
  assert.deepEqual(
    events.map((x) => x.event),
    ["pageview", "download", "pageview"],
  );
  assert.equal(events[0].path, "/check/_");
  assert(!JSON.stringify(events).includes("hidden"));
  await tracking.close();
  console.log(
    "Independent tracking snippet, path privacy and SPA events passed",
  );
  await p.goto("http://localhost:3000", { waitUntil: "domcontentloaded" });
  await p.fill("[name=email]", env.BOOTSTRAP_EMAIL);
  await p.fill("[name=password]", env.BOOTSTRAP_PASSWORD);
  await p.getByText("Sign in", { exact: true }).click();
  await p.getByText("New", { exact: true }).click();
  await p.fill("[name=title]", "QA example");
  await p.getByText("Save", { exact: true }).click();
  await p.getByText("QA example", { exact: true }).waitFor();
  await p.reload();
  await p.getByText("QA example", { exact: true }).waitFor();
  const tab = async (name) =>
    p.locator("aside").getByText(name, { exact: true }).click();
  const create = async (title) => {
    await p.getByText("New", { exact: true }).click();
    await p.fill("[name=title]", title);
    await p.getByText("Save", { exact: true }).click();
    await p.locator("dialog").waitFor({ state: "hidden" });
  };
  await tab("Projects");
  await create("QA Project");
  await p.locator("summary").first().click();
  await p.getByText("Add task", { exact: true }).click();
  await p.fill("[name=title]", "Project Task");
  await p.getByText("Save", { exact: true }).click();
  await p.locator(".board").getByText("Project Task").waitFor();
  await p.locator(".board select").first().selectOption("Done");
  await p.locator("summary").filter({ hasText: "1/1" }).waitFor();
  await tab("Notes");
  await p.getByText("New", { exact: true }).click();
  await p.fill("[name=title]", "Reference note");
  await p.fill("[name=detail]", "# Heading\n**Read** <script>unsafe</script>");
  await p.fill("[name=folder]", "Library");
  await p.getByText("Preview formatting").click();
  await p.locator(".note-preview b").getByText("Read").waitFor();
  assert.equal(await p.locator(".note-preview script").count(), 0);
  await p.getByText("Save", { exact: true }).click();
  await p.getByLabel("Filter by folder").selectOption("Library");
  await p.getByText("Reference note", { exact: true }).waitFor();
  await tab("Calendar");
  await p.locator(".dates button").nth(12).click();
  await p.getByText(/Add event on/).click();
  assert.match(await p.inputValue("dialog [name=due]"), /^\d{4}-\d{2}-\d{2}$/);
  await p.locator("dialog").getByText("Cancel").click();
  await tab("Habits");
  await create("QA Habit");
  await p.locator(".week button").last().click();
  await p.locator(".week button[aria-pressed=true]").waitFor();
  await tab("Finance");
  await p.getByText("New", { exact: true }).click();
  await p.fill("[name=title]", "Local QA");
  await p.fill("[name=amount]", "-12.34");
  await p.fill("[name=due]", "2026-01-01");
  await p.fill("[name=account]", "Sample");
  await p.getByText("Save", { exact: true }).click();
  await p
    .getByText("Local QA", { exact: true })
    .first()
    .waitFor({ state: "attached" });
  const importFile = async () => {
    p.once("dialog", (dialog) => dialog.accept("Sample"));
    await p
      .locator("input[type=file]")
      .first()
      .setInputFiles({
        name: "bank.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(
          "Date,Narration,Withdrawal Amt.,Deposit Amt.\n02/01/2026,Statement QA,85.50,",
        ),
      });
    await p
      .getByRole("dialog")
      .getByText(/Statement QA/)
      .waitFor();
  };
  await importFile();
  await p.getByRole("button", { name: "Import 1", exact: true }).click();
  await p.getByText("Statement QA", { exact: true }).first().waitFor();
  await importFile();
  await p.getByText(/1 possible duplicates skipped/).waitFor();
  await p.getByRole("button", { name: "Cancel" }).click();
  await p.fill("#statement-password", "synthetic-test");
  p.once("dialog", (dialog) => dialog.accept("Sample"));
  await p
    .locator("input[type=file]")
    .first()
    .setInputFiles("fixtures/synthetic-locked.pdf");
  await p.getByRole("dialog").getByText(/Cafe/).waitFor();
  assert.equal(await p.inputValue("#statement-password"), "");
  await p.getByRole("button", { name: "Cancel" }).click();
  console.log("Browser password-protected statement passed");
  await tab("Settings");
  await p.getByText("Backup and recovery").click();
  const passphrase = crypto.randomUUID();
  await p.fill("[name=secret]", passphrase);
  const download = p.waitForEvent("download");
  await p.getByText("Create backup or preview selected file").click();
  const backup = await download;
  await p.fill("[name=secret]", passphrase);
  await p.locator("[name=archive]").setInputFiles(await backup.path());
  await p.getByText("Create backup or preview selected file").click();
  await p.getByText("No missing records.").waitFor();
  console.log("Encrypted backup round trip passed");
  await p.getByText("Hide dashboard sections").click();
  await p.locator("input[name=dashboard][value=Sites]").check();
  await p.fill("[name=name]", "Testing");
  await p.getByText("Save preferences").click();
  await p.getByText("Saved", { exact: true }).waitFor();
  await tab("Today");
  await p
    .getByText(/Testing/)
    .first()
    .waitFor();
  assert.equal(await p.locator(".overview").getByText("Sites").count(), 0);
  await tab("Notifications");
  await p.getByText("Unread only").click();
  await p.getByText("Show all").waitFor();
  await tab("Sites");
  await p.getByLabel("Group traffic by").selectOption("day");
  await tab("Today");
  await p.keyboard.press("Control+k");
  await p.locator("dialog").waitFor();
  await p.keyboard.press("Escape");
  console.log("Project, habit, finance, preferences and palette passed");
  await p.setViewportSize({ width: 390, height: 844 });
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= 390));
  for (const name of [
    "Tasks",
    "Notes",
    "Projects",
    "Habits",
    "Calendar",
    "Exams",
    "Bookmarks",
    "Knowledge",
    "Domains",
    "Sites",
    "Finance",
    "Budgets",
    "Goals",
    "Reminders",
    "Vault",
    "Accounts",
    "Bills",
    "Subscriptions",
    "Milestones",
    "Notifications",
    "Settings",
  ]) {
    await tab(name);
    await p.getByRole("heading", { name, exact: true }).first().waitFor();
    assert(
      await p.evaluate(() => document.documentElement.scrollWidth <= 390),
      "Mobile overflow in " + name,
    );
  }
  assert.deepEqual(errors, []);
  console.log("Mobile checks passed for every workspace module");
  await p.getByText("Sign out").click();
  await p.getByText("Sign in", { exact: true }).waitFor();
  console.log("Web smoke pass");
} finally {
  api.kill();
  web.kill();
  await browser?.close();
}
