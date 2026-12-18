import { get } from "../lib/api.js";
import { h, fmtInt, statusBadge, progressBar, shortPath, timeAgo, commandChip, editorLink, showTooltip, hideTooltip } from "../lib/dom.js";
import { renderMarkdown, renderInline } from "../lib/markdown.js";

const STATUS_ORDER = ["in-progress", "validating", "ready", "drafting", "complete", "unknown"];

export async function render() {
  const [p, wis, docs] = await Promise.all([get("/api/project"), get("/api/workitems"), get("/api/docs")]);
  const proj = p.project || {};
  const pad = (n) => String(n).padStart(3, "0");

  const byStatus = {};
  for (const w of wis) byStatus[w.status] = (byStatus[w.status] || 0) + 1;
  const active = wis.filter((w) => w.status === "in-progress" || w.status === "validating");
  const blockedWis = wis.filter((w) => w.blocked > 0 && w.status !== "complete");
  const recent = [...wis].sort((a, b) => String(b.updated).localeCompare(String(a.updated))).slice(0, 5);
  const stale = docs.docs.filter((d) => d.stale.length);

  return h(
    "div",
    {},
    h(
      "div",
      { class: "page-head" },
      h("h1", {}, p.meta.projectName || proj.name || "Project"),
      h("span", { class: "sub" }, [proj.type, proj.language, proj.framework].filter((x) => x && x !== "unknown").join(" · ")),
      p.meta.projectId ? h("code", { class: "muted", title: "Project id — stays the same if the project is renamed" }, p.meta.projectId) : null
    ),
    h(
      "div",
      { class: "tiles" },
      tile("Workitems", fmtInt(wis.length), wis.length ? `${active.length} active · ${blockedWis.length} with blocked items` : "none yet"),
      tile("Docs", fmtInt(docs.docs.length), stale.length ? `${stale.length} stale` : "none stale"),
      tile("Modules", fmtInt(p.counts.modules), `${fmtInt(p.counts.dependencies)} external dependencies`),
      tile("Deferred TODOs", fmtInt(p.counts.todos), "in todos.json")
    ),
    wis.length ? h("section", { class: "card" }, h("h2", {}, "Workitems by status"), statusBar(byStatus, wis.length)) : null,
    h(
      "div",
      { class: "grid-2" },
      h(
        "section",
        { class: "card" },
        h("h2", {}, "Active workitems"),
        active.length
          ? h(
              "table",
              {},
              h(
                "tbody",
                {},
                active.map((w) =>
                  h(
                    "tr",
                    {},
                    h("td", {}, h("a", { href: `#/wi/${w.id}` }, `WI#${pad(w.id)}`)),
                    h("td", {}, w.title, w.nextTask ? h("div", { class: "muted small", html: `next: ${w.nextTask.number} ${renderInline(w.nextTask.description)}` }) : null),
                    h("td", {}, statusBadge(w.status)),
                    h("td", {}, progressBar(w.progress.items.completed, w.progress.items.total))
                  )
                )
              )
            )
          : wis.length
            ? h("p", { class: "muted" }, "Nothing in progress. ", h("a", { href: "#/workitems" }, "All workitems"))
            : h("div", {}, h("p", { class: "muted" }, "No workitems yet. Plan the first one in Claude Code:"), commandChip("/workitem --new <title>"))
      ),
      h(
        "section",
        { class: "card" },
        h("h2", {}, "Recently changed"),
        recent.length
          ? h(
              "table",
              {},
              h(
                "tbody",
                {},
                recent.map((w) =>
                  h(
                    "tr",
                    {},
                    h("td", {}, h("a", { href: `#/wi/${w.id}` }, `WI#${pad(w.id)}`)),
                    h("td", {}, w.title),
                    h("td", { class: "muted", title: w.updated }, timeAgo(w.updated))
                  )
                )
              )
            )
          : h("p", { class: "muted" }, "—")
      ),
      h(
        "section",
        { class: "card" },
        h("h2", {}, "Docs needing revision"),
        stale.length
          ? h(
              "div",
              {},
              h("ul", {}, stale.map((d) => h("li", {}, h("a", { href: `#/docs/${d.slug}` }, d.title), " ", h("span", { class: "flag" }, d.stale.join("; "))))),
              commandChip("/workitem --doc --revise stale")
            )
          : docs.docs.length
            ? h("p", { class: "muted" }, "All docs are fresh.")
            : h("div", {}, h("p", { class: "muted" }, "No docs yet. Create one for a key library or service:"), commandChip("/workitem --doc <name>"))
      ),
      h(
        "section",
        { class: "card" },
        h("h2", {}, "Blocked work"),
        blockedWis.length
          ? h(
              "ul",
              {},
              blockedWis.map((w) => h("li", {}, h("a", { href: `#/wi/${w.id}` }, `WI#${pad(w.id)}`), ` ${w.title} — `, h("span", { class: "muted" }, `${w.blocked} item${w.blocked === 1 ? "" : "s"} waiting on others`)))
            )
          : h("p", { class: "muted" }, "Nothing is blocked.")
      )
    ),
    h(
      "section",
      { class: "card" },
      h("h2", {}, "Project meta"),
      h(
        "table",
        { class: "kv" },
        h(
          "tbody",
          {},
          row("Root", h("span", {}, shortPath(p.root, 4), " ", editorLink(p.root, "Open"))),
          row("Workitem data", shortPath(p.wiRoot, 4)),
          row("Next WI number", p.meta.counter != null ? `WI#${pad(p.meta.counter + 1)}` : "—"),
          row("Restricted branches", (p.meta.restrictedBranches || []).join(", ") || "—"),
          row("Last revise", p.meta.revise ? `${p.meta.revise.at} (${String(p.meta.revise.sha).slice(0, 7)})` : h("span", {}, "never ", commandChip("/workitem --revise"))),
          row("Entry points", p.entryPoints.join(", ") || "—"),
          row("Layers", Object.entries(p.layers).map(([k, v]) => `${k}: ${v}`).join(" · ") || "—"),
          row("Testing", (p.testing.frameworks || []).map((f) => f.name).join(", ") || "—")
        )
      ),
      details("conventions.json", h("pre", {}, JSON.stringify(p.conventions, null, 2))),
      details("todos.json", h("pre", {}, JSON.stringify(p.todos, null, 2))),
      p.feedback.trim() ? details("feedback.md", h("div", { class: "md", html: renderMarkdown(p.feedback) })) : null
    )
  );
}

/** One stacked bar of WI counts per status, with a labelled legend (identity never by color alone). */
function statusBar(byStatus, total) {
  const present = STATUS_ORDER.filter((s) => byStatus[s]);
  const bar = h(
    "div",
    { class: "status-bar", role: "img", "aria-label": present.map((s) => `${byStatus[s]} ${s}`).join(", ") },
    present.map((s) => {
      const seg = h("span", { class: `seg ${s}`, style: { flexGrow: String(byStatus[s]) } });
      seg.addEventListener("mousemove", (e) => showTooltip(e, s, [["Workitems", String(byStatus[s])], ["Share", `${Math.round((byStatus[s] / total) * 100)}%`]]));
      seg.addEventListener("mouseleave", hideTooltip);
      seg.addEventListener("click", () => (location.hash = `#/workitems?status=${s}`));
      return seg;
    })
  );
  const legend = h(
    "div",
    { class: "legend" },
    present.map((s) => h("a", { href: `#/workitems?status=${s}`, class: "legend-item" }, h("span", { class: `status ${s}` }, s), h("b", {}, byStatus[s])))
  );
  return h("div", {}, bar, legend);
}

function tile(label, value, hint) {
  return h("div", { class: "tile" }, h("div", { class: "label" }, label), h("div", { class: "value" }, value), h("div", { class: "hint" }, hint));
}

function row(k, v) {
  return h("tr", {}, h("th", { scope: "row" }, k), h("td", {}, v));
}

function details(summary, body) {
  return h("details", {}, h("summary", {}, summary), body);
}
