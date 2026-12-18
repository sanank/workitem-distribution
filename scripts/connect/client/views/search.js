import { get } from "../lib/api.js";
import { h } from "../lib/dom.js";

export async function render(_params, query) {
  const q = query.get("q") || "";
  const results = h("div");
  const input = h("input", { type: "search", value: q, placeholder: "Search workitems and docs…", "aria-label": "Search", style: { width: "420px" } });

  const run = async (text) => {
    if (text.trim().length < 2) {
      results.replaceChildren(h("p", { class: "muted" }, "Type at least 2 characters."));
      return;
    }
    results.replaceChildren(h("p", { class: "muted" }, "Searching…"));
    const hits = await get(`/api/search?q=${encodeURIComponent(text)}`);
    results.replaceChildren(
      h("p", { class: "muted" }, `${hits.length} result(s)${hits.length === 50 ? " (first 50)" : ""}`),
      ...hits.map((r) =>
        h(
          "div",
          { class: "card" },
          h("span", { class: "tag" }, r.kind === "doc" ? "doc" : "workitem"),
          " ",
          h("a", { href: r.kind === "doc" ? `#/docs/${r.ref}` : `#/wi/${r.ref}` }, r.title),
          h("p", { class: "muted", style: { margin: "6px 0 0" } }, highlight(r.snippet, text))
        )
      )
    );
  };

  const form = h(
    "form",
    {
      class: "toolbar",
      onsubmit: (e) => {
        e.preventDefault();
        history.replaceState(null, "", `#/search?q=${encodeURIComponent(input.value)}`);
        run(input.value);
      },
    },
    input,
    h("button", { class: "btn primary", type: "submit" }, "Search")
  );

  if (q) run(q);
  else results.replaceChildren(h("p", { class: "muted" }, "Searches every workitem file and the latest draft of every doc. All words must match."));
  return h("div", {}, h("div", { class: "page-head" }, h("h1", {}, "Search")), form, results);
}

/** Wrap matched terms in <mark> without using innerHTML. */
function highlight(text, q) {
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return text;
  const re = new RegExp(`(${terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
  return text.split(re).map((part, i) => (i % 2 ? h("mark", {}, part) : part));
}
