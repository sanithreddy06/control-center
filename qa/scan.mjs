import { PDFDocument } from "pdf-lib";
import { createCanvas } from "../api/node_modules/@napi-rs/canvas/index.js";
import { extract } from "../api/files.mjs";
import assert from "node:assert/strict";
const c = createCanvas(1500, 260),
  ctx = c.getContext("2d");
ctx.fillStyle = "white";
ctx.fillRect(0, 0, 1500, 260);
ctx.fillStyle = "black";
ctx.font = "48px Arial";
ctx.fillText("2026-01-01  Example Store  -15.75", 48, 135);
const pdf = await PDFDocument.create();
const image = await pdf.embedPng(c.toBuffer("image/png"));
pdf
  .addPage([600, 104])
  .drawImage(image, { x: 0, y: 0, width: 600, height: 104 });
const result = await extract("pdf", Buffer.from(await pdf.save()));
assert.equal(result[1][2], "-15.75");
console.log("Scanned PDF pass");
const table = await PDFDocument.create();
const page = table.addPage();
[
  ["Date", "Description", "Debit", "Credit", "Balance"],
  ["04/01/26", "Shop", "20.00", "", "80.00"],
  ["05/01/26", "Refund", "", "15.00", "95.00"],
].forEach((row, i) =>
  row.forEach((v, j) => {
    if (v) page.drawText(v, { x: 40 + j * 100, y: 600 - i * 25, size: 11 });
  }),
);
const rows = await extract("pdf", Buffer.from(await table.save()));
assert.deepEqual(
  rows.slice(1).map((r) => r[2]),
  ["-20.00", "15.00"],
);
console.log("PDF with blank debit and credit cells passed");
const { readFile } = await import("node:fs/promises");
const locked = await readFile(
  new URL("./fixtures/synthetic-locked.pdf", import.meta.url),
);
await assert.rejects(extract("pdf", locked), { name: "PasswordException" });
const password = Buffer.from("synthetic-test");
const envelope = Buffer.concat([
  Buffer.from([0, password.length]),
  password,
  locked,
]);
const unlocked = await extract("locked-pdf", envelope);
assert.equal(unlocked[1][2], "-34.50");
assert(envelope.subarray(2, 2 + password.length).every((v) => v === 0));
console.log("Encrypted PDF pass");
