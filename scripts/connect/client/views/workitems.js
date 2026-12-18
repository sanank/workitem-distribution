import { get } from "../lib/api.js";
import { h, statusBadge, progressBar, timeAgo, commandChip } from "../lib/dom.js";
import { renderInline } from "../lib/markdown.js";

const pad = (n) => String(n).padStart(3, "0");
const STATUS_RANK = { "in-progress": 0, validating: 1, ready: 2, drafting: 3, complete: 4, unknown: 5 };

// Sort keys per column
const COLUMNS = [
  { key: "id", label: "ID", value: (w) => Number(w.id) },
  { key: "title", label: "Title", value: (w) => String(w.title || "").toLowerCase() },
  { key: "status", label: "Status", value: (w) => STATUS_RANK[w.status] ?? 9 },
  { key: "progress", label: "Progress", value: (w) => (w.progress.items.total ? w.progress.items.completed / w.progress.items.total : 0) },
  { key: "blocked", label: "Blocked", value: (w) => w.blocked },
  { key: "groups", label: "Groups", value: (w) => w.groups.join(",") },
  { key: "updated", label: "Last changed", value: (w) => w.updated || "" },
];

export async function render(_params, query) {
  const wis = await get("/api/workitems");
  const statuses = [...new Set(wis.map((w) => w.status))].sort();
  const groups = [...new Set(wis.flatMap((w) => w.groups))].sort();

  const state = {
    q: query.get("q") || "",
    status: query.get("status") || "",
    group: query.get("group") || "",
    sort: query.get("sort") || "id",
    dir: query.get("dir") || "desc",
  };
  const body = h("tbody");
  const head = h("tr");
  const count = h("span", { class: "muted" });

  // Keep filters in the URL so a view can be bookmarked or shared (without re-rendering)
  const syncUrl = () => {
    const qs = new URLSearchParams();
    for (const k of ["q", "status", "group"]) if (state[k]) qs.set(k, state[k]);
    if (state.sort !== "id" || state.dir !== "desc") qs.set("sort", state.sort), qs.set("dir", state.dir);
    const s = qs.toString();
    history.replaceState(null, "", `${location.pathname}${location.search}#/workitems${s ? "?" + s : ""}`);
  };

  const drawHead = () =>
    head.replaceChildren(
      ...COLUMNS.map((c) => {
        const active = state.sort === c.key;
        return h(
          "th",
          { "aria-sort": active ? (state.dir === "asc" ? "ascending" : "descending") : "none" },
          h(
            "button",
            {
              class: "sort",
              type: "button",
              onclick: () => {
                state.dir = state.sort === c.key && state.dir === "desc" ? "asc" : "desc";
                state.sort = c.key;
                drawHead();
                draw();
              },
            },
            c.label,
            h("span", { class: "sort-mark", "aria-hidden": "true" }, active ? (state.dir === "asc" ? " ▲" : " ▼") : "")
          )
        );
      })
    );

  const draw = () => {
    const q = state.q.toLowerCase();
    const col = COLUMNS.find((c) => c.key === state.sort) || COLUMNS[0];
    const rows = wis
      .filter(
        (w) =>
          (!state.status || w.status === state.status) &&
          (!state.group || w.groups.includes(state.group)) &&
          (!q || `wi#${pad(w.id)} wi#${w.id} ${w.title} ${w.type}`.toLowerCase().includes(q))
      )
      .sort((a, b) => {
        const x = col.value(a);
        const y = col.value(b);
        const c = x < y ? -1 : x > y ? 1 : 0;
        return state.dir === "asc" ? c : -c;
      });
    count.textContent = `${rows.length} of ${wis.length}`;
    body.replaceChildren(
      ...rows.map((w) =>
        h(
          "tr",
          {},
          h("td", {}, h("a", { href: `#/wi/${w.id}` }, `WI#${pad(w.id)}`)),
          h(
            "td",
            {},
            w.title || h("span", { class: "muted" }, "(untitled)"),
            w.nextTask && w.status !== "complete" ? h("div", { class: "muted small", html: `next: ${w.nextTask.number} ${renderInline(w.nextTask.description)}` }) : null
          ),
          h("td", {}, statusBadge(w.status)),
          h("td", {}, progressBar(w.progress.items.completed, w.progress.items.total)),
          h("td", { class: "num" }, w.blocked ? String(w.blocked) : h("span", { class: "muted" }, "—")),
          h("td", {}, w.groups.map((g) => h("span", { class: "tag" }, g))),
          h("td", { class: "muted", title: w.updated || "" }, w.updated ? timeAgo(w.updated) : "—")
        )
      )
    );
    if (!rows.length) {
      body.append(
        h(
          "tr",
          {},
          h("td", { colspan: COLUMNS.length, class: "empty" }, wis.length ? "No workitems match." : h("span", {}, "No workitems yet. Plan one in Claude Code: ", commandChip("/workitem --new <title>")))
        )
      );
    }
    syncUrl();
  };

  const select = (label, key, options) =>
    h(
      "select",
      { "aria-label": label, onchange: (e) => ((state[key] = e.target.value), draw()) },
      h("option", { value: "" }, `All ${label.toLowerCase()}`),
      options.map((o) => h("option", { value: o, selected: state[key] === o }, o))
    );

  drawHead();
  draw();
  return h(
    "div",
    {},
    h("div", { class: "page-head" }, h("h1", {}, "Workitems"), count),
    h(
      "div",
      { class: "toolbar" },
      h("input", { type: "search", placeholder: "Filter by id, title, type…", value: state.q, "aria-label": "Filter workitems", oninput: (e) => ((state.q = e.target.value), draw()) }),
      select("Statuses", "status", statuses),
      groups.length ? select("Groups", "group", groups) : null,
      h("span", { class: "spacer" }),
      h("a", { class: "btn primary", href: "#/plan" }, "Plan a new WI")
    ),
    h("div", { class: "card" }, h("table", {}, h("thead", {}, head), body))
  );
}
