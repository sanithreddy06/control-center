"use client";
import { useTheme } from "next-themes";
import { useState, useEffect } from "react";
import {
  Circle,
  CheckCircle2,
  Plus,
  Orbit,
  LogOut,
  Trash2,
} from "lucide-react";
import "./workspace.css";

const api = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
const kinds =
  "Today Tasks Notes Projects Habits Calendar Exams Bookmarks Knowledge Domains Sites Finance Budgets Goals Reminders Vault".split(
    " ",
  );
type Item = {
  id: string;
  kind: string;
  title: string;
  detail: string;
  due: string;
  amount: number;
  done: number;
};
async function request(
  path: string,
  data?: object,
  method = data ? "POST" : "GET",
) {
  const response = await fetch(api + path, {
    method,
    credentials: "include",
    headers: data ? { "Content-Type": "application/json" } : {},
    body: data ? JSON.stringify(data) : undefined,
  });
  if (!response.ok)
    throw Error(
      response.status === 401
        ? "Sign in to continue."
        : "Request failed. Check the fields and try again.",
    );
  return response.json();
}
export default function Workspace() {
  const { setTheme } = useTheme();
  const [items, set] = useState<Item[] | null>(null),
    [kind, select] = useState("Today"),
    [query, search] = useState(""),
    [error, warn] = useState(""),
    [edit, open] = useState<Partial<Item> | null>(null);
  const [checks, monitor] = useState<
    { site: string; status: number; ms: number; at: number }[]
  >([]);
  const [stats, report] = useState<
    { site: string; event: string; total: number }[]
  >([]);
  async function refresh() {
    set(await request("/items"));
    monitor(await request("/checks"));
    report(await request("/stats"));
  }
  async function run(action: () => Promise<void>) {
    warn("");
    try {
      await action();
    } catch (e) {
      warn(e instanceof Error ? e.message : "Connection failed");
    }
  }
  useEffect(() => {
    request("/items")
      .then(set)
      .catch(() => {});
    request("/checks")
      .then(monitor)
      .catch(() => {});
    request("/stats")
      .then(report)
      .catch(() => {});
  }, []);
  const [today] = useState(() =>
    new Date(Date.now() - new Date().getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 10),
  );
  const visible = (items || []).filter((x) =>
    query
      ? [x.title, x.detail, x.kind]
          .join(" ")
          .toLowerCase()
          .includes(query.toLowerCase())
      : kind === "Today"
        ? !x.done && (x.kind === "Tasks" || x.due === today)
        : x.kind === kind,
  );
  const money = (value: number) =>
    (value / 100).toLocaleString("en-IN", {
      style: "currency",
      currency: "INR",
    });
  async function save(x: Partial<Item>) {
    await request("/items", x);
    open(null);
    await refresh();
  }
  return (
    <main className="centra">
      {error && (
        <button className="warning" onClick={() => warn("")}>
          {error}
        </button>
      )}
      {!items ? (
        <section className="welcome">
          <Orbit size={56} />
          <h1>Centra</h1>
          <p>Everything, in one place.</p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const data = Object.fromEntries(new FormData(e.currentTarget));
              run(async () => {
                await request("/login", data);
                await refresh();
              });
            }}
          >
            <input name="email" type="email" placeholder="Email" required />
            <input
              name="password"
              type="password"
              placeholder="Password"
              required
            />
            <button className="primary">Sign in</button>
          </form>
          <button
            onClick={() =>
              run(async () => {
                const email = prompt("Account email");
                if (!email) return;
                await request("/recover", { email });
                warn("Check your email for a recovery code.");
              })
            }
          >
            Request recovery code
          </button>
          <button
            onClick={() =>
              run(async () => {
                const code = prompt("Recovery code");
                if (!code) return;
                const password = prompt("New password (16 or more characters)");
                if (password) {
                  await request("/reset", { code, password });
                  warn("Password updated. Sign in again.");
                }
              })
            }
          >
            Use recovery code
          </button>
        </section>
      ) : (
        <>
          <aside>
            <strong>
              <Orbit /> Centra
            </strong>
            {kinds.map((k) => (
              <button
                key={k}
                aria-pressed={kind === k}
                onClick={() => {
                  select(k);
                  search("");
                }}
              >
                {k}
              </button>
            ))}
            <select
              aria-label="Appearance"
              defaultValue="dark"
              onChange={(e) => setTheme(e.target.value)}
            >
              <option>dark</option>
              <option>light</option>
              <option>system</option>
            </select>
            <button
              onClick={() =>
                run(async () => {
                  await request("/logout", {});
                  set(null);
                  open(null);
                  report([]);
                })
              }
            >
              <LogOut size={16} /> Sign out
            </button>
          </aside>
          <section>
            <input
              placeholder="Search across your workspace"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            <header>
              <h1>{query ? "Results" : kind}</h1>
              {kind !== "Vault" && (
                <button
                  className="primary"
                  onClick={() =>
                    open({ kind: kind === "Today" ? "Tasks" : kind })
                  }
                >
                  <Plus size={18} /> New
                </button>
              )}
            </header>
            {kind === "Vault" && !query && <Vault />}
            {kind === "Sites" &&
              checks.map((c) => (
                <p key={c.site + c.at}>
                  {c.site} · {c.status || "Unavailable"} · {c.ms} ms ·{" "}
                  {new Date(c.at).toLocaleString()}
                </p>
              ))}
            {kind === "Sites" &&
              stats.map((s) => (
                <p key={s.site + s.event}>
                  {s.site} · {s.event} · {s.total}
                </p>
              ))}
            {kind === "Finance" && !query && (
              <>
                <FinanceSummary rows={visible} money={money} />
                <p>
                  Net cash flow ·{" "}
                  {money(
                    visible.reduce(
                      (n, x) =>
                        n +
                        (/^Transfers?(?: ·|$)/i.test(x.detail) ? 0 : x.amount),
                      0,
                    ),
                  )}
                </p>
                <button
                  onClick={() => {
                    const csv = [
                      "date,description,amount,category,account,reference",
                      ...visible.map((x) =>
                        [
                          x.due,
                          x.title,
                          (x.amount / 100).toFixed(2),
                          ...x.detail.split(" · "),
                        ]
                          .map(
                            (v, i) =>
                              '"' +
                              (i !== 2 && /^[=+@-]/.test(v) ? "'" : "") +
                              v.replaceAll('"', '""') +
                              '"',
                          )
                          .join(","),
                      ),
                    ].join("\r\n");
                    const a = document.createElement("a");
                    a.href = URL.createObjectURL(
                      new Blob([csv], { type: "text/csv" }),
                    );
                    a.download = "centra.csv";
                    a.click();
                    URL.revokeObjectURL(a.href);
                  }}
                >
                  Export CSV
                </button>
                <label>
                  Import CSV, XLSX or PDF
                  <input
                    type="file"
                    accept=".csv,.xlsx,.pdf"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (file)
                        run(async () => {
                          const account = prompt("Account name");
                          if (!account) return;
                          const ext = file.name.split(".").pop()?.toLowerCase();
                          const csv =
                            ext === "csv"
                              ? await file.text()
                              : (await upload("/extract/" + ext, file)).csv;
                          const preview = await request("/import", {
                            account,
                            csv,
                          });
                          if (
                            confirm(
                              "Import " +
                                preview.count +
                                " transactions? Skipping " +
                                preview.duplicates.length +
                                " possible duplicates.\n" +
                                JSON.stringify(preview.duplicates),
                            )
                          ) {
                            await request("/import", {
                              account,
                              csv,
                              commit: true,
                            });
                            await refresh();
                          }
                        });
                    }}
                  />
                </label>
              </>
            )}
            {kind !== "Vault" && !visible.length && (
              <p>{query ? "No matches." : "Nothing here yet."}</p>
            )}
            {visible.map((x) => (
              <article key={x.id}>
                <button
                  aria-label="Toggle completion"
                  onClick={() =>
                    run(() => save({ ...x, done: x.done ? 0 : 1 }))
                  }
                >
                  {x.done ? <CheckCircle2 /> : <Circle />}
                </button>
                <button className="row" onClick={() => open(x)}>
                  <small>
                    {x.kind} {x.due}
                  </small>
                  <b>{x.title}</b>
                  <span>{x.detail}</span>
                </button>
                {!!x.amount && money(x.amount)}
                <button
                  aria-label="Delete"
                  onClick={() =>
                    confirm("Delete this item?") &&
                    run(async () => {
                      await request("/items/" + x.id, undefined, "DELETE");
                      await refresh();
                    })
                  }
                >
                  <Trash2 size={16} />
                </button>
              </article>
            ))}
          </section>
        </>
      )}
      {edit && (
        <dialog open>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              run(() =>
                save({
                  ...edit,
                  ...Object.fromEntries(f),
                  amount: Math.round(Number(f.get("amount")) * 100),
                }),
              );
            }}
          >
            <strong>{edit.kind}</strong>
            <input
              autoFocus
              required
              name="title"
              defaultValue={edit.title}
              placeholder={
                edit.kind === "Sites" ? "https://example.com" : "Title"
              }
            />
            <textarea
              rows={6}
              name="detail"
              placeholder="Details"
              defaultValue={edit.detail}
            />
            <input name="due" type="date" defaultValue={edit.due} />
            {["Finance", "Goals", "Budgets"].includes(edit.kind || "") && (
              <input
                name="amount"
                type="number"
                step=".01"
                placeholder="Signed amount in INR"
                defaultValue={(edit.amount || 0) / 100}
              />
            )}
            <button className="primary">Save</button>
            <button type="button" onClick={() => open(null)}>
              Cancel
            </button>
          </form>
        </dialog>
      )}
    </main>
  );
}
function Vault() {
  const [docs, show] = useState<
    { id: string; name: string; bytes: number }[] | null
  >(null);
  const [message, status] = useState("");
  useEffect(() => {
    if (!docs) return;
    const timer = setTimeout(() => show(null), 900000);
    return () => clearTimeout(timer);
  }, [docs]);
  async function run(action: () => Promise<void>) {
    status("");
    try {
      await action();
    } catch {
      show(null);
      status(
        "Vault unavailable. Check your password, session and storage settings.",
      );
    }
  }
  return (
    <div>
      {message}
      {!docs ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const password = new FormData(e.currentTarget).get("password");
            e.currentTarget.reset();
            run(async () => {
              await request("/unlock", { password });
              show(await request("/vault"));
            });
          }}
        >
          <input
            required
            name="password"
            type="password"
            placeholder="Re-enter your password"
          />
          <button className="primary">Unlock vault</button>
        </form>
      ) : (
        <>
          <button
            onClick={() =>
              run(async () => {
                show(null);
                await request("/vault/lock", {});
              })
            }
          >
            Lock now
          </button>
          <label>
            Private document · up to 8 MB
            <input
              type="file"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f)
                  run(async () => {
                    await upload(
                      "/vault?name=" + encodeURIComponent(f.name),
                      f,
                    );
                    show(await request("/vault"));
                  });
              }}
            />
          </label>
          {docs.map((doc) => (
            <article key={doc.id}>
              <button
                className="row"
                onClick={() =>
                  run(async () => {
                    const res = await fetch(api + "/vault/" + doc.id, {
                      credentials: "include",
                    });
                    if (!res.ok) throw Error();
                    const a = document.createElement("a");
                    a.download = doc.name;
                    a.href = URL.createObjectURL(await res.blob());
                    a.click();
                    URL.revokeObjectURL(a.href);
                  })
                }
              >
                {doc.name} · {doc.bytes} bytes
              </button>
              <button
                onClick={() =>
                  confirm("Delete document permanently?") &&
                  run(async () => {
                    await request("/vault/" + doc.id, undefined, "DELETE");
                    show(await request("/vault"));
                  })
                }
              >
                Delete
              </button>
            </article>
          ))}
        </>
      )}
    </div>
  );
}
async function upload(path: string, file: File) {
  const res = await fetch(api + path, {
    credentials: "include",
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: file,
  });
  if (!res.ok) throw Error("Upload failed. Check file size and layout.");
  return res.json();
}
function FinanceSummary({
  rows,
  money,
}: {
  rows: Item[];
  money: (value: number) => string;
}) {
  const [period, choose] = useState("");
  const grouped = new Map<string, number>();
  let income = 0,
    spent = 0;
  for (const item of rows) {
    if (
      !item.due.startsWith(period) ||
      /^Transfers?(?: ·|$)/i.test(item.detail)
    )
      continue;
    if (item.amount > 0) income += item.amount;
    else {
      spent -= item.amount;
      const category = item.detail.split(" · ")[0] || "Other";
      grouped.set(category, (grouped.get(category) || 0) - item.amount);
    }
  }
  return (
    <section>
      <label>
        Monthly breakdown
        <input
          type="month"
          value={period}
          onChange={(e) => choose(e.target.value)}
        />
      </label>
      <article>
        Income {money(income)} · Expenses {money(spent)} · Saved{" "}
        {money(income - spent)}
      </article>
      {[...grouped]
        .sort((a, b) => b[1] - a[1])
        .map(([category, value]) => (
          <p key={category}>
            {category} <progress value={value} max={spent || 1} />{" "}
            {money(value)}
          </p>
        ))}
    </section>
  );
}
