import { resolveTxt } from "node:dns/promises";
import { rateLimit } from "express-rate-limit";
import express from "express";
import { createHash } from "node:crypto";
export async function tracker(app, sql, db) {
  await sql(
    "create table if not exists verified(id text primary key,origin text,at integer)",
  );
  await sql(
    "create table if not exists events(site text,at integer,event text,visitor text,session text,path text,ref text,device text,browser text,os text,campaign text,country text,landing integer)",
  );
  await sql("create index if not exists traffic on events(site,at)");
  await db.batch(
    [
      "create index if not exists event_age on events(at)",
      "create table if not exists daily_events(site text,day integer,event text,total integer,primary key(site,day,event))",
      "create table if not exists analytics_schema(version integer primary key)",
      "insert or ignore into daily_events select site,at/86400000,event,count(*) from events where not exists(select 1 from analytics_schema where version=1) group by 1,2,3",
      "insert or ignore into analytics_schema values(1)",
      "create trigger if not exists count_event after insert on events begin insert into daily_events values(new.site,new.at/86400000,new.event,1) on conflict(site,day,event) do update set total=total+1; end",
      "create trigger if not exists forget_event after delete on events begin update daily_events set total=total-1 where site=old.site and day=old.at/86400000 and event=old.event; delete from daily_events where site=old.site and day=old.at/86400000 and event=old.event and total<=0; end",
    ],
    "write",
  );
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
        data.id.length > 128 ||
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
  app.get("/traffic/overview", async (req, res) => {
    const now = Date.now(),
      today = Math.floor(now / 86400000),
      owner = req.session.owner;
    const sites = (
      await sql(
        `select i.id,i.title,
      coalesce(sum(case when d.day>=? then total else 0 end),0) views,
      coalesce(sum(case when d.day>=? then total else 0 end),0) recent,
      coalesce(sum(case when d.day>=? and d.day<? then total else 0 end),0) previous
      from items i left join daily_events d on d.site=i.id and d.day>=? and d.event='pageview'
      where i.owner=? and i.kind='Sites' group by i.id order by recent desc`,
        today - 29,
        today - 6,
        today - 13,
        today - 6,
        today - 29,
        owner,
      )
    ).rows;
    const health = (
      await sql(
        `select c.site,count(*) samples, sum(case when status between 200 and 399 then 1 else 0 end) good,
      max(case when status between 200 and 399 then at end) success,
      max(case when status not between 200 and 399 then at end) failure
      from checks c where c.at>=? and c.site in(select title from items where owner=? and kind='Sites') group by c.site`,
        now - 30 * 86400000,
        owner,
      )
    ).rows;
    const expiry = (
      await sql(
        `select distinct m.expiry from document_meta m join documents d on d.id=m.item where d.owner=? and m.expiry between ? and ? and not exists(select 1 from revisions r join revisions n on n.series=r.series and n.version>r.version where r.item=d.id) order by m.expiry limit 5`,
        owner,
        new Date(now).toISOString().slice(0, 10),
        new Date(now + 30 * 86400000).toISOString().slice(0, 10),
      )
    ).rows.map((x) => x.expiry);
    const activity = (
      await sql(
        "select c.at,c.action,i.kind,i.title from changes c join items i on i.id=c.item and i.owner=c.owner where c.owner=? order by c.at desc limit 5",
        owner,
      )
    ).rows;
    res.json({ sites, health, expiry, activity });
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
      if (!req.query.group || req.query.group === group)
        result[group] = await stats(group);
    if (!req.query.group || req.query.group === "landing")
      result.landing = await stats("path", " and landing=1");
    for (const [label, fmt] of [
      ["day", "%Y-%m-%d"],
      ["week", "%Y-%W"],
      ["month", "%Y-%m"],
    ])
      if (!req.query.group || req.query.group === label)
        result[label] = await stats(
          "strftime('" + fmt + "',e.at/1000,'unixepoch')",
        );
    res.json(result);
  });
}
