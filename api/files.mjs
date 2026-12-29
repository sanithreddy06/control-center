import { pdfRows } from "./statements.mjs";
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
export async function files(app, sql, db) {
  await sql(
    "create table if not exists revisions(item text primary key,series text,version integer,project text,created integer,unique(series,version))",
  );
  const validProject = async (owner, id) =>
    !id ||
    !!(
      await sql(
        "select id from items where owner=? and kind='Projects' and id=?",
        owner,
        id,
      )
    ).rows.length;

  await sql(
    "create table if not exists documents(id text primary key, owner integer,name text,bytes integer)",
  );
  await sql(
    "create table if not exists unlocked(session text primary key,expiry integer)",
  );
  await sql(
    "insert or ignore into revisions select id,id,1,null,0 from documents",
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
    } catch (error) {
      res.sendStatus(error.name === "PasswordException" ? 423 : 422);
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
    if (
      expiry &&
      (!/^\d{4}-\d{2}-\d{2}$/.test(expiry) ||
        !Number.isFinite(Date.parse(expiry)) ||
        new Date(expiry).toISOString().slice(0, 10) !== expiry)
    )
      return res.sendStatus(400);
    const project = req.body.project || null;
    if (!(await validProject(req.session.owner, project)))
      return res.sendStatus(400);
    const [result] = await db.batch(
      [
        {
          sql: "insert or replace into document_meta select id,?,?,?,?,? from documents where id=? and owner=?",
          args: [
            folder,
            tags,
            category,
            expiry,
            starred ? 1 : 0,
            id,
            req.session.owner,
          ],
        },
        {
          sql: "insert into revisions select id,id,1,?,0 from documents where id=? and owner=? on conflict(item) do update set project=excluded.project",
          args: [project, id, req.session.owner],
        },
      ],
      "write",
    );
    if (!result.rowsAffected) return res.sendStatus(404);
    res.json({ ok: true });
  });
  app.get("/vault", async (req, res) =>
    res.json(
      (
        await sql(
          "select d.*,m.*,r.series,r.version,r.project,r.created from documents d left join document_meta m on m.item=d.id left join revisions r on r.item=d.id where d.owner=? order by r.created desc",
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
    const parent = req.query.previous;
    const owner = req.session.owner;
    const previous =
      parent &&
      (
        await sql(
          "select d.id,r.series,r.project from documents d left join revisions r on d.id=r.item where d.owner=? and d.id=?",
          owner,
          parent,
        )
      ).rows[0];
    if (parent && !previous) return res.sendStatus(404);
    const project = req.query.project || previous?.project || null;
    if (!(await validProject(owner, project))) return res.sendStatus(400);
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
      const series = previous?.series || previous?.id || id;
      await db.batch(
        [
          {
            sql: "insert into documents values(?,?,?,?)",
            args: [id, owner, name, req.body.length],
          },
          {
            sql: "insert into revisions values(?,?,(select coalesce(max(version),?)+1 from revisions where series=?),?,?)",
            args: [id, series, parent ? 1 : 0, series, project, Date.now()],
          },
          {
            sql: "insert into document_meta select ?,folder,tags,category,expiry,starred from document_meta where item=?",
            args: [id, previous?.id || null],
          },
        ],
        "write",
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
      await db.batch(
        [
          {
            sql: "delete from document_meta where item=?",
            args: [req.params.id],
          },
          { sql: "delete from revisions where item=?", args: [req.params.id] },
          {
            sql: "delete from documents where id=? and owner=?",
            args: [req.params.id, req.session.owner],
          },
        ],
        "write",
      );
      res.json({ ok: true });
    });
}
export async function extract(type, buffer) {
  let password;
  if (type === "locked-pdf") {
    const n = buffer.readUInt16BE(0);
    if (!n || n > 1024 || buffer.length <= n + 2)
      throw Error("Invalid PDF envelope");
    password = buffer.toString("utf8", 2, 2 + n);
    buffer.fill(0, 2, 2 + n);
    buffer = buffer.subarray(n + 2);
    type = "pdf";
  }
  if (!Buffer.isBuffer(buffer)) throw Error("Expected binary file");
  if (type === "xlsx") return readSheet(buffer);
  if (type !== "pdf") throw Error("Unsupported file");
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  let worker;
  const task = getDocument({
    data: new Uint8Array(buffer),
    password,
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
    const text = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const lines = new Map();
      for (const item of (await page.getTextContent()).items) {
        if (!item.str?.trim()) continue;
        const y = Math.round(item.transform[5]);
        if (!lines.has(y)) lines.set(y, []);
        lines.get(y).push({ x: item.transform[4], text: item.str.trim() });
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
      let debit, credit;
      for (const [, cells] of [...lines].sort(([a], [b]) =>
        typeof lines.get(a) === "string" ? a - b : b - a,
      )) {
        if (typeof cells === "string") {
          text.push(cells);
          continue;
        }
        cells.sort((a, b) => a.x - b.x);
        if (
          cells.some((c) => /^(date|txn date|transaction date)$/i.test(c.text))
        ) {
          debit = cells.find((c) => /^(debit|withdrawal)\b/i.test(c.text))?.x;
          credit = cells.find((c) => /^(credit|deposit)\b/i.test(c.text))?.x;
          if (credit < debit) throw Error("Unsupported column order");
        } else if (credit > debit && /^\d/.test(cells[0].text)) {
          const near = (x) =>
            cells.filter((c) => Math.abs(c.x - x) < (credit - debit) * 0.4);
          const left = near(debit),
            right = near(credit);
          if (
            left.length + right.length === 1 &&
            /^[₹]?[\d,]+\.\d{2}$/.test((left[0] || right[0]).text)
          ) {
            cells.splice(cells.indexOf(left[0] || right[0]) + left.length, 0, {
              text: "-",
            });
          }
        }
        text.push(cells.map((c) => c.text).join(" "));
      }
    }
    return pdfRows(text);
  } finally {
    await worker?.terminate();
    await task.destroy();
  }
}
