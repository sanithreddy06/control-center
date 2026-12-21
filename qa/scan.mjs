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
