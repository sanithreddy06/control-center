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
async function transport(url, options = {}) {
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
  return new Promise((resolve) => {
    const timeout = setTimeout(() => {
      pending.delete(id);
      resolve(new Response(null, { status: 503 }));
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
}
import { offline } from "./offline.mjs";
import { useState, useEffect } from "react";
const api = process.env.NEXT_PUBLIC_API_URL;
let update = () => {};
const local = offline(
  (path, method, data) =>
    transport(api + path, { method, body: JSON.stringify(data) }),
  (s) => update(s),
);
window.fetch = (url, options = {}) => {
  const target = new URL(url);
  if (
    target.origin === api &&
    (/^\/items(?:\/|$)/.test(target.pathname) || target.pathname === "/habits")
  )
    return local(
      target.pathname + target.search,
      options.method || "GET",
      options.body && JSON.parse(options.body),
    );
  return transport(url, options);
};
function Sync() {
  const [state, set] = useState(null);
  const [error, warn] = useState("");
  useEffect(() => {
    update = set;
    return () => {
      update = () => {};
    };
  }, []);
  async function sync(path, data) {
    try {
      warn("");
      if (path) await local(path, "POST", data);
      window.dispatchEvent(new Event("centra-refresh"));
    } catch (e) {
      warn(e.message);
    }
  }
  useEffect(() => {
    if (!state || state.issue || (state.online && !state.count)) return;
    const retry = () => window.dispatchEvent(new Event("centra-refresh"));
    const timer = setInterval(retry, 20000);
    window.addEventListener("online", retry);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", retry);
    };
  }, [state]);
  if (!state) return null;
  return (
    <div
      style={{
        display: "flex",
        flexWrap: "wrap",
        gap: 12,
        alignItems: "center",
        padding: "10px 16px",
        fontSize: 13,
        background: "var(--card)",
        borderBottom: "1px solid var(--border)",
      }}
    >
      <span role="status">
        {error ||
          state.issue ||
          (state.online
            ? "Connected"
            : "Offline · using encrypted device data")}{" "}
        · {state.count} pending
      </span>
      <button onClick={() => sync()}>Sync now</button>
      <button
        onClick={() => {
          if (
            confirm(
              state.finance
                ? "Remove cached financial records from this device?"
                : "Keep financial records encrypted on this device for offline editing?",
            )
          )
            sync("/finance-cache", {});
        }}
      >
        Offline finance {state.finance ? "on" : "off"}
      </button>
      {state.issue && (
        <>
          {state.first.path === "/items" && state.first.method === "POST" && (
            <button onClick={() => sync("/resolve", { copy: true })}>
              Keep as copy
            </button>
          )}
          <button
            onClick={() =>
              confirm(
                "Discard this pending change and reload the server version?",
              ) && sync("/resolve", {})
            }
          >
            Discard change
          </button>
        </>
      )}
    </div>
  );
}
document.addEventListener("click", (event) => {
  const link = event.target.closest?.("a[target='_blank']");
  if (!link) return;
  event.preventDefault();
  const url = new URL(link.href);
  if (
    ["https:", "http:"].includes(url.protocol) &&
    !url.username &&
    !url.password
  )
    native({ visit: url.href });
});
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
    <Sync />
    <Workspace embedded />
  </ThemeProvider>,
);
