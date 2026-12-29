const sensitive = new Set(
  "Finance Accounts Goals Budgets Bills Subscriptions".split(" "),
);
const json = (value, status = 200) =>
  new Response(JSON.stringify(value), { status });
export function offline(send, notify) {
  let state,
    chain = Promise.resolve(),
    online = true,
    issue = "";
  async function persist(next) {
    const r = await send("/local", "POST", next);
    if (!r.ok)
      throw Error("Device storage failed. Keep this window open and retry.");
    state = next;
  }
  function status() {
    notify({
      online,
      issue,
      count: state.queue.length,
      finance: state.finance,
      first: state.queue[0],
    });
  }
  async function flush() {
    issue = "";
    while (state.queue.length) {
      const [op, ...rest] = state.queue;
      const path =
        op.method === "DELETE"
          ? "/items/" + op.id + "?updated=" + op.version
          : op.path;
      const r = await send(path, op.method, op.data);
      if (!r.ok) {
        online = r.status < 500;
        if (online)
          issue =
            (r.status === 409 || r.status === 404
              ? "Changed on another device"
              : "Edit rejected") +
            " · " +
            op.title;
        break;
      }
      online = true;
      let next = rest,
        items = state.items;
      if (op.path === "/items" && op.method === "POST") {
        const { updated } = await r.json();
        next = rest.map((x) =>
          x.id !== op.id
            ? x
            : {
                ...x,
                version: updated,
                data: x.data && { ...x.data, updated },
              },
        );
        items = items.map((x) => (x.id === op.id ? { ...x, updated } : x));
      }
      await persist({ ...state, queue: next, items });
    }
    status();
  }
  async function handle(path, method, data) {
    if (!state) {
      const local = await send("/local", "GET");
      if (!local.ok) throw Error("Cannot read encrypted workspace");
      state = {
        items: [],
        habits: [],
        finance: false,
        queue: [],
        ...(await local.json()),
      };
      status();
    }
    if (path === "/finance-cache") {
      if (state.queue.some((x) => sensitive.has(x.kind)))
        throw Error("Sync finance edits first");
      await persist({
        ...state,
        finance: !state.finance,
        items: state.items.filter((x) => !sensitive.has(x.kind)),
      });
      status();
      return json({});
    }
    if (path === "/resolve") {
      const [op, ...rest] = state.queue;
      if (!issue || !op) return json({}, 409);
      if (data.copy) {
        if (op.method !== "POST" || op.path !== "/items") return json({}, 400);
        const id = crypto.randomUUID();
        const replace = (x) => (x === op.id ? id : x);
        const row = {
          ...op.data,
          id: undefined,
          updated: undefined,
          operation: id,
          localCreate: true,
        };
        const queue = [
          { ...op, id, data: row },
          ...rest.map((x) => ({
            ...x,
            id: replace(x.id),
            data: x.data && {
              ...x.data,
              id: replace(x.data.id),
              project: replace(x.data.project),
              parent: replace(x.data.parent),
            },
          })),
        ];
        await persist({
          ...state,
          queue,
          items: state.items.map((x) => ({
            ...x,
            id: replace(x.id),
            project: replace(x.project),
            parent: replace(x.parent),
          })),
        });
      } else await persist({ ...state, queue: rest });
      await flush();
      return json({});
    }
    if (method === "GET") {
      if (path === "/items") await flush();
      const key = path.slice(1);
      if (!state.queue.length || online) {
        const r = await send(path, method);
        online = r.status < 500;
        if (r.ok) {
          const rows = await r.json();
          let merged = rows;
          for (const op of state.queue) {
            if (op.path !== path) continue;
            merged = apply(merged, op);
          }
          const cached =
            path === "/items"
              ? merged.filter((x) => state.finance || !sensitive.has(x.kind))
              : merged;
          await persist({ ...state, [key]: cached });
          status();
          return json(merged);
        }
        if (online) return r;
      }
      status();
      return json(state[key]);
    }
    const deleting = method === "DELETE",
      habit = path === "/habits";
    const id = deleting
      ? path.split("/")[2].split("?")[0]
      : data.id || crypto.randomUUID();
    const old = state.items.find((x) => x.id === id);
    const kind = old?.kind || data?.kind;
    if (
      (!old && deleting && !state.queue.some((op) => op.id === id)) ||
      (!state.finance && sensitive.has(kind))
    ) {
      if (!online)
        throw Error(
          "Enable encrypted finance storage while online to edit these records offline",
        );
      return send(path, method, data);
    }
    const op = {
      id,
      method,
      path: habit ? path : "/items",
      kind,
      title: data?.title || old?.title,
      version: old?.updated,
      data: deleting
        ? undefined
        : habit
          ? data
          : {
              ...data,
              operation: data.id ? crypto.randomUUID() : id,
              localCreate: !data.id,
            },
    };
    const key = habit ? "habits" : "items";
    await persist({
      ...state,
      queue: [...state.queue, op],
      [key]: apply(state[key], op),
    });
    status();
    if (online && !issue) await flush();
    return json({ id });
  }
  function apply(rows, op) {
    if (op.path === "/habits") {
      const { day, checked } = op.data;
      const rest = rows.filter((x) => x.item !== op.id || x.day !== day);
      return checked ? [...rest, { item: op.id, day }] : rest;
    }
    const rest = rows.filter((x) => x.id !== op.id);
    if (op.method === "DELETE")
      return rest.map((x) => ({
        ...x,
        project: x.project === op.id ? null : x.project,
        parent: x.parent === op.id ? null : x.parent,
      }));
    const row = {
      detail: "",
      amount: 0,
      due: "",
      done: 0,
      ...rows.find((x) => x.id === op.id),
      ...op.data,
      id: op.id,
    };
    row.done = Number(!!row.done);
    return [row, ...rest];
  }
  return (path, method, data) => {
    const result = chain.then(() => handle(path, method, data));
    chain = result.catch(() => {});
    return result;
  };
}
