import { chromium } from "playwright-core";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 640 } });
  page.on("pageerror", (e) => console.error(e.message));
  await page.addInitScript(() => {
    window.CentraHost = {
      post: (raw) => {
        const { id, path } = JSON.parse(raw);
        const payload =
          path === "/settings"
            ? { settings: {} }
            : path.startsWith("/traffic")
              ? {}
              : [];
        window.centraResult(id, 200, btoa(JSON.stringify(payload)));
      },
    };
  });
  await page.goto(pathToFileURL(resolve("dist/workspace/index.html")).href);
  await page.getByText(/Open tasks/).waitFor({ timeout: 3000 });
  console.log("Bundled dashboard passed");
} finally {
  await browser.close();
}
