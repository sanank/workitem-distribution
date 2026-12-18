import { get } from "../lib/api.js";
import { h, copyButton, editorLink } from "../lib/dom.js";
import { renderMarkdown, diffLines } from "../lib/markdown.js";

export async function render([slug], query) {
  const d = await get(`/api/docs/${encodeURIComponent(slug)}${query.get("v") ? `?v=${encodeURIComponent(query.get("v"))}` : ""}`);
  const m = d.meta || {};
  const body = h("div");

  // Strip title + kb-meta block from the rendered body (shown as page chrome)
  const content = d.content.replace(/^#\s+.*\n/, "").replace(/```json kb-meta[\s\S]*?```\s*/, "");
  const showDoc = () => body.replaceChildren(h("article", { class: "card md", html: renderMarkdown(content, { linkBase: d.projectRoot }) }));

  const older = d.versions.filter((v) => v !== d.version);
  const compareSel = older.length
    ? h(
        "select",
        {
          "aria-label": "Compare with draft",
          onchange: async (e) => {
            if (!e.target.value) return showDoc();
            const other = await get(`/api/docs/${encodeURIComponent(slug)}?v=${encodeURIComponent(e.target.value)}`);
            const diff = diffLines(other.content, d.content);
            const changed = diff.filter((x) => x.op !== "same").length;
            body.replaceChildren(
              h("p", { class: "muted" }, `${other.version} → ${d.version}: ${changed} changed line(s)`),
              h("div", { class: "diff" }, diff.map((x) => h("div", { class: x.op }, x.text || " ")))
            );
          },
        },
        h("option", { value: "" }, "Compare with…"),
        older.map((v) => h("option", { value: v }, `draft ${v}`))
      )
    : null;

  showDoc();
  return h(
    "div",
    {},
    h("p", { class: "muted" }, h("a", { href: "#/docs" }, "Docs"), " / ", d.slug),
    h("div", { class: "page-head" }, h("h1", {}, m.title || d.slug), h("span", { class: "tag" }, m.kind || "other"), (m.groups || []).map((g) => h("span", { class: "tag" }, g))),
    h(
      "div",
      { class: "toolbar" },
      h(
        "select",
        { "aria-label": "Draft version", onchange: (e) => (location.hash = `#/docs/${slug}?v=${e.target.value}`) },
        [...d.versions].reverse().map((v) => h("option", { value: v, selected: v === d.version }, `draft ${v}${v === d.latest ? " (latest)" : ""}`))
      ),
      compareSel,
      h("span", { class: "muted" }, `Updated ${m.updated || "—"}`),
      m.subject && m.subject.name ? h("span", { class: "muted" }, `· covers ${m.subject.name}${m.subject.version ? "@" + m.subject.version : " (version not set)"}`) : null,
      h("span", { class: "spacer" }),
      h(
        "button",
        {
          class: "btn small primary",
          type: "button",
          title: "Open a Lab session that re-checks this doc against current sources and saves the next draft",
          onclick: async (e) => {
            e.currentTarget.disabled = true;
            try {
              const { startRevision } = await import("./lab.js");
              await startRevision(d.slug);
            } catch (ex) {
              window.alert(ex.message);
              e.currentTarget.disabled = false;
            }
          },
        },
        "Revise in Lab"
      ),
      copyButton(`/workitem --doc --revise ${d.slug}`, "Copy revise command"),
      editorLink(d.absPath),
      h("a", { class: "btn small", href: `#/chat?ask=${encodeURIComponent(`Using the ${d.slug} doc, summarise what this project needs to know about ${m.title || d.slug}.`)}` }, "Ask about this")
    ),
    h(
      "p",
      { class: "meta-line" },
      h("span", { class: "muted" }, "Mentioned in "),
      d.mentionedIn.length
        ? d.mentionedIn.map((w) => h("a", { class: "tag", href: `#/wi/${w.id}`, title: w.title }, `WI#${String(w.id).padStart(3, "0")} ${w.title || ""}`))
        : h("span", { class: "muted" }, "no workitems yet")
    ),
    d.sources === 0 ? h("p", { class: "flag" }, "This draft lists no sources. Every claim in a doc should trace to a Sources row — revise it from current sources.") : null,
    body
  );
}
