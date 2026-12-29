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
  "Today Tasks Notes Projects Habits Calendar Exams Bookmarks Knowledge Domains Sites Finance Budgets Goals Reminders Vault Accounts Bills Subscriptions Milestones Notifications Settings".split(
    " ",
  );
type Item = {
  [key: string]: string | number | null | undefined;
  project?: string;
  parent?: string;
  start?: string;
  stage?: string;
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
  if (path === "/import" && response.status === 400) {
    const message = await response.json().catch(() => null);
    throw Error(message?.error || "Invalid statement");
  }
  if (!response.ok)
    throw Error(
      response.status === 409
        ? "Changed on another device. Reload before editing."
        : response.status === 401
          ? "Sign in to continue."
          : "Request failed. Check the fields and try again.",
    );
  return response.json();
}
export default function Workspace({
  embedded = false,
}: {
  embedded?: boolean;
}) {
  const { theme, setTheme } = useTheme();
  const [items, set] = useState<Item[] | null>(null),
    [kind, select] = useState("Today"),
    [query, search] = useState(""),
    [error, warn] = useState(""),
    [edit, open] = useState<Partial<Item> | null>(null);
  const [vaultProject, linkProject] = useState(""),
    [vaultSearch, searchVault] = useState("");
  const [palette, toggle] = useState(false);
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        toggle((v) => !v);
      }
      if (e.key === "Escape") {
        toggle(false);
        open(null);
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);
  const [checks, monitor] = useState<
    {
      site: string;
      status: number;
      ms: number;
      at: number;
      dns: string;
      expires: string;
      error: string;
    }[]
  >([]);
  const [stats, report] = useState<
    { site: string; event: string; total: number }[]
  >([]);
  async function refresh() {
    set(await request("/items"));
    if (embedded) return;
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
    request("/settings")
      .then(({ settings }) => {
        if (embedded && location.hash === "#notifications")
          select("Notifications");
        else if (settings.home && kinds.includes(settings.home))
          select(settings.home);
        if (settings.theme) setTheme(settings.theme);
      })
      .catch(() => {});
    request("/items")
      .then(set)
      .catch(() => {});
    request("/checks")
      .then(monitor)
      .catch(() => {});
    request("/stats")
      .then(report)
      .catch(() => {});
  }, [setTheme, embedded]);
  useEffect(() => {
    if (!embedded) return;
    const reload = () =>
      request("/items")
        .then(set)
        .catch((e) => warn(e.message));
    const inbox = () => {
      search("");
      select("Notifications");
    };
    window.addEventListener("centra-inbox", inbox);
    window.addEventListener("centra-refresh", reload);
    return () => {
      window.removeEventListener("centra-inbox", inbox);
      window.removeEventListener("centra-refresh", reload);
    };
  }, [embedded]);
  const [today] = useState(() =>
    new Date(Date.now() - new Date().getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 10),
  );
  type Entry = {
    date: string;
    description: string;
    amount: string;
    reference?: string;
    type?: string;
    balance?: string;
    choice?: string;
  };
  const [include, chooseDuplicates] = useState<string[]>([]);
  const [review, setReview] = useState<{
    account: string;
    csv: string;
    preview: Entry[];
    duplicates: Entry[];
  } | null>(null);
  const [bank, pickBank] = useState("");
  const [folder, chooseFolder] = useState(""),
    [favorites, favoriteOnly] = useState(false);
  const library = ["Notes", "Knowledge", "Bookmarks"].includes(kind);
  const visible = (items || []).filter((x) =>
    query
      ? [
          x.title,
          x.detail,
          x.kind,
          x.category,
          x.tags,
          x.folder,
          x.url,
          x.account,
          x.reference,
          x.merchant,
          x.registrar,
          x.dns,
          x.hosting,
          x.due,
        ]
          .join(" ")
          .toLowerCase()
          .includes(query.toLowerCase())
      : kind === "Today"
        ? !x.done && (x.kind === "Tasks" || x.due === today)
        : x.kind === kind &&
          (!library ||
            ((!folder || folder === x.folder) &&
              (!favorites || x.favorite === "yes"))) &&
          (kind !== "Finance" || !bank || account(x) === bank),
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
      {!items && embedded ? (
        <section>
          <h1>Centra</h1>
          <p>Connecting to your workspace…</p>
          <button onClick={() => run(refresh)}>Retry</button>
          <button onClick={() => request("/logout", {})}>
            Back to quick actions
          </button>
        </section>
      ) : !items ? (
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
                const { settings } = await request("/settings");
                if (kinds.includes(settings.home)) select(settings.home);
                if (settings.theme) setTheme(settings.theme);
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
          <details>
            <summary>Use recovery code</summary>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const data = Object.fromEntries(new FormData(e.currentTarget));
                e.currentTarget.reset();
                run(async () => {
                  await request("/reset", data);
                  warn("Password updated. Sign in again.");
                });
              }}
            >
              <input
                name="code"
                autoComplete="one-time-code"
                required
                placeholder="Recovery code"
              />
              <input
                name="password"
                autoComplete="new-password"
                minLength={16}
                maxLength={512}
                type="password"
                required
                placeholder="New password (16 or more characters)"
              />
              <button>Reset password</button>
            </form>
          </details>
        </section>
      ) : (
        <>
          {palette && (
            <dialog open>
              <input
                autoFocus
                placeholder="Find or create"
                value={query}
                onChange={(e) => search(e.target.value)}
              />
              {kinds
                .filter((k) => k.toLowerCase().includes(query.toLowerCase()))
                .map((k) => (
                  <div key={k} className="week">
                    <button
                      onClick={() => {
                        select(k);
                        search("");
                        toggle(false);
                      }}
                    >
                      {k}
                    </button>
                    {!["Today", "Vault", "Settings", "Notifications"].includes(
                      k,
                    ) && (
                      <button
                        onClick={() => {
                          open({ kind: k });
                          toggle(false);
                          search("");
                        }}
                      >
                        Create
                      </button>
                    )}
                  </div>
                ))}
              <button
                onClick={() => {
                  searchVault(query);
                  linkProject("");
                  select("Vault");
                  toggle(false);
                  search("");
                }}
              >
                Search private documents
              </button>
              {visible.slice(0, 5).map((x) => (
                <button
                  key={x.id}
                  onClick={() => {
                    open(x);
                    toggle(false);
                  }}
                >
                  {x.title}
                </button>
              ))}
            </dialog>
          )}
          <aside>
            <strong>
              <Orbit /> Centra
            </strong>
            {kinds.map((k) => (
              <button
                key={k}
                aria-pressed={kind === k}
                onClick={() => {
                  chooseFolder("");
                  favoriteOnly(false);
                  select(k);
                  search("");
                }}
              >
                {k}
              </button>
            ))}
            <select
              aria-label="Appearance"
              value={theme || "dark"}
              onChange={(e) => {
                const choice = e.target.value;
                setTheme(choice);
                run(async () => {
                  await request("/settings", { theme: choice });
                });
              }}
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
                  search("");
                  select("Today");
                  toggle(false);
                  pickBank("");
                  monitor([]);
                  open(null);
                  report([]);
                })
              }
            >
              <LogOut size={16} />{" "}
              {embedded ? "Back to quick actions" : "Sign out"}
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
              {!["Vault", "Settings", "Notifications"].includes(kind) && (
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
            {kind === "Today" && !query && (
              <Dashboard
                items={items}
                today={today}
                select={select}
                checks={checks}
                money={money}
              />
            )}
            {library && !query && (
              <div className="fields">
                <select
                  aria-label="Filter by folder"
                  value={folder}
                  onChange={(e) => chooseFolder(e.target.value)}
                >
                  <option value="">All folders</option>
                  {[
                    ...new Set(
                      items
                        .filter((x) => x.kind === kind && x.folder)
                        .map((x) => String(x.folder)),
                    ),
                  ]
                    .sort()
                    .map((f) => (
                      <option key={f}>{f}</option>
                    ))}
                </select>
                <button
                  aria-pressed={favorites}
                  onClick={() => favoriteOnly(!favorites)}
                >
                  {favorites ? "Show all" : "Favourites only"}
                </button>
              </div>
            )}
            {kind === "Settings" && !query && <Preferences items={items} />}
            {kind === "Notifications" && !query && <Inbox />}
            {!query && (
              <Planner
                kind={kind}
                items={items}
                today={today}
                open={open}
                attachments={(id) => {
                  linkProject(id);
                  searchVault("");
                  select("Vault");
                }}
                save={(i) => run(() => save(i))}
              />
            )}
            {kind === "Vault" && !query && (
              <Vault
                items={items}
                project={vaultProject}
                initial={vaultSearch}
              />
            )}
            {kind === "Sites" && !query && <Traffic sites={visible} />}
            {kind === "Sites" &&
              checks.map((c) => (
                <p key={c.site + c.at}>
                  {c.site} · {c.status || "Unavailable"} · {c.ms} ms ·{" "}
                  {new Date(c.at).toLocaleString()} · {c.dns} {c.error}{" "}
                  {c.expires && "TLS until " + c.expires}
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
                <select
                  value={bank}
                  aria-label="Account"
                  onChange={(e) => pickBank(e.target.value)}
                >
                  <option value="">All accounts</option>
                  {[
                    ...new Set(
                      items
                        .filter(
                          (x) => x.kind === "Accounts" || x.kind === "Finance",
                        )
                        .map((x) =>
                          x.kind === "Accounts" ? x.title : String(account(x)),
                        ),
                    ),
                  ].map((a) => (
                    <option key={a}>{a}</option>
                  ))}
                </select>
                <Reports rows={visible} items={items} money={money} />
                <Transfers rows={visible} refresh={refresh} />
                <FinanceSummary rows={visible} money={money} />
                <p>
                  Net cash flow ·{" "}
                  {money(
                    visible.reduce(
                      (n, x) => n + (excluded(x) ? 0 : x.amount),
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
                          String(
                            x.category || x.detail.split(" · ")[0] || "Other",
                          ),
                          String(account(x)),
                          String(x.reference || x.detail.split(" · ")[2] || ""),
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
                  PDF password, if required
                  <input
                    type="password"
                    autoComplete="off"
                    id="statement-password"
                    placeholder="Used once for extraction"
                  />
                </label>
                <label>
                  Import CSV, TSV, XLSX, PDF, OFX, QFX or QIF
                  <input
                    type="file"
                    accept=".csv,.tsv,.xlsx,.pdf,.ofx,.qfx,.qif"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      const input = document.querySelector<HTMLInputElement>(
                        "#statement-password",
                      )!;
                      const password = input.value;
                      input.value = "";
                      if (file)
                        run(async () => {
                          const account = bank || prompt("Account name");
                          if (!account) return;
                          const ext = file.name.split(".").pop()?.toLowerCase();
                          const csv = [
                            "csv",
                            "tsv",
                            "ofx",
                            "qfx",
                            "qif",
                          ].includes(ext || "")
                            ? await file.text()
                            : (await statementFile(file, ext, password)).csv;
                          const preview = await request("/import", {
                            account,
                            csv,
                          });
                          chooseDuplicates([]);
                          setReview({ ...preview, account, csv });
                        });
                    }}
                  />
                </label>
              </>
            )}
            {!["Vault", "Settings", "Notifications"].includes(kind) &&
              !visible.length && (
                <p>{query ? "No matches." : "Nothing here yet."}</p>
              )}
            {visible.map((x) => (
              <article key={x.id}>
                <button
                  aria-label="Toggle completion"
                  onClick={() =>
                    run(() =>
                      save({
                        ...x,
                        done: x.done ? 0 : 1,
                        stage: x.done ? "Active" : "Done",
                      }),
                    )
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
                {typeof x.url === "string" && /^https?:\/\//i.test(x.url) && (
                  <a
                    href={x.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={"Open " + x.title}
                  >
                    Visit ↗
                  </a>
                )}
                {!!x.amount && money(x.amount)}
                <button
                  aria-label="Delete"
                  onClick={() =>
                    confirm("Delete this item?") &&
                    run(async () => {
                      await request(
                        "/items/" +
                          x.id +
                          (x.updated ? "?updated=" + x.updated : ""),
                        undefined,
                        "DELETE",
                      );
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
      {review && (
        <dialog open aria-label="Review statement">
          <h2>Review {review.account}</h2>
          <p>
            {review.preview.length} new transactions ·{" "}
            {review.duplicates.length - include.length} possible duplicates
            skipped
          </p>
          <button onClick={() => setReview(null)}>Cancel</button>
          <button
            className="primary"
            disabled={!review.preview.length && !include.length}
            onClick={() => {
              setReview(null);
              run(async () => {
                await request("/import", {
                  account: review.account,
                  csv: review.csv,
                  include,
                  commit: true,
                });
                await refresh();
              });
            }}
          >
            Import {review.preview.length + include.length}
          </button>
          {[review.preview, review.duplicates].map((rows, i) => (
            <section key={i}>
              {!!rows.length && (
                <h3>{i ? "Possible duplicates" : "New transactions"}</h3>
              )}
              {rows.map((row, j) => (
                <article key={j}>
                  <div>
                    {row.date} · {row.description}
                    <br />
                    <small>
                      {[
                        row.reference,
                        row.type,
                        row.balance && "Balance ₹" + row.balance,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                  </div>
                  {row.choice && (
                    <label>
                      <input
                        type="checkbox"
                        checked={include.includes(row.choice)}
                        onChange={(e) =>
                          chooseDuplicates(
                            e.target.checked
                              ? [...include, row.choice!]
                              : include.filter((k) => k !== row.choice),
                          )
                        }
                      />
                      Separate transaction
                    </label>
                  )}
                  <strong>₹{row.amount}</strong>
                </article>
              ))}
            </section>
          ))}
        </dialog>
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
                  done: f.has("stage")
                    ? Number(f.get("stage") === "Done")
                    : edit.done,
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
            {["Notes", "Knowledge"].includes(edit.kind || "") ? (
              <NoteBody key={edit.id} initial={edit.detail || ""} />
            ) : (
              <textarea
                rows={6}
                name="detail"
                placeholder="Details"
                defaultValue={edit.detail}
              />
            )}
            <Fields x={edit} items={items || []} />
            <input name="due" type="date" defaultValue={edit.due} />
            {[
              "Finance",
              "Goals",
              "Budgets",
              "Accounts",
              "Bills",
              "Subscriptions",
            ].includes(edit.kind || "") && (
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
function Vault({
  items,
  project,
  initial,
}: {
  items: Item[];
  project: string;
  initial: string;
}) {
  const [projectFilter, setProject] = useState(project),
    [series, setSeries] = useState("");
  const options = items
    .filter((i) => i.kind === "Projects")
    .map((p) => (
      <option key={p.id} value={p.id}>
        {p.title}
      </option>
    ));
  const dest = (file: File) =>
    "/vault?" +
    new URLSearchParams({ name: file.name, project: projectFilter });

  const [docs, show] = useState<
    | {
        id: string;
        name: string;
        bytes: number;
        folder?: string;
        tags?: string;
        category?: string;
        expiry?: string;
        starred?: number;
        project?: string;
        series?: string;
        version?: number;
        created?: number;
      }[]
    | null
  >(null);
  const [filter, find] = useState(initial),
    [order, sort] = useState("name"),
    [preview, view] = useState("");
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );
  const [message, status] = useState("");
  const unlocked = !!docs;
  useEffect(() => {
    if (!unlocked) return;
    const timer = setTimeout(() => {
      view("");
      show(null);
    }, 900000);
    return () => clearTimeout(timer);
  }, [unlocked]);
  async function run(action: () => Promise<void>) {
    status("");
    try {
      await action();
    } catch {
      view("");
      show(null);
      status(
        "Vault unavailable. Check your password, session and storage settings.",
      );
    }
  }
  return (
    <div
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (docs) {
          const files = Array.from(e.dataTransfer.files);
          run(async () => {
            for (const file of files) await upload(dest(file), file);
            show(await request("/vault"));
          });
        }
      }}
    >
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
                view("");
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
                    await upload(dest(f), f);
                    show(await request("/vault"));
                  });
              }}
            />
          </label>
          <select
            aria-label="Project documents"
            value={projectFilter}
            onChange={(e) => setProject(e.target.value)}
          >
            <option value="">All projects</option>
            {options}
          </select>
          {series && (
            <button onClick={() => setSeries("")}>Exit version history</button>
          )}
          <input
            type="search"
            placeholder="Search documents, folders or tags"
            value={filter}
            onChange={(e) => find(e.target.value)}
          />
          <select value={order} onChange={(e) => sort(e.target.value)}>
            {["name", "expiry", "folder", "favorites"].map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
          {preview && (
            <>
              <button onClick={() => view("")}>Close preview</button>
              <iframe
                title="Private preview"
                src={preview}
                style={{ width: "100%", height: "52vh" }}
              />
            </>
          )}
          {docs
            .filter(
              (d) =>
                (!projectFilter || d.project === projectFilter) &&
                (series
                  ? (d.series || d.id) === series
                  : !docs.some(
                      (o) =>
                        o.series === (d.series || d.id) &&
                        (o.version || 1) > (d.version || 1),
                    )),
            )
            .filter((d) =>
              [d.name, d.tags, d.folder, d.category]
                .join(" ")
                .toLowerCase()
                .includes(filter.toLowerCase()),
            )
            .sort((a, b) =>
              order === "favorites"
                ? (b.starred || 0) - (a.starred || 0)
                : order === "folder"
                  ? (a.folder || "").localeCompare(b.folder || "")
                  : order === "expiry"
                    ? (a.expiry || "").localeCompare(b.expiry || "")
                    : a.name.localeCompare(b.name),
            )
            .map((doc) => (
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
                  {doc.starred ? "★ " : ""}
                  {doc.name} · {doc.bytes} bytes · v{doc.version || 1}
                  <small>
                    {doc.folder} {doc.tags} {doc.expiry}
                  </small>
                </button>
                <details>
                  <summary>Organize</summary>
                  <button onClick={() => setSeries(doc.series || doc.id)}>
                    Version history
                  </button>
                  <label>
                    Upload revision
                    <input
                      type="file"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file)
                          run(async () => {
                            await upload(
                              "/vault?" +
                                new URLSearchParams({
                                  name: file.name,
                                  previous: doc.id,
                                }),
                              file,
                            );
                            show(await request("/vault"));
                          });
                      }}
                    />
                  </label>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const data = Object.fromEntries(
                        new FormData(e.currentTarget),
                      );
                      run(async () => {
                        await request("/vault/metadata", {
                          ...data,
                          id: doc.id,
                        });
                        show(await request("/vault"));
                      });
                    }}
                  >
                    <select
                      name="project"
                      aria-label="Linked project"
                      defaultValue={doc.project || ""}
                    >
                      <option value="">No project</option>
                      {options}
                    </select>
                    <input
                      name="folder"
                      placeholder="Folder/subfolder"
                      defaultValue={doc.folder}
                    />
                    <input
                      name="tags"
                      placeholder="Tags"
                      defaultValue={doc.tags}
                    />
                    <input
                      name="category"
                      placeholder="Category"
                      defaultValue={doc.category}
                    />
                    <input
                      name="expiry"
                      type="date"
                      defaultValue={doc.expiry}
                    />
                    <label>
                      Favorite
                      <input
                        name="starred"
                        type="checkbox"
                        defaultChecked={!!doc.starred}
                      />
                    </label>
                    <button>Save</button>
                  </form>
                </details>
                <button
                  disabled={!/\.(pdf|png|jpe?g|webp)$/i.test(doc.name)}
                  onClick={() =>
                    run(async () => {
                      const res = await fetch(api + "/vault/" + doc.id, {
                        credentials: "include",
                      });
                      if (!res.ok) throw Error();
                      const ext = doc.name.split(".").pop()?.toLowerCase();
                      view(
                        URL.createObjectURL(
                          new Blob([await res.arrayBuffer()], {
                            type:
                              ext === "pdf"
                                ? "application/pdf"
                                : "image/" + (ext === "jpg" ? "jpeg" : ext),
                          }),
                        ),
                      );
                    })
                  }
                >
                  Preview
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
async function statementFile(
  file: File,
  ext: string | undefined,
  password: string,
) {
  if (ext !== "pdf" || !password) return upload("/extract/" + ext, file);
  const bytes = new TextEncoder().encode(password);
  if (bytes.length > 1024) throw Error("PDF password is too long");
  const size = new Uint8Array([bytes.length >> 8, bytes.length & 255]);
  const body = new Blob([size, bytes, file]);
  bytes.fill(0);
  return upload("/extract/locked-pdf", body);
}
async function upload(path: string, file: Blob) {
  const res = await fetch(api + path, {
    credentials: "include",
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: file,
  });
  if (res.status === 423)
    throw Error("Enter the PDF password and select the statement again.");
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
    if (!item.due.startsWith(period) || excluded(item)) continue;
    if (item.type === "refund" || item.type === "reversal")
      spent -= item.amount;
    else if (item.amount > 0) income += item.amount;
    else {
      spent -= item.amount;
      const category =
        String(item.category || "") || item.detail.split(" · ")[0] || "Other";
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
function NoteBody({ initial }: { initial: string }) {
  const [value, set] = useState(initial);
  const [preview, show] = useState(false);
  return (
    <>
      <button type="button" onClick={() => show(!preview)}>
        {preview ? "Edit text" : "Preview formatting"}
      </button>
      <textarea
        hidden={preview}
        value={value}
        onChange={(e) => set(e.target.value)}
        name="detail"
        placeholder="Use # for a heading, - for a list and **bold** for emphasis"
        rows={8}
        maxLength={50000}
      />
      {preview && (
        <div className="note-preview">
          {value.split("\n").map((line, i) => {
            if (line.startsWith("# ")) return <h3 key={i}>{line.slice(2)}</h3>;
            return (
              <p key={i}>
                {line
                  .replace(/^- /, "• ")
                  .split(/(\*\*[^*]+\*\*)/)
                  .map((s, j) => (j % 2 ? <b key={j}>{s.slice(2, -2)}</b> : s))}
              </p>
            );
          })}
        </div>
      )}
    </>
  );
}
function Fields({ x, items }: { x: Partial<Item>; items: Item[] }) {
  const select = (key: string, options: string[]) => (
    <label key={key}>
      {key}
      <select name={key} defaultValue={String(x[key] || "")}>
        {options.map((o) => (
          <option key={o} value={o}>
            {o || "None"}
          </option>
        ))}
      </select>
    </label>
  );
  const inputs = (names: string) =>
    names
      .split(" ")
      .map((k) => (
        <input
          key={k}
          name={k}
          aria-label={k}
          list={
            k === "category" && x.kind === "Finance"
              ? "bank-categories"
              : undefined
          }
          placeholder={k}
          defaultValue={String(x[k] || "")}
        />
      ));
  const link = (key: string, kind: string) => (
    <label>
      {key}
      <select name={key} defaultValue={String(x[key] || "")}>
        <option value="">None</option>
        {items
          .filter((y) => y.kind === kind && x.id !== y.id && !y.parent)
          .map((y) => (
            <option value={y.id} key={y.id}>
              {y.title}
            </option>
          ))}
      </select>
    </label>
  );
  return (
    <div className="fields">
      {x.kind !== "Projects" && link("project", "Projects")}
      {x.kind === "Tasks" && link("parent", "Tasks")}
      {["Tasks", "Milestones", "Projects"].includes(x.kind || "") && (
        <>
          {select("priority", ["medium", "high", "low"])}
          {select("stage", ["Planned", "Active", "Blocked", "Done"])}
          <label>
            Start
            <input type="date" name="start" defaultValue={x.start} />
          </label>
        </>
      )}
      {["Tasks", "Bills", "Subscriptions", "Reminders"].includes(
        x.kind || "",
      ) && select("frequency", ["", "daily", "weekly", "monthly", "yearly"])}
      {inputs("category tags")}
      {["Notes", "Knowledge", "Bookmarks"].includes(x.kind || "") && (
        <>
          {inputs("folder url")}
          {select("favorite", ["no", "yes"])}
        </>
      )}
      {x.kind === "Domains" && (
        <>
          {inputs("registrar registered nameservers dns hosting url status")}
          {select("renewal", ["manual", "automatic"])}
        </>
      )}
      {x.kind === "Accounts" && inputs("bank accountType")}
      {x.kind === "Finance" && (
        <>
          <datalist id="bank-categories">
            {[
              ...new Set([
                "Food",
                "Shopping",
                "Transport",
                "Bills",
                "Education",
                "Entertainment",
                "Health",
                "Travel",
                "Transfers",
                "Other",
                ...items
                  .filter((i) => i.kind === "Finance" && i.category)
                  .map((i) => String(i.category)),
              ]),
            ].map((c) => (
              <option value={c} key={c} />
            ))}
          </datalist>
          {inputs("account reference merchant balance posting_date")}
          {select("type", [
            "",
            "posted",
            "transfer",
            "refund",
            "reversal",
            "failed",
            "pending",
          ])}
        </>
      )}
    </div>
  );
}
function Planner({
  attachments,
  items,
  kind,
  today,
  open,
  save,
}: {
  items: Item[];
  kind: string;
  today: string;
  open: (i: Partial<Item>) => void;
  attachments: (id: string) => void;
  save: (i: Item) => void;
}) {
  const [focus, choose] = useState(today),
    [span, range] = useState("month");
  const [days, track] = useState<{ item: string; day: string }[]>([]);
  const [events, history] = useState<
    { item: string; at: number; action: string }[]
  >([]);
  const [issue, warn] = useState("");
  useEffect(() => {
    if (kind === "Habits")
      request("/habits")
        .then(track)
        .catch(() => warn("Could not load habits"));
    if (kind === "Projects")
      request("/history")
        .then(history)
        .catch(() => warn("Could not load history"));
  }, [kind, items]);
  const offset = (date: string, n: number) =>
    new Date(Date.parse(date) + 86400000 * n).toISOString().slice(0, 10);
  const week = Array.from({ length: 7 }, (_, i) => offset(today, i - 6));
  const first = focus.slice(0, 7) + "-01";
  const calendarStart =
    span === "month"
      ? offset(first, -((new Date(first).getUTCDay() + 6) % 7))
      : focus;
  if (kind === "Habits")
    return (
      <>
        {issue}
        {items
          .filter((i) => i.kind === "Habits")
          .map((x) => (
            <div key={x.id}>
              <b>{x.title}</b>
              <div className="week">
                {week.map((day) => {
                  const checked = days.some(
                    (d) => d.item === x.id && d.day === day,
                  );
                  return (
                    <button
                      key={day}
                      aria-pressed={checked}
                      onClick={async () => {
                        try {
                          await request("/habits", {
                            id: x.id,
                            day,
                            checked: !checked,
                          });
                          track(await request("/habits"));
                        } catch {
                          warn("Unable to save day");
                        }
                      }}
                    >
                      {day.slice(-2)} {checked ? "✓" : "·"}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
      </>
    );
  if (kind === "Calendar")
    return (
      <>
        <input
          type="date"
          value={focus}
          onChange={(e) => choose(e.target.value || today)}
        />
        <div className="week">
          {["day", "week", "month"].map((s) => (
            <button key={s} aria-pressed={span === s} onClick={() => range(s)}>
              {s}
            </button>
          ))}
        </div>
        {span !== "day" && (
          <div className="dates">
            {Array.from({ length: span === "month" ? 42 : 7 }, (_, i) => {
              const day = offset(calendarStart, i);
              const total = items.filter(
                (x) => x.due === day && x.kind !== "Finance",
              ).length;
              return (
                <button
                  key={day}
                  aria-label={day + " · " + total + " entries"}
                  aria-pressed={focus === day}
                  onClick={() => {
                    choose(day);
                    range("day");
                  }}
                >
                  <small>
                    {new Date(day).toLocaleDateString("en", {
                      weekday: "short",
                      timeZone: "UTC",
                    })}
                  </small>
                  {day.slice(-2)}
                  {total > 0 && <b>{total}</b>}
                </button>
              );
            })}
          </div>
        )}
        <button onClick={() => open({ kind: "Calendar", due: focus })}>
          Add event on {focus}
        </button>
        {items
          .filter(
            (x) =>
              x.kind !== "Finance" &&
              x.due &&
              (span === "day"
                ? x.due === focus
                : span === "week"
                  ? x.due >= focus && x.due < offset(focus, 7)
                  : x.due.startsWith(focus.slice(0, 7))),
          )
          .sort((a, b) => a.due.localeCompare(b.due))
          .map((x) => (
            <button key={x.id} onClick={() => open(x)}>
              {x.due} · {x.title} · {x.kind}
            </button>
          ))}
      </>
    );
  if (kind === "Projects")
    return (
      <>
        {issue}
        {items
          .filter((x) => x.kind === "Projects")
          .map((p) => {
            const linked = items.filter((x) => x.project === p.id);
            const tasks = linked.filter((x) =>
              ["Tasks", "Milestones"].includes(x.kind),
            );
            return (
              <details key={p.id}>
                <summary>
                  {p.title} · {tasks.filter((x) => x.done).length}/
                  {tasks.length} completed
                </summary>
                <button onClick={() => open({ kind: "Tasks", project: p.id })}>
                  Add task
                </button>
                <div className="week">
                  <button
                    onClick={() => open({ kind: "Notes", project: p.id })}
                  >
                    Add note
                  </button>
                  <button
                    onClick={() => open({ kind: "Calendar", project: p.id })}
                  >
                    Add event
                  </button>
                  <button onClick={() => attachments(p.id)}>
                    Project files
                  </button>
                </div>
                <div className="board">
                  {["Planned", "Active", "Blocked", "Done"].map((stage) => (
                    <div key={stage}>
                      <b>{stage}</b>
                      {linked
                        .filter(
                          (x) =>
                            (x.done ? "Done" : x.stage || "Planned") === stage,
                        )
                        .map((x) => (
                          <div key={x.id}>
                            <button onClick={() => open(x)}>{x.title}</button>
                            <select
                              value={stage}
                              aria-label="Move"
                              onChange={(e) =>
                                save({
                                  ...x,
                                  stage: e.target.value,
                                  done: Number(e.target.value === "Done"),
                                })
                              }
                            >
                              {["Planned", "Active", "Blocked", "Done"].map(
                                (s) => (
                                  <option key={s}>{s}</option>
                                ),
                              )}
                            </select>
                          </div>
                        ))}
                    </div>
                  ))}
                </div>
                {events
                  .filter(
                    (e) =>
                      e.item === p.id || linked.some((x) => x.id === e.item),
                  )
                  .slice(0, 8)
                  .map((e, i) => (
                    <p key={i}>
                      {new Date(e.at).toLocaleString()} ·{" "}
                      {items.find((x) => x.id === e.item)?.title} {e.action}
                    </p>
                  ))}
              </details>
            );
          })}
      </>
    );
  return null;
}
type SettingsData = {
  settings: Record<string, string>;
  security: { event: string; at: number }[];
  email: string;
  configured: Record<string, boolean>;
  sessions: {
    id: string;
    current: boolean;
    platform: string;
    expires: number;
  }[];
};
function Preferences({ items }: { items: Item[] }) {
  const [data, set] = useState<SettingsData | null>(null),
    [status, say] = useState("");
  const { setTheme } = useTheme();
  useEffect(() => {
    request("/settings")
      .then(set)
      .catch(() => say("Unavailable"));
  }, []);
  async function post(path: string, body: object) {
    try {
      await request(path, body);
      set(await request("/settings"));
      say("Saved");
    } catch {
      say("Could not complete this request.");
    }
  }
  if (!data) return <p>{status || "Loading…"}</p>;
  return (
    <>
      <strong>{data.email}</strong>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          const values = {
            ...Object.fromEntries(form),
            dashboard: form.getAll("dashboard").join(","),
          };
          await post("/settings", values);
          setTheme(String(form.get("theme")));
        }}
      >
        <div className="fields">
          {Object.entries({
            name: "Profile name",
            mute: "Muted modules (comma separated)",
            quietStart: "Quiet from (UTC)",
            quietEnd: "Quiet until (UTC)",
          }).map(([k, label]) => (
            <label key={k}>
              {label}
              <input
                name={k}
                type={k.startsWith("quiet") ? "time" : "text"}
                defaultValue={data.settings[k]}
              />
            </label>
          ))}
          {Object.entries({
            theme: ["dark", "light", "system"],
            home: kinds,
            email: ["on", "off"],
            push: ["on", "off"],
            weekly: ["off", "on"],
            lead: ["0", "1", "3", "7", "14", "30"],
            overdue: ["once", "daily"],
          }).map(([k, list]) => (
            <label key={k}>
              {k}
              <select name={k} defaultValue={data.settings[k]}>
                {list.map((o) => (
                  <option key={o}>{o}</option>
                ))}
              </select>
            </label>
          ))}
        </div>
        <details>
          <summary>Hide dashboard sections</summary>
          <div className="fields">
            {[
              "Projects",
              "Notifications",
              "Finance",
              "Sites",
              "Vault",
              "Activity",
              "Upcoming",
              "Notes",
            ].map((k) => (
              <label key={k}>
                <input
                  type="checkbox"
                  name="dashboard"
                  value={k}
                  defaultChecked={data.settings.dashboard
                    ?.split(",")
                    .includes(k)}
                />
                {k}
              </label>
            ))}
          </div>
        </details>
        <button className="primary">Save preferences</button>
      </form>
      <p role="status">{status}</p>
      <details>
        <summary>Security and password</summary>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const f = e.currentTarget;
            const values = Object.fromEntries(new FormData(f));
            f.reset();
            try {
              await request("/settings/password", values);
              say("Password changed. Other devices signed out.");
              set(await request("/settings"));
            } catch {
              say(
                "Check the current password and choose a different password with at least 16 characters.",
              );
            }
          }}
        >
          <input
            type="password"
            autoComplete="current-password"
            name="current"
            required
            placeholder="Current password"
          />
          <input
            type="password"
            autoComplete="new-password"
            name="password"
            required
            minLength={16}
            maxLength={512}
            placeholder="New password · 16 characters or more"
          />
          <button>Change password and sign out other devices</button>
        </form>
        {data.security?.map((x, i) => (
          <p key={i}>
            {new Date(x.at).toLocaleString()} · {x.event}
          </p>
        ))}
      </details>
      <details>
        <summary>Backup and recovery</summary>
        <p>
          Back up synced records and habit history. Vault files, settings,
          sessions and analytics are excluded. Keep the passphrase separately.
          Restoring adds missing records only.
        </p>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const fields = new FormData(form);
            const secret = String(fields.get("secret"));
            const file = fields.get("archive") as File;
            form.reset();
            try {
              if (file.name) {
                if (file.size > 1000000) throw Error();
                const archive = await file.text();
                const preview = await request("/settings/backup", {
                  secret,
                  archive,
                });
                if (!preview.missing) {
                  say("No missing records.");
                  return;
                }
                if (
                  !confirm(
                    "Restore " +
                      preview.missing +
                      " missing records? " +
                      preview.skipped +
                      " existing records will be skipped.",
                  )
                )
                  return;
                const result = await request("/settings/backup", {
                  secret,
                  archive,
                  commit: true,
                });
                say(
                  result.missing +
                    " restored. Reload the workspace to see them.",
                );
              } else {
                const result = await request("/settings/backup", { secret });
                const a = document.createElement("a");
                a.download =
                  "centra-" + new Date().toISOString().slice(0, 10) + ".centra";
                a.href = URL.createObjectURL(
                  new Blob([result.archive], {
                    type: "application/octet-stream",
                  }),
                );
                a.click();
                URL.revokeObjectURL(a.href);
                say("Encrypted backup prepared.");
              }
            } catch {
              say(
                "Backup failed. Check the passphrase, account and file size. Portable backups support up to 740 KB of records.",
              );
            }
          }}
        >
          <input
            type="password"
            name="secret"
            required
            minLength={16}
            maxLength={512}
            autoComplete="off"
            placeholder="Backup passphrase · at least 16 characters"
          />
          <label>
            Optional backup to restore
            <input type="file" name="archive" accept=".centra" />
          </label>
          <button>Create backup or preview selected file</button>
        </form>
      </details>
      <strong>Sessions</strong>
      {data.sessions.map((s) => (
        <article key={s.id}>
          {s.platform} · expires {new Date(s.expires).toLocaleDateString()}
          {s.current ? (
            " · this device"
          ) : (
            <button onClick={() => post("/sessions/revoke", { id: s.id })}>
              Revoke
            </button>
          )}
        </article>
      ))}
      <Automation />
      <strong>Connections</strong>
      {data.configured.cloudflare && (
        <button
          onClick={async () => {
            try {
              const zones: Partial<Item>[] = await request(
                "/providers/cloudflare",
                {},
              );
              if (
                zones.length &&
                confirm(
                  "Import " + zones.length + " missing Cloudflare domains?",
                )
              ) {
                for (const zone of zones)
                  await request("/items", { kind: "Domains", ...zone });
                location.reload();
              } else if (!zones.length) say("No new zones");
            } catch {
              say("Check Cloudflare Zone Read access");
            }
          }}
        >
          Import Cloudflare zones
        </button>
      )}
      {data.configured.vercel && (
        <button
          onClick={async () => {
            try {
              const result = await request("/providers/vercel");
              say("Vercel visit count · " + result.count);
            } catch {
              say("Check Vercel Analytics access");
            }
          }}
        >
          Check Vercel traffic
        </button>
      )}
      {Object.entries(data.configured).map(([k, v]) => (
        <p key={k}>
          {k} · {v ? "Configured" : "Missing credentials"}
        </p>
      ))}
      <button onClick={() => post("/email/test", {})}>Send test email</button>
      <button
        onClick={() => {
          const link = document.createElement("a");
          link.download = "centra-records.json";
          link.href = URL.createObjectURL(
            new Blob([JSON.stringify(items)], { type: "application/json" }),
          );
          link.click();
          URL.revokeObjectURL(link.href);
        }}
      >
        Export workspace records
      </button>
    </>
  );
}
function Inbox() {
  const [filter, choose] = useState(""),
    [only, unread] = useState(false);
  const [list, set] = useState<
    {
      id: string;
      kind: string;
      title: string;
      seen: number;
      delivery: string;
      at: number;
    }[]
  >([]);
  const [message, say] = useState("");
  useEffect(() => {
    request("/notifications")
      .then(set)
      .catch(() => say("Unavailable"));
  }, []);
  return (
    <>
      <div className="fields">
        <select
          aria-label="Notification module"
          value={filter}
          onChange={(e) => choose(e.target.value)}
        >
          <option value="">All modules</option>
          {[...new Set(list.map((n) => n.kind))].map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        <button aria-pressed={only} onClick={() => unread(!only)}>
          {only ? "Show all" : "Unread only"}
        </button>
      </div>
      {list.some((n) => !n.seen) && (
        <button
          onClick={async () => {
            try {
              await request("/notifications/read", { through: list[0].at });
              set(await request("/notifications"));
            } catch {
              say("Unable to update");
            }
          }}
        >
          Mark all read
        </button>
      )}
      <p role="status">{message || (!list.length ? "No alerts" : "")}</p>
      {list
        .filter((x) => (!only || !x.seen) && (!filter || filter === x.kind))
        .map((x) => (
          <article key={x.id}>
            <button
              className="row"
              onClick={async () => {
                try {
                  await request("/notifications", { id: x.id, seen: !x.seen });
                  set(await request("/notifications"));
                } catch {
                  say("Unable to update");
                }
              }}
            >
              <small>
                {x.kind} · {new Date(x.at).toLocaleString()} ·{" "}
                {x.delivery || "Inbox"}
              </small>
              {x.seen ? x.title : <b>● {x.title}</b>}
            </button>
          </article>
        ))}
    </>
  );
}
function excluded(x: Item) {
  return (
    ["transfer", "failed", "pending"].includes(String(x.type)) ||
    (!x.type && /^Transfers?(?: ·|$)/i.test(x.detail))
  );
}
function account(x: Item) {
  return x.account || x.detail.split(" · ")[1] || "Unassigned";
}
function Transfers({
  rows,
  refresh,
}: {
  rows: Item[];
  refresh: () => Promise<void>;
}) {
  const possible = rows
    .filter(
      (a) =>
        a.amount < 0 && !excluded(a) && a.due && account(a) !== "Unassigned",
    )
    .flatMap((a) =>
      rows
        .filter(
          (b) =>
            b.amount === -a.amount &&
            !excluded(b) &&
            Math.abs(Date.parse(a.due) - Date.parse(b.due)) <= 2 * 86400000 &&
            account(a) !== account(b) &&
            account(b) !== "Unassigned",
        )
        .map((b) => [a, b]),
    );
  return (
    <>
      {possible.map(([a, b]) => (
        <button
          key={a.id + b.id}
          onClick={async () => {
            if (confirm("Exclude both entries as an internal transfer?")) {
              try {
                await request("/transfer", {
                  entries: [a, b].map((x) => ({
                    id: x.id,
                    updated: x.updated,
                  })),
                });
                await refresh();
              } catch {
                alert("Refresh and review the entries again.");
              }
            }
          }}
        >
          Review transfer · {a.due} · {account(a)} → {account(b)} · ₹
          {b.amount / 100}
        </button>
      ))}
    </>
  );
}
type Metric = {
  label: string;
  visitors: number;
  sessions: number;
  views: number;
  total: number;
};
type Overview = {
  sites: {
    id: string;
    title: string;
    views: number;
    recent: number;
    previous: number;
  }[];
  health: {
    site: string;
    samples: number;
    good: number;
    success: number | null;
    failure: number | null;
  }[];
  expiry: string[];
  activity: { at: number; kind: string; title: string; action: string }[];
};
function Traffic({ sites }: { sites: Item[] }) {
  const [insights, setInsights] = useState<Overview | null>(null);
  useEffect(() => {
    request("/traffic/overview")
      .then(setInsights)
      .catch(() => {});
  }, [sites.length]);
  const [site, pick] = useState(""),
    [from, start] = useState(""),
    [until, end] = useState(""),
    [group, by] = useState("i.title"),
    [data, set] = useState<Record<string, Metric[]>>({}),
    [verified, verify] = useState<string[]>([]),
    [message, say] = useState("");
  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({ site, group });
    if (from) params.set("from", String(Date.parse(from)));
    if (until) params.set("until", String(Date.parse(until) + 86400000));
    request("/traffic?" + params)
      .then(({ verified, ...groups }) => {
        if (active) {
          verify(verified);
          set(groups);
          say("");
        }
      })
      .catch(() => say("Check your date range."));
    return () => {
      active = false;
    };
  }, [site, from, until, group]);
  return (
    <>
      <p>{message}</p>
      {insights && (
        <>
          <strong>Page views · last 7 days vs previous 7</strong>
          {insights.sites.map((x) => (
            <article key={x.id}>
              <button onClick={() => pick(x.id)}>{x.title}</button>
              <b>
                {x.recent} · {x.recent - x.previous >= 0 ? "+" : ""}
                {x.recent - x.previous}
              </b>
            </article>
          ))}
          {insights.health.map((h) => (
            <details key={h.site}>
              <summary>
                {h.site} · {((100 * h.good) / h.samples).toFixed(2)}% uptime ·
                30 days
              </summary>
              <p>
                {h.samples} checks · Last success{" "}
                {h.success ? new Date(h.success).toLocaleString() : "None"} ·
                Last failure{" "}
                {h.failure ? new Date(h.failure).toLocaleString() : "None"}
              </p>
            </details>
          ))}
        </>
      )}
      {sites.map((s) => (
        <details key={s.id}>
          <summary>
            {s.title} ·{" "}
            {verified.includes(s.id) ? "Verified" : "Verify ownership"}
          </summary>
          <p>
            Create a TXT record at _centra on this hostname with value centra=
            {s.id}
          </p>
          <button
            onClick={async () => {
              try {
                await request("/verify-site", { id: s.id });
                verify([...verified, s.id]);
                say("Verified");
              } catch {
                say(
                  "TXT record unavailable. Check the exact HTTPS origin and DNS record.",
                );
              }
            }}
          >
            Check DNS
          </button>
          <textarea
            readOnly
            value={
              '<script defer src="' +
              api +
              '/centra.js" data-api="' +
              api +
              '" data-site="' +
              s.id +
              '"></script>'
            }
          />
        </details>
      ))}
      <div className="fields">
        <select
          aria-label="Site"
          value={site}
          onChange={(e) => pick(e.target.value)}
        >
          <option value="">All sites</option>
          {sites.map((s) => (
            <option key={s.id} value={s.id}>
              {s.title}
            </option>
          ))}
        </select>
        <select
          aria-label="Group traffic by"
          value={group}
          onChange={(e) => by(e.target.value)}
        >
          {[
            "i.title",
            "'All'",
            "path",
            "landing",
            "ref",
            "event",
            "device",
            "browser",
            "os",
            "country",
            "campaign",
            "day",
            "week",
            "month",
          ].map((k) => (
            <option value={k} key={k}>
              {k === "i.title" ? "Website" : k === "'All'" ? "All traffic" : k}
            </option>
          ))}
        </select>
        <input
          type="date"
          aria-label="From"
          value={from}
          onChange={(e) => start(e.target.value)}
        />
        <input
          type="date"
          aria-label="Through"
          value={until}
          onChange={(e) => end(e.target.value)}
        />
      </div>
      {(data[group] || []).map((r) => (
        <article key={r.label}>
          <b>{r.label || "Unknown"}</b> {r.visitors} visitors · {r.sessions}{" "}
          sessions · {r.views} views · {r.total} events
        </article>
      ))}
    </>
  );
}
function Dashboard({
  items,
  today,
  select,
  money,
  checks,
}: {
  items: Item[];
  today: string;
  select: (s: string) => void;
  money: (v: number) => string;
  checks: { site: string; status: number }[];
}) {
  const [summary, overview] = useState<Overview | null>(null);
  const [hidden, hide] = useState<string[]>([]);
  const [alerts, count] = useState(0),
    [name, setName] = useState(""),
    [views, track] = useState(0);
  useEffect(() => {
    request("/settings")
      .then((d) => {
        setName(d.settings.name || "");
        hide((d.settings.dashboard || "").split(","));
      })
      .catch(() => {});
    request("/traffic/overview")
      .then((d: Overview) => {
        overview(d);
        track(d.sites.reduce((sum, x) => sum + x.views, 0));
      })
      .catch(() => {});
    request("/notifications")
      .then((d) => count(d.filter((n: { seen: number }) => !n.seen).length))
      .catch(() => {});
  }, []);
  const upcoming = items
    .filter(
      (x) =>
        !x.done &&
        x.due >= today &&
        [
          "Calendar",
          "Reminders",
          "Bills",
          "Subscriptions",
          "Domains",
          "Milestones",
          "Exams",
        ].includes(x.kind),
    )
    .sort((a, b) => a.due.localeCompare(b.due));
  const month = items.filter(
    (x) =>
      x.kind === "Finance" &&
      x.due.startsWith(today.slice(0, 7)) &&
      !excluded(x),
  );
  const received = month
    .filter(
      (x) => x.amount > 0 && !["refund", "reversal"].includes(String(x.type)),
    )
    .reduce((t, x) => t + x.amount, 0);
  const net = month.reduce((t, x) => t + x.amount, 0);
  const latest = [
    ...new Map([...checks].reverse().map((c) => [c.site, c.status])).values(),
  ];
  const hour = new Date().getHours();
  return (
    <>
      <p>
        Good {hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening"}
        {name ? ", " + name : ""} ·{" "}
        {new Date(today + "T12:00").toLocaleDateString("en-IN", {
          weekday: "long",
          month: "long",
          day: "numeric",
        })}
      </p>
      <div className="overview">
        {[
          [
            "Projects",
            items.filter((x) => x.kind === "Projects" && !x.done).length +
              " active",
          ],
          ["Notifications", alerts + " unread"],
          ["Finance", money(net) + " net"],
          ["Sites", summary ? views + " views · 30 days" : "Unavailable"],
        ]
          .filter(([k]) => !hidden.includes(k))
          .map(([k, v]) => (
            <button key={k} onClick={() => select(k)}>
              <small>{k}</small>
              <b>{v}</b>
            </button>
          ))}
      </div>
      {!hidden.includes("Finance") && month.length > 0 && (
        <p>
          This month · {money(received)} received · {money(received - net)}{" "}
          spent
        </p>
      )}
      {!hidden.includes("Sites") && latest.length > 0 && (
        <p>
          {latest.filter((s) => s >= 200 && s < 400).length} of {latest.length}{" "}
          checked websites available
        </p>
      )}
      {!hidden.includes("Vault") && !!summary?.expiry.length && (
        <button onClick={() => select("Vault")}>
          Document expiry · {summary.expiry.join(", ")}
        </button>
      )}
      {!hidden.includes("Activity") && !!summary?.activity.length && (
        <details>
          <summary>Recent activity</summary>
          {summary.activity
            .filter((x) => !hidden.includes(x.kind))
            .map((x, i) => (
              <button key={i} onClick={() => select(x.kind)}>
                {new Date(x.at).toLocaleDateString()} · {x.title} · {x.action}
              </button>
            ))}
        </details>
      )}
      {!hidden.includes("Upcoming") && upcoming.length > 0 && (
        <details open>
          <summary>Coming up</summary>
          {upcoming.slice(0, 6).map((x) => (
            <button key={x.id} onClick={() => select(x.kind)}>
              {x.due} · {x.title}
            </button>
          ))}
        </details>
      )}
      {!hidden.includes("Notes") && items.some((x) => x.kind === "Notes") && (
        <details>
          <summary>Recent notes</summary>
          {items
            .filter((x) => x.kind === "Notes")
            .slice(0, 4)
            .map((x) => (
              <button key={x.id} onClick={() => select(x.kind)}>
                {x.title}
              </button>
            ))}
        </details>
      )}
      <strong>Open tasks and today’s deadlines</strong>
    </>
  );
}
function Reports({
  rows,
  items,
  money,
}: {
  rows: Item[];
  items: Item[];
  money: (n: number) => string;
}) {
  const [key, choose] = useState("Account");
  const totals = new Map<
    string,
    { received: number; spent: number; count: number; months: Set<string> }
  >();
  const clean = rows.filter((i) => !excluded(i));
  for (const x of clean) {
    const label =
      key === "Account"
        ? String(account(x))
        : key === "Month"
          ? x.due.slice(0, 7)
          : key === "Year"
            ? x.due.slice(0, 4)
            : String(x.merchant || x.title);
    const row = totals.get(label) || {
      received: 0,
      spent: 0,
      count: 0,
      months: new Set<string>(),
    };
    if (x.amount > 0 && !["refund", "reversal"].includes(String(x.type)))
      row.received += x.amount;
    else row.spent -= x.amount;
    row.count++;
    row.months.add(x.due.slice(0, 7));
    totals.set(label, row);
  }
  return (
    <details>
      <summary>Comparisons and recurring payments</summary>
      <select value={key} onChange={(e) => choose(e.target.value)}>
        {["Account", "Merchant", "Month", "Year"].map((k) => (
          <option key={k}>{k}</option>
        ))}
      </select>
      {[...totals]
        .sort(([a, x], [b, y]) =>
          key === "Merchant" ? y.spent - x.spent : b.localeCompare(a),
        )
        .map(([label, r]) => (
          <article key={label}>
            {label || "Undated"} · {money(r.received)} in · {money(r.spent)} out
            · {r.count} entries{" "}
            {key === "Merchant" && r.months.size >= 3
              ? "· possibly recurring"
              : ""}
          </article>
        ))}
      <strong>Largest expenses</strong>
      {clean
        .filter((x) => x.amount < 0)
        .sort((a, b) => a.amount - b.amount)
        .slice(0, 5)
        .map((x) => (
          <p key={x.id}>
            {x.title} · {money(-x.amount)}
          </p>
        ))}
      {items
        .filter((x) => x.kind === "Budgets")
        .map((b) => {
          const total = clean
            .filter(
              (x) =>
                x.amount < 0 &&
                x.due.startsWith(b.due.slice(0, 7)) &&
                (!b.category || b.category === x.category),
            )
            .reduce((t, x) => t - x.amount, 0);
          return (
            <p key={b.id}>
              {b.title} · {money(total)} of {money(b.amount)}
            </p>
          );
        })}
    </details>
  );
}
function Automation() {
  type Log = {
    runs: { name: string; started: number; finished: number; status: string }[];
    attempts: {
      id: string;
      title: string;
      via: string;
      status: string;
      attempts: number;
    }[];
  };
  const [data, set] = useState<Log | null>(null),
    [status, message] = useState("");
  useEffect(() => {
    request("/automation")
      .then(set)
      .catch(() => message("Unable to load job history"));
  }, []);
  return (
    <details>
      <summary>Scheduled jobs and deliveries</summary>
      <p>{status}</p>
      <button
        onClick={() =>
          request("/automation")
            .then(set)
            .catch(() => message("Unable to refresh"))
        }
      >
        Refresh history
      </button>
      {!data?.runs.length && <p>Waiting for the first scheduler run.</p>}
      {data?.runs.map((r) => (
        <p key={r.name + r.started}>
          {r.name} · {new Date(r.started).toLocaleString()} · {r.status}{" "}
          {r.finished ? ((r.finished - r.started) / 1000).toFixed(1) + "s" : ""}
        </p>
      ))}
      {data?.attempts.map((a, i) => (
        <article key={i}>
          {a.title} · {a.via} · {a.status} · {a.attempts} attempts{" "}
          {["failed", "permanent"].includes(a.status) && (
            <button
              onClick={async () => {
                try {
                  const { queued } = await request("/automation/retry", {
                    id: a.id,
                  });
                  message(queued + " deliveries queued");
                  set(await request("/automation"));
                } catch {
                  message("Unable to retry");
                }
              }}
            >
              Retry failed channels
            </button>
          )}
        </article>
      ))}
    </details>
  );
}
