import { rateLimit } from "express-rate-limit";
async function read(url, token) {
  const response = await fetch(url, {
    headers: { Authorization: "Bearer " + token },
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw Error("Provider access denied");
  return response.json();
}
export function providers(app, sql) {
  app.post(
    "/providers/cloudflare",
    rateLimit({ windowMs: 60000, limit: 6 }),
    async (req, res) => {
      const token = process.env.CLOUDFLARE_READ_TOKEN;
      if (!token) return res.sendStatus(503);
      const zones = [];
      for (let page = 1; ; page++) {
        const data = await read(
          "https://api.cloudflare.com/client/v4/zones?per_page=50&page=" + page,
          token,
        );
        for (const zone of data.result)
          zones.push({
            title: zone.name,
            status: zone.status,
            nameservers: zone.name_servers.join(", "),
            dns: "Cloudflare",
          });
        if (page >= data.result_info.total_pages || !data.result.length) break;
      }
      const current = (
        await sql(
          "select title from items where owner=? and kind='Domains'",
          req.session.owner,
        )
      ).rows;
      res.json(zones.filter((z) => !current.some((x) => x.title === z.title)));
    },
  );
  app.get(
    "/providers/vercel",
    rateLimit({ windowMs: 60000, limit: 10 }),
    async (req, res) => {
      const { VERCEL_READ_TOKEN, VERCEL_PROJECT_ID, VERCEL_TEAM_ID } =
        process.env;
      if (!VERCEL_READ_TOKEN || !VERCEL_PROJECT_ID) return res.sendStatus(503);
      const params = new URLSearchParams({ projectId: VERCEL_PROJECT_ID });
      if (VERCEL_TEAM_ID) params.set("teamId", VERCEL_TEAM_ID);
      const result = await read(
        "https://api.vercel.com/v1/query/web-analytics/visits/count?" + params,
        VERCEL_READ_TOKEN,
      );
      const count = Number(result.count ?? result.value ?? result);
      if (!Number.isFinite(count)) return res.sendStatus(502);
      res.json({ count });
    },
  );
}
