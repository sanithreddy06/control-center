import { createRoot } from "react-dom/client";
import { ThemeProvider } from "next-themes";
import Workspace from "../../src/app/Workspace";
let sequence = 0;
const pending = new Map();
function native(message) {
  const raw = JSON.stringify(message);
  if (window.CentraHost) window.CentraHost.post(raw);
  else window.webkit.messageHandlers.centra.postMessage(raw);
}
function encode(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(",")[1]);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}
window.centraResult = (id, status, data) => {
  const reply = pending.get(id);
  if (!reply) return;
  pending.delete(id);
  reply(
    new Response(
      Uint8Array.from(atob(data), (c) => c.charCodeAt(0)),
      { status },
    ),
  );
};
window.fetch = async (url, options = {}) => {
  const target = new URL(url);
  if (target.origin !== process.env.NEXT_PUBLIC_API_URL)
    throw Error("Unexpected destination");
  if (target.pathname === "/logout") {
    native({ close: true });
    return new Response("{}");
  }
  const id = ++sequence;
  const binary = options.body instanceof Blob;
  const body = binary ? await encode(options.body) : options.body || "";
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      pending.delete(id);
      reject(Error("Request timed out"));
    }, 60000);
    pending.set(id, (response) => {
      clearTimeout(timeout);
      resolve(response);
    });
    native({
      id,
      method: options.method || "GET",
      path: target.pathname + target.search,
      body,
      binary,
    });
  });
};
const urls = new Map();
const create = URL.createObjectURL.bind(URL),
  release = URL.revokeObjectURL.bind(URL);
URL.createObjectURL = (blob) => {
  const url = create(blob);
  urls.set(url, blob);
  return url;
};
URL.revokeObjectURL = (url) => {
  urls.delete(url);
  release(url);
};
HTMLAnchorElement.prototype.click = function () {
  const blob = urls.get(this.href);
  if (blob) encode(blob).then((data) => native({ save: this.download, data }));
};
createRoot(document.getElementById("root")).render(
  <ThemeProvider attribute="class" defaultTheme="dark">
    <Workspace embedded />
  </ThemeProvider>,
);
