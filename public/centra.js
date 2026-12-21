(() => {
  const script = document.currentScript;
  if (
    navigator.doNotTrack === "1" ||
    navigator.globalPrivacyControl ||
    !script.dataset.site
  )
    return;
  const endpoint = new URL("/collect", script.dataset.api);
  const id = script.dataset.site,
    key = "centra-" + id;
  let visitor = crypto.randomUUID(),
    session = crypto.randomUUID(),
    last = 0;
  try {
    visitor = localStorage.getItem(key) || visitor;
    localStorage.setItem(key, visitor);
    const saved = JSON.parse(sessionStorage.getItem(key) || "{}");
    session = saved.session || session;
    last = saved.last || 0;
  } catch {}
  window.centra = (event) => {
    const landing = Date.now() - last > 1800000;
    if (landing) session = crypto.randomUUID();
    last = Date.now();
    try {
      sessionStorage.setItem(key, JSON.stringify({ last, session }));
    } catch {}
    const path = location.pathname.replace(
      /\/[^/]*@[^/]*|\/[a-f0-9-]{12,}|\/\d+(?=\/|$)/gi,
      "/_",
    );
    const ref = document.referrer ? new URL(document.referrer).hostname : "";
    const campaign = new URLSearchParams(location.search).get("utm_campaign");
    fetch(endpoint, {
      method: "POST",
      mode: "no-cors",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      keepalive: true,
      body: JSON.stringify({
        id,
        event,
        visitor,
        session,
        landing,
        path,
        ref,
        campaign,
      }),
    }).catch(() => {});
  };
  let current = "";
  const page = () => {
    if (current !== location.pathname) {
      current = location.pathname;
      window.centra("pageview");
    }
  };
  for (const method of ["pushState", "replaceState"]) {
    const run = history[method];
    history[method] = function (...args) {
      const value = run.apply(this, args);
      page();
      return value;
    };
  }
  addEventListener("popstate", page);
  page();
})();
