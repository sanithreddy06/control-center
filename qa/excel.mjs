import assert from "node:assert/strict";
import write from "write-excel-file/node";
import { extract } from "../api/files.mjs";
const data = [
  ["date", "description", "amount"],
  ["2026-01-01", "Test", "-2.12"],
].map((r) => r.map((value) => ({ value, type: String })));
const file = await write(data).toBuffer();
assert.deepEqual(
  await extract("xlsx", file),
  data.map((row) => row.map((x) => x.value)),
);
