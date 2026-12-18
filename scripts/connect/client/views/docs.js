import { get } from "../lib/api.js";
import { h, commandChip } from "../lib/dom.js";

export async function render(_params, query) {
  const { docs, groups } = await get("/api/docs");
  const kinds = [...new Set(docs.map((d) => d.kind))].sort();
  const state = { q: query.get("q") || "", kind: query.get("kind") || "", group: query.get("group") || "", stale: query.get("stale") === "1" };

  // Keep filters in the URL (bookmarkable, and they survive a live refresh)
  const syncUrl = () => {
    const qs = new URLSearchParams();
    for (const k of ["q", "kind", "group"]) if (state[k]) qs.set(k, state[k]);
    if (state.stale) qs.set("stale", "1");
    const s = qs.toString();
    history.replaceState(null, "", `${location.pathname}${location.search}#/docs${s ? "?" + s : ""}`);
  };
  const list = h("div");
  const count = h("span", { class: "muted" });

  const draw = () => {
    const q = state.q.toLowerCase();
    const rows = docs.filter(
      (d) =>
        (!state.kind || d.kind === state.kind) &&
        (!state.group || d.groups.includes(state.group)) &&
        (!state.stale || d.stale.length) &&
        (!q || `${d.slug} ${d.title} ${d.subject ? d.subject.name : ""}`.toLowerCase().includes(q))
    );
    count.textContent = `${rows.length} of ${docs.length}`;
    list.replaceChildren(
      rows.length
        ? h(
            "table",
            {},
            h("thead", {}, h("tr", {}, ["Doc", "Kind", "Covers", "Draft", "Sources", "Mentioned in", "Updated", "Groups", ""].map((t) => h("th", {}, t)))),
            h(
              "tbody",
              {},
              rows.map((d) =>
                h(
                  "tr",
                  {},
                  h("td", {}, h("a", { href: `#/docs/${d.slug}` }, d.title), h("div", { class: "muted" }, d.slug)),
                  h("td", {}, d.kind),
                  h("td", {}, d.subject && d.subject.name ? `${d.subject.name}${d.subject.version ? "@" + d.subject.version : ""}` : "—"),
                  h("td", {}, d.latest, d.versions.length > 1 ? h("span", { class: "muted" }, ` (${d.versions.length} drafts)`) : null),
                  h("td", { class: "num" }, d.sources ? String(d.sources) : h("span", { class: "flag", title: "No sources listed" }, "0")),
                  h(
                    "td",
                    {},
                    d.mentionedIn.length
                      ? d.mentionedIn.slice(0, 4).map((w, i) => [i ? " " : "", h("a", { class: "tag", href: `#/wi/${w.id}`, title: w.title }, `WI#${String(w.id).padStart(3, "0")}`)])
                      : h("span", { class: "muted" }, "—"),
                    d.mentionedIn.length > 4 ? h("span", { class: "muted" }, ` +${d.mentionedIn.length - 4}`) : null
                  ),
                  h("td", { class: "muted" }, String(d.updated || "—").slice(0, 10)),
                  h("td", {}, d.groups.map((g) => h("span", { class: "tag", title: (groups[g] && groups[g].description) || "" }, g))),
                  h("td", {}, d.stale.length ? h("span", { class: "flag" }, "stale: ", d.stale.join("; ")) : null)
                )
              )
            )
          )
        : docs.length
          ? h("p", { class: "empty" }, "No docs match.")
          : h("div", { class: "empty" }, "No docs yet. Create one for a key library, service or rule: ", commandChip("/workitem --doc <name>"))
    );
    syncUrl();
  };

  const select = (label, key, options, describe) =>
    h(
      "select",
      { "aria-label": label, onchange: (e) => ((state[key] = e.target.value), draw()) },
      h("option", { value: "" }, `All ${label.toLowerCase()}`),
      options.map((o) => h("option", { value: o, selected: state[key] === o, title: describe ? describe(o) : null }, o))
    );

  draw();
  const groupNames = Object.keys(groups);
  return h(
    "div",
    {},
    h("div", { class: "page-head" }, h("h1", {}, "Docs"), count),
    h(
      "div",
      { class: "toolbar" },
      h("input", { type: "search", placeholder: "Filter by name…", value: state.q, "aria-label": "Filter docs", oninput: (e) => ((state.q = e.target.value), draw()) }),
      select("Kinds", "kind", kinds),
      groupNames.length ? select("Groups", "group", groupNames, (g) => groups[g].description) : null,
      h("label", {}, h("input", { type: "checkbox", checked: state.stale, onchange: (e) => ((state.stale = e.target.checked), draw()) }), " Stale only"),
      h("span", { class: "spacer" }),
      h("a", { href: "#/search", class: "muted" }, "Search inside docs →"),
      h("a", { class: "btn primary", href: "#/lab" }, "KB Lab")
    ),
    h("div", { class: "card" }, list),
    groupNames.length
      ? h("section", { class: "card" }, h("h2", {}, "Groups"), h("ul", {}, groupNames.map((g) => h("li", {}, h("strong", {}, g), groups[g].description ? ` — ${groups[g].description}` : ""))))
      : null
  );
}
