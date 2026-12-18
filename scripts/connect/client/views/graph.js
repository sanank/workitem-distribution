import { get } from "../lib/api.js";
import { h, s, statusBadge, showTooltip, hideTooltip } from "../lib/dom.js";

export async function render() {
  const g = await get("/api/graph");
  return h(
    "div",
    { class: "graph" },
    h("div", { class: "page-head" }, h("h1", {}, "Project graph"), h("span", { class: "sub" }, `${g.modules.length} modules · ${g.moduleEdges.length} links between modules · ${Object.keys(g.dependencies).length} external dependencies`)),
    h("section", { class: "card" }, h("h2", {}, "Modules"), h("p", { class: "muted" }, "Arrows point from a module to what it depends on. Hover a module to highlight its links."), moduleGraph(g)),
    h("section", { class: "card" }, h("h2", {}, "Workitem execution order"), wiChains(g)),
    h(
      "section",
      { class: "card" },
      h("h2", {}, "External dependencies"),
      Object.keys(g.dependencies).length
        ? h("table", {}, h("tbody", {}, Object.entries(g.dependencies).map(([name, d]) => h("tr", {}, h("td", {}, name), h("td", { class: "muted" }, (d && d.purpose) || "")))))
        : h("p", { class: "muted" }, "None recorded in project-graph.json.")
    )
  );
}

/** Layered layout: column = longest dependency chain below the module (sinks on the left). */
function moduleGraph(g) {
  if (!g.modules.length) return h("p", { class: "empty" }, "No modules in project-graph.json. Run /workitem --rebase.");

  const deps = Object.fromEntries(g.modules.map((m) => [m.id, []]));
  for (const e of g.moduleEdges) deps[e.from].push(e.to);

  const depth = {};
  const visiting = new Set();
  const depthOf = (id) => {
    if (depth[id] !== undefined) return depth[id];
    if (visiting.has(id)) return 0; // cycle guard
    visiting.add(id);
    const d = deps[id].length ? 1 + Math.max(...deps[id].map(depthOf)) : 0;
    visiting.delete(id);
    return (depth[id] = d);
  };
  g.modules.forEach((m) => depthOf(m.id));

  const cols = [];
  for (const m of g.modules) (cols[depth[m.id]] = cols[depth[m.id]] || []).push(m);
  cols.forEach((c) => c && c.sort((a, b) => a.id.localeCompare(b.id)));

  const nodeW = 170;
  const nodeH = 40;
  const colGap = 90;
  const rowGap = 18;
  const pad = 20;
  const maxRows = Math.max(...cols.map((c) => (c ? c.length : 0)));
  const width = pad * 2 + cols.length * nodeW + (cols.length - 1) * colGap;
  const height = pad * 2 + maxRows * nodeH + (maxRows - 1) * rowGap;

  const pos = {};
  cols.forEach((c, ci) => {
    if (!c) return;
    const offset = ((maxRows - c.length) * (nodeH + rowGap)) / 2;
    c.forEach((m, ri) => (pos[m.id] = { x: pad + ci * (nodeW + colGap), y: pad + offset + ri * (nodeH + rowGap) }));
  });

  const svg = s("svg", { viewBox: `0 0 ${width} ${height}`, style: `max-width:${width}px`, role: "img", "aria-label": "Module dependency graph" });
  svg.append(
    s("defs", {}, s("marker", { id: "arrow", viewBox: "0 0 10 10", refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: "auto-start-reverse" }, s("path", { d: "M0,0L10,5L0,10z" })))
  );

  const edgeEls = g.moduleEdges.map((e) => {
    const a = pos[e.from];
    const b = pos[e.to];
    // from the left side of the dependent to the right side of the dependency
    const x1 = a.x;
    const y1 = a.y + nodeH / 2;
    const x2 = b.x + nodeW;
    const y2 = b.y + nodeH / 2;
    const mx = (x1 + x2) / 2;
    const el = s("path", { class: "edge", d: `M${x1},${y1}C${mx},${y1} ${mx},${y2} ${x2},${y2}`, "marker-end": "url(#arrow)" });
    el.dataset.from = e.from;
    el.dataset.to = e.to;
    return el;
  });
  svg.append(...edgeEls);

  const nodeEls = g.modules.map((m) => {
    const p = pos[m.id];
    const label = m.id.length > 22 ? m.id.slice(0, 21) + "…" : m.id;
    const el = s(
      "g",
      { class: "node", transform: `translate(${p.x},${p.y})`, tabindex: 0 },
      s("rect", { width: nodeW, height: nodeH }),
      s("text", { x: 10, y: 17 }, label),
      s("text", { class: "meta", x: 10, y: 32 }, `${m.files} key file${m.files === 1 ? "" : "s"}${m.layer ? " · " + m.layer : ""}`)
    );
    el.dataset.id = m.id;
    const on = (evt) => {
      const linked = new Set([m.id]);
      edgeEls.forEach((e) => {
        const hit = e.dataset.from === m.id || e.dataset.to === m.id;
        e.classList.toggle("hl", hit);
        if (hit) linked.add(e.dataset.from).add(e.dataset.to);
      });
      nodeEls.forEach((n) => {
        n.classList.toggle("hl", n.dataset.id === m.id);
        n.classList.toggle("dim", !linked.has(n.dataset.id));
      });
      if (evt && evt.clientX) {
        const usedBy = g.moduleEdges.filter((e) => e.to === m.id).map((e) => e.from);
        showTooltip(evt, m.id, [
          ["Purpose", m.purpose || "—"],
          ["Depends on", m.dependsOn.join(", ") || "—"],
          ["Used by", usedBy.join(", ") || "—"],
        ]);
      }
    };
    const off = () => {
      edgeEls.forEach((e) => e.classList.remove("hl"));
      nodeEls.forEach((n) => n.classList.remove("hl", "dim"));
      hideTooltip();
    };
    el.addEventListener("mousemove", on);
    el.addEventListener("focus", () => on());
    el.addEventListener("mouseleave", off);
    el.addEventListener("blur", off);
    return el;
  });
  svg.append(...nodeEls);

  return h("div", { style: { overflowX: "auto" } }, svg);
}

/** Chains built from prev/next links; WIs outside any chain are listed after. */
function wiChains(g) {
  if (!g.workitems.length) return h("p", { class: "empty" }, "No workitems yet.");
  const byId = Object.fromEntries(g.workitems.map((w) => [w.id, w]));
  const next = {};
  const hasPrev = new Set();
  for (const e of g.chainEdges) {
    next[e.from] = e.to;
    hasPrev.add(e.to);
  }
  const chains = [];
  const seen = new Set();
  for (const w of g.workitems) {
    if (hasPrev.has(w.id) || !next[w.id]) continue;
    const chain = [];
    for (let cur = w.id; cur && !seen.has(cur); cur = next[cur]) {
      seen.add(cur);
      chain.push(byId[cur]);
    }
    chains.push(chain);
  }
  const loose = g.workitems.filter((w) => !seen.has(w.id));
  const pill = (w) => h("span", { class: "tag" }, h("a", { href: `#/wi/${w.id}` }, `WI#${String(w.id).padStart(3, "0")}`), " ", statusBadge(w.status));

  return h(
    "div",
    {},
    chains.length ? chains.map((c) => h("div", { class: "chain" }, c.map((w, i) => [i ? h("span", { class: "arrow", "aria-hidden": "true" }, "→") : null, pill(w)]))) : h("p", { class: "muted" }, "No prev/next links set yet."),
    loose.length ? h("div", {}, h("p", { class: "muted" }, "Not in a chain:"), h("div", { class: "chain" }, loose.map(pill))) : null
  );
}
