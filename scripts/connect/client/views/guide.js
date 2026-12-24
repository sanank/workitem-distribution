import { get } from "../lib/api.js";
import { h } from "../lib/dom.js";
import { renderMarkdown } from "../lib/markdown.js";

// Workitem guide (#/doc): command reference + the full behavioural spec, with a contents list.
// #/doc?section=scratch opens it at that section.

const headingId = (text) => "h-" + text.toLowerCase().replace(/[^\w]+/g, "-").replace(/^-|-$/g, "");

export async function render(_params, query) {
  const g = await get("/api/tool/guide");

  // Headings for the contents list — ignore ones inside fenced code (e.g. the KB file template)
  const unfenced = g.spec.replace(/^(`{3,}|~{3,})[\s\S]*?^\1\s*$/gm, "");
  const sections = [...unfenced.matchAll(/^## (.+)$/gm)].map((m) => m[1].trim());

  // The spec is the single source of truth; its "## Commands" section is the command reference
  const tocLinks = sections.map((s) => [headingId(s), s]).map(([id, label]) => h("a", { href: "#", "data-anchor": id }, label));
  const toc = h("nav", { class: "toc", "aria-label": "Contents" }, h("div", { class: "toc-title" }, "Contents"), tocLinks);

  const article = h(
    "article",
    { class: "card md" },
    h("p", { class: "muted" }, "Everything after /workitem. Run the commands in Claude Code inside a project."),
    h("div", { html: renderMarkdown(g.spec.replace(/^# .*\n/, "")) })
  );

  // Highlight the section being read in the contents list
  const ids = new Set(tocLinks.map((a) => a.dataset.anchor));
  const spy = new IntersectionObserver(
    (entries) => {
      const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (!visible) return;
      for (const a of tocLinks) a.classList.toggle("active", a.dataset.anchor === visible.target.id);
    },
    { rootMargin: "-70px 0px -70% 0px" }
  );
  queueMicrotask(() => article.querySelectorAll("h2[id], h3[id]").forEach((el) => ids.has(el.id) && spy.observe(el)));
  window.addEventListener("hashchange", () => spy.disconnect(), { once: true });

  // After the router has put the page in place and scrolled to its top
  const section = query.get("section");
  if (section) {
    requestAnimationFrame(() => {
      const el = document.getElementById(headingId(section));
      if (!el) return;
      el.scrollIntoView({ block: "start" });
      history.replaceState(null, "", "#/doc"); // a refresh keeps the reader's place
    });
  }

  return h(
    "div",
    { class: "guide-page" },
    h("p", { class: "muted" }, h("a", { href: "#/" }, "Home"), " / Guide"),
    h(
      "section",
      { class: "hero hero-slim" },
      h("img", { class: "guide-icon", src: "/public/brand/icon-192.png", alt: "", width: "56", height: "56" }),
      h(
        "div",
        { class: "hero-main" },
        h("h1", {}, h("span", { class: "wordmark" }, h("span", { class: "wm-work" }, "Work"), h("span", { class: "wm-item" }, "item")), " guide"),
        h("p", { class: "hero-tagline" }, "Every command, the WI format, the guardrails and how the web view works.")
      ),
      h("div", { class: "toolbar" }, h("span", { class: "tag" }, `v${g.version}`), h("a", { class: "btn primary", href: "#/ask" }, "Ask about Workitem"))
    ),
    h("div", { class: "guide" }, toc, article)
  );
}
