import { build } from "esbuild";
import { mkdir, writeFile } from "node:fs/promises";
const api = process.env.API_BASE || "https://api.centraa.cv";
if (new URL(api).origin !== api) throw Error("API_BASE must be an origin");
const result = await build({
  entryPoints: ["native/ui/client.jsx"],
  outfile: "app.js",
  bundle: true,
  minify: true,
  write: false,
  jsx: "automatic",
  define: {
    "process.env.NEXT_PUBLIC_API_URL": JSON.stringify(api),
    "process.env.NODE_ENV": '"production"',
  },
});
const text = (ext) =>
  result.outputFiles.find((file) => file.path.endsWith(ext)).text;
const html = `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src blob: data:; frame-src blob:; base-uri 'none'; form-action 'none'">
<style>*{box-sizing:border-box}body{margin:0;font:15px system-ui;--background:#faf8f4;--foreground:#202329;--card:#fff;--border:#ddd;--muted:#686777}.dark body{--background:#17191d;--foreground:#f2f1fa;--card:#202329;--border:#363941;--muted:#acaab4}button{cursor:pointer}#root>div:first-child button{border:1px solid var(--border);padding:7px 10px;border-radius:8px}button,input,textarea,select{font:inherit;color:inherit;background:none;border:none}input,textarea{min-width:0}h1{margin:0}dialog[open]{display:block} ${text(".css")}</style>
<div id="root"></div><script>${text(".js").replaceAll("</script", "<\\/script")}</script>`;
await mkdir("dist/workspace", { recursive: true });
await writeFile("dist/workspace/index.html", html);
