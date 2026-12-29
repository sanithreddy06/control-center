export async function automation(app, sql) {
  await sql(
    "create table if not exists runs(id text primary key,name text,started integer,finished integer,status text)",
  );
  app.get("/automation", async (req, res) => {
    const runs = (
      await sql(
        "select name,started,finished,status from runs order by started desc limit 20",
      )
    ).rows;
    const attempts = (
      await sql(
        "select n.id,n.kind,n.title,d.status,d.attempts,d.retry,case when channel='email' then 'Email' when channel like 'mac%' then 'Mac' else 'Android' end as via from delivery d join notifications n on n.id=d.alert where n.owner=? order by n.at desc limit 50",
        req.session.owner,
      )
    ).rows;
    res.json({ runs, attempts });
  });
  app.post("/automation/retry", async (req, res) => {
    const result = await sql(
      "update delivery set retry=0,attempts=0,status='queued' where status in ('failed','permanent') and alert in(select id from notifications where owner=? and id=? and at>?)",
      req.session.owner,
      req.body.id,
      Date.now() - 7 * 86400000,
    );
    res.json({ queued: result.rowsAffected });
  });
}
