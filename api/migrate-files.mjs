import { createClient } from "@libsql/client";
import { readFile, realpath } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
} from "@aws-sdk/client-s3";
import assert from "node:assert/strict";
const env = process.env;
const root = await realpath(process.argv[2]);
const db = createClient({
  url: env.TURSO_DATABASE_URL,
  authToken: env.TURSO_AUTH_TOKEN,
});
const storage = new S3Client({
  region: env.AWS_REGION || "auto",
  endpoint: env.S3_ENDPOINT || undefined,
});
const key = Buffer.from(env.VAULT_KEY || "", "base64");
assert.equal(key.length, 32);
const documents = (
  await db.execute("select payload from archive where source='documents'")
).rows;
let count = 0;
for (const { payload } of documents) {
  const record = JSON.parse(payload);
  assert.ok(
    record.file_path.startsWith(record.user_id + "/") &&
      /^[a-z0-9-]+$/i.test(record.id),
  );
  const path = await realpath(resolve(root, record.file_path));
  assert.ok(path.startsWith(root + sep));
  const original = await readFile(path);
  assert.ok(!record.file_size || original.length === record.file_size);
  const id = "legacy-" + record.id,
    params = { Bucket: env.S3_BUCKET, Key: "centra/" + id };
  const iv = randomBytes(12);
  const encrypt = createCipheriv("aes-256-gcm", key, iv);
  encrypt.setAAD(Buffer.from(id));
  const encrypted = Buffer.concat([
    iv,
    encrypt.update(original),
    encrypt.final(),
    encrypt.getAuthTag(),
  ]);
  try {
    await storage.send(
      new PutObjectCommand({ ...params, Body: encrypted, IfNoneMatch: "*" }),
    );
  } catch (err) {
    if (err.$metadata?.httpStatusCode !== 412) throw err;
  }
  const result = await storage.send(new GetObjectCommand(params));
  const bytes = Buffer.from(await result.Body.transformToByteArray());
  const decrypt = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
  decrypt.setAAD(Buffer.from(id));
  decrypt.setAuthTag(bytes.subarray(-16));
  assert.ok(
    original.equals(
      Buffer.concat([decrypt.update(bytes.subarray(12, -16)), decrypt.final()]),
    ),
    "File verification failed",
  );
  await db.batch(
    [
      {
        sql: "insert or ignore into documents values(?,1,?,?)",
        args: [id, record.name, original.length],
      },
      {
        sql: "insert or ignore into document_meta values(?,?,?,?,?,0)",
        args: [id, "Imported", "", record.category || "Other", ""],
      },
    ],
    "write",
  );
  count++;
}
console.log("Verified encrypted objects", count);
db.close();
