import { chromium } from "playwright-core";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 640 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => {
    window.CentraHost = {
      post: (raw) => {
        const { id, path } = JSON.parse(raw);
        const payload =
          path === "/settings"
            ? { settings: {} }
            : path.startsWith("/traffic")
              ? { sites: [], health: [], expiry: [], activity: [] }
              : [];
        window.centraResult(id, 200, btoa(JSON.stringify(payload)));
      },
    };
  });
  await page.goto(pathToFileURL(resolve("dist/workspace/index.html")).href);
  await page.getByText(/Open tasks/).waitFor({ timeout: 3000 });
  await page.evaluate(() => window.dispatchEvent(new Event("centra-inbox")));
  await page.getByText("Unread only").waitFor({ timeout: 3000 });
  if (errors.length) throw Error(errors.join(","));
  console.log("Bundled dashboard and notification route passed");
} finally {
  await browser.close();
}
