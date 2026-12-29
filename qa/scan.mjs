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
