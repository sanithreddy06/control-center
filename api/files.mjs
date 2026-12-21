import { fileURLToPath } from "node:url";
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";
import { readSheet } from "read-excel-file/node";
import {
  randomUUID,
  createCipheriv,
  createDecipheriv,
  randomBytes,
} from "node:crypto";
import argon from "argon2";
import express from "express";
import { rateLimit } from "express-rate-limit";
const env = process.env;
const storage = new S3Client({
  region: env.AWS_REGION || "auto",
  endpoint: env.S3_ENDPOINT || undefined,
});
const key = Buffer.from(env.VAULT_KEY || "", "base64");
const raw = express.raw({ type: "application/octet-stream", limit: "8mb" });
export async function files(app, sql) {
  await sql(
    "create table if not exists documents(id text primary key, owner integer,name text,bytes integer)",
  );
  await sql(
    "create table if not exists unlocked(session text primary key,expiry integer)",
  );
  app.post("/extract/:type", raw, async (req, res) => {
    try {
      const rows = await extract(req.params.type, req.body);
      if (rows.length < 2 || rows.length > 1001) return res.sendStatus(422);
      res.json({
        csv: rows
          .map((row) =>
            row
              .map(
                (value) =>
                  '"' +
                  String(
                    value instanceof Date
                      ? value.toISOString().slice(0, 10)
                      : (value ?? ""),
                  ).replaceAll('"', '""') +
                  '"',
              )
              .join(","),
          )
          .join("\n"),
      });
    } catch {
      res.sendStatus(422);
    }
  });
  app.post(
    "/unlock",
    rateLimit({ limit: 5, windowMs: 900000 }),
    async (req, res) => {
      if (key.length !== 32 || !env.S3_BUCKET) return res.sendStatus(503);
      const user = (
        await sql("select hash from admin where id=?", req.session.owner)
      ).rows[0];
      if (
        typeof req.body.password !== "string" ||
        !(await argon.verify(user.hash, req.body.password))
      )
        return res.sendStatus(403);
      await sql(
        "insert or replace into unlocked values(?,?)",
        req.session.id,
        Date.now() + 900000,
      );
      res.json({ ok: true });
    },
  );
  app.use("/vault", async (req, res, next) => {
    if (
      !(
        await sql(
          "select session from unlocked where session=? and expiry>?",
          req.session.id,
          Date.now(),
        )
      ).rows.length
    )
      return res.sendStatus(403);
    next();
  });
  app.post("/vault/lock", async (req, res) => {
    await sql("delete from unlocked where session=?", req.session.id);
    res.json({ ok: true });
  });
  await sql(
    "create table if not exists document_meta(item text primary key, folder text,tags text,category text,expiry text,starred integer)",
  );
  app.post("/vault/metadata", async (req, res) => {
    const {
      id,
      folder = "",
      tags = "",
      category = "",
      expiry = "",
      starred,
    } = req.body;
    if (
      ![folder, tags, category, expiry].every(
        (x) => typeof x === "string" && x.length < 500,
      )
    )
      return res.sendStatus(400);
    const result = await sql(
      "insert or replace into document_meta select id,?,?,?,?,? from documents where id=? and owner=?",
      folder,
      tags,
      category,
      expiry,
      starred ? 1 : 0,
      id,
      req.session.owner,
    );
    if (!result.rowsAffected) return res.sendStatus(404);
    res.json({ ok: true });
  });
  app.get("/vault", async (req, res) =>
    res.json(
      (
        await sql(
          "select d.*,m.* from documents d left join document_meta m on m.item=d.id where d.owner=?",
          req.session.owner,
        )
      ).rows,
    ),
  );
  app.post("/vault", raw, async (req, res) => {
    const name = req.query.name;
    if (
      typeof name !== "string" ||
      !name ||
      name.length > 240 ||
      !Buffer.isBuffer(req.body)
    )
      return res.sendStatus(400);
    const id = randomUUID(),
      iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(Buffer.from(id));
    const body = Buffer.concat([
      iv,
      cipher.update(req.body),
      cipher.final(),
      cipher.getAuthTag(),
    ]);
    const params = { Bucket: env.S3_BUCKET, Key: "centra/" + id };
    await storage.send(new PutObjectCommand({ ...params, Body: body }));
    try {
      await sql(
        "insert into documents values(?,?,?,?)",
        id,
        req.session.owner,
        name,
        req.body.length,
      );
    } catch (err) {
      await storage.send(new DeleteObjectCommand(params));
      throw err;
    }
    res.json({ ok: true });
  });
  app
    .route("/vault/:id")
    .all(async (req, res, next) => {
      const doc = (
        await sql(
          "select * from documents where id=? and owner=?",
          req.params.id,
          req.session.owner,
        )
      ).rows[0];
      if (!doc) return res.sendStatus(404);
      req.paramsS3 = { Bucket: env.S3_BUCKET, Key: "centra/" + doc.id };
      next();
    })
    .get(async (req, res) => {
      const result = await storage.send(new GetObjectCommand(req.paramsS3));
      const body = Buffer.from(await result.Body.transformToByteArray());
      const cipher = createDecipheriv("aes-256-gcm", key, body.subarray(0, 12));
      cipher.setAAD(Buffer.from(req.params.id));
      cipher.setAuthTag(body.subarray(-16));
      res
        .attachment()
        .send(
          Buffer.concat([
            cipher.update(body.subarray(12, -16)),
            cipher.final(),
          ]),
        );
    })
    .delete(async (req, res) => {
      await storage.send(new DeleteObjectCommand(req.paramsS3));
      await sql(
        "delete from documents where id=? and owner=?",
        req.params.id,
        req.session.owner,
      );
      res.json({ ok: true });
    });
}
export async function extract(type, buffer) {
  if (!Buffer.isBuffer(buffer)) throw Error("Expected binary file");
  if (type === "xlsx") return readSheet(buffer);
  if (type !== "pdf") throw Error("Unsupported file");
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  let worker;
  const task = getDocument({
    data: new Uint8Array(buffer),
    isEvalSupported: false,
    standardFontDataUrl: fileURLToPath(
      new URL("./node_modules/pdfjs-dist/standard_fonts/", import.meta.url),
    ),
    useSystemFonts: false,
    disableFontFace: true,
  });
  try {
    const pdf = await task.promise;
    if (pdf.numPages > 100) throw Error("Too many pages");
    const rows = [["date", "description", "amount", "reference"]];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const lines = new Map();
      for (const item of (await page.getTextContent()).items) {
        if (!item.str) continue;
        const y = Math.round(item.transform[5]);
        lines.set(y, ((lines.get(y) || "") + " " + item.str).trim());
      }
      if (!lines.size) {
        if (pdf.numPages > 20) throw Error("Too many scanned pages");
        const { createCanvas } = await import("@napi-rs/canvas");
        const { createWorker } = await import("tesseract.js");
        const { default: language } = await import("@tesseract.js-data/eng");
        const viewport = page.getViewport({ scale: 2.5 });
        if (viewport.width * viewport.height > 12000000)
          throw Error("Oversized scan");
        const canvas = createCanvas(
          Math.ceil(viewport.width),
          Math.ceil(viewport.height),
        );
        await page.render({ canvasContext: canvas.getContext("2d"), viewport })
          .promise;
        worker ??= await createWorker("eng", 1, {
          langPath: language.langPath,
          gzip: true,
          cacheMethod: "none",
        });
        const { data } = await worker.recognize(canvas.toBuffer("image/png"));
        if (!data.text.trim()) throw Error("No readable rows");
        for (const line of data.text.split("\n"))
          lines.set(lines.size, line.trim());
      }
      for (const line of lines.values()) {
        if (!line || /^date\s+description\s+amount(\s+reference)?$/i.test(line))
          continue;
        const match = line.match(
          /^(\d{4}-\d\d-\d\d)\s+(.+?)\s+(-?[\d,]+\.\d\d)(?:\s+([\w-]+))?$/,
        );
        if (!match) throw Error("Unrecognized statement layout");
        rows.push([
          match[1],
          match[2],
          match[3].replaceAll(",", ""),
          match[4] || "",
        ]);
      }
    }
    return rows;
  } finally {
    await worker?.terminate();
    await task.destroy();
  }
}
