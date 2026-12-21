import { resolveTxt } from "node:dns/promises";
import { rateLimit } from "express-rate-limit";
import express from "express";
import { createHash } from "node:crypto";
export async function tracker(app, sql) {
  await sql(
    "create table if not exists verified(id text primary key,origin text,at integer)",
  );
  await sql(
    "create table if not exists events(site text,at integer,event text,visitor text,session text,path text,ref text,device text,browser text,os text,campaign text,country text,landing integer)",
  );
  await sql("create index if not exists traffic on events(site,at)");
  app.post(
    "/collect",
    rateLimit({ limit: 120, windowMs: 60000 }),
    express.text({ limit: "4kb" }),
    async (req, res) => {
      const origin = req.headers.origin,
        ua = req.headers["user-agent"] || "";
      if (!origin || typeof req.body !== "string") return res.sendStatus(400);
      if (/bot|spider|crawler|headless/i.test(ua) || req.headers.dnt === "1")
        return res.sendStatus(204);
      let data;
      try {
        data = JSON.parse(req.body);
      } catch {
        return res.sendStatus(400);
      }
      if (
        !data ||
        typeof data.id !== "string" ||
        typeof data.event !== "string" ||
        !/^[-\w.]{1,60}$/.test(data.event) ||
        ![data.visitor, data.session].every(
          (x) => typeof x === "string" && /^[\da-f-]{36}$/i.test(x),
        )
      )
        return res.sendStatus(400);
      if (
        !(
          await sql(
            "select i.id from items i join verified v on i.id=v.id and i.title=v.origin where kind='Sites' and i.id=? and i.title=?",
            data.id,
            origin,
          )
        ).rows.length
      )
        return res.sendStatus(403);
      const digest = (x) =>
        createHash("sha256")
          .update(data.id + x)
          .digest("hex");
      const path =
        typeof data.path === "string" &&
        /^\/[a-z\d_./-]{0,180}$/i.test(data.path)
          ? data.path
          : "/";
      const clean = (x) =>
        typeof x === "string" && /^[a-z\d_.-]{1,100}$/i.test(x) ? x : "";
      const platform = /android/i.test(ua)
        ? "Android"
        : /ipad|iphone/i.test(ua)
          ? "iOS"
          : /Macintosh/.test(ua)
            ? "macOS"
            : /Windows/.test(ua)
              ? "Windows"
              : "Other";
      const browser = /Edg/.test(ua)
        ? "Edge"
        : /Chrome/.test(ua)
          ? "Chrome"
          : /Firefox/.test(ua)
            ? "Firefox"
            : /Safari/.test(ua)
              ? "Safari"
              : "Other";
      const country =
        process.env.TRUST_EDGE_COUNTRY === "true"
          ? clean(req.headers["x-vercel-ip-country"])
          : "";
      await sql(
        "insert into events values(?,?,?,?,?,?,?,?,?,?,?,?,?)",
        data.id,
        Date.now(),
        data.event,
        digest(data.visitor),
        digest(data.session),
        path,
        clean(data.ref),
        /mobile/i.test(ua) ? "Mobile" : "Desktop",
        browser,
        platform,
        clean(data.campaign),
        country,
        data.landing === true ? 1 : 0,
      );
      res.sendStatus(204);
    },
  );
}
export function reporting(app, sql) {
  app.post("/verify-site", async (req, res) => {
    const { id } = req.body;
    const item = (
      await sql(
        "select title from items where kind='Sites' and owner=? and id=?",
        req.session.owner,
        id,
      )
    ).rows[0];
    if (!item) return res.sendStatus(404);
    let url;
    try {
      url = new URL(item.title);
    } catch {
      return res.sendStatus(400);
    }
    if (url.protocol !== "https:" || url.origin !== item.title)
      return res.sendStatus(400);
    const records = await resolveTxt("_centra." + url.hostname).catch(() => []);
    if (!records.some((r) => r.join("") === "centra=" + id))
      return res.sendStatus(403);
    await sql(
      "insert or replace into verified values(?,?,?)",
      id,
      item.title,
      Date.now(),
    );
    res.json({ ok: true });
  });
  app.get("/traffic", async (req, res) => {
    const from = Number(req.query.from || Date.now() - 30 * 86400000);
    const until = Number(req.query.until || Date.now());
    const site = String(req.query.site || "");
    if (!Number.isFinite(from) || !Number.isFinite(until) || until < from)
      return res.sendStatus(400);
    const base =
      " from events e join items i on i.id=e.site where i.owner=? and i.kind='Sites' and (?='' or e.site=?) and e.at>=? and e.at<?";
    const stats = async (group, where = "") =>
      (
        await sql(
          "select " +
            group +
            " as label,count(distinct visitor) visitors,count(distinct session) sessions,sum(case when event='pageview' then 1 else 0 end) views,count(*) total" +
            base +
            where +
            " group by 1 order by total desc limit 100",
          req.session.owner,
          site,
          site,
          from,
          until,
        )
      ).rows;
    const result = {
      verified: (
        await sql(
          "select v.id from verified v join items i on i.id=v.id and i.title=v.origin where owner=?",
          req.session.owner,
        )
      ).rows.map((x) => x.id),
    };
    for (const group of [
      "'All'",
      "i.title",
      "path",
      "ref",
      "event",
      "device",
      "browser",
      "os",
      "country",
      "campaign",
    ])
      result[group] = await stats(group);
    result.landing = await stats("path", " and landing=1");
    for (const [label, fmt] of [
      ["day", "%Y-%m-%d"],
      ["week", "%Y-%W"],
      ["month", "%Y-%m"],
    ])
      result[label] = await stats(
        "strftime('" + fmt + "',e.at/1000,'unixepoch')",
      );
    res.json(result);
  });
}
