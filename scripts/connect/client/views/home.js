import { get, projectUrl, PROJECT_ID } from "../lib/api.js";
import { h, shortPath, timeAgo, commandChip } from "../lib/dom.js";

// Home (no project selected): brand hero, every registered project, then what Workitem is.

const KEY_COMMANDS = [
  ["/workitem --init", "Set up (or repair) .workitems/ in a project and give it a project id"],
  ["/workitem --new <title>", "Plan a new workitem in the terminal: discuss → draft → review → implement"],
  ["/workitem WI#NNN", "Resume a workitem and implement it with guardrails"],
  ["/workitem --status", "List workitems with status and progress"],
  ["/workitem --doc <name>", "Learn a library, service or rule fresh and record it in the knowledge base"],
  ["/workitem --revise", "Catch up with project changes, including work done outside workitems"],
  ["/workitem --connect", "Open this view for the current project"],
];

const FLOW = ["Think", "Plan", "Debate", "Draft", "Review", "Implement", "Validate", "Close"];

// [title, text, optional link: [label, hash]]
const FEATURES = [
  ["Scratch", "Every chat is saved. Think something through, mark the parts worth keeping, and turn them into a plan.", ["How it works", "#/doc?section=scratch"]],
  ["Structured workitems", "Numbered items, dependency table, annexures, completion checks and logs — checked by a linter."],
  ["Guardrails", "No code without a WI, out-of-scope work deferred to a new WI, and the project's git is only ever read."],
  ["Project knowledge", "A project graph, conventions, and a knowledge base the agent writes from current sources."],
  ["This view", "Plan WIs with the agent, learn docs in the Lab, and see every project, its progress and token use in one place."],
];

export async function render() {
  const [projects, tool] = await Promise.all([get("/api/projects"), get("/api/tool").catch(() => null)]);
  const live = projects.filter((p) => p.available).sort((a, b) => String(b.lastSeen).localeCompare(String(a.lastSeen)));
  const missing = projects.filter((p) => !p.available);
  const recent = live[0];

  const hero = h(
    "section",
    { class: "hero" },
    h(
      "div",
      { class: "hero-main" },
      h(
        "div",
        { class: "hero-logo" },
        h("img", { class: "logo-on-light", src: "/public/brand/logo-full.png", alt: "Workitem", height: "56" }),
        h("img", { class: "logo-on-dark", src: "/public/brand/logo-full-light-text.png", alt: "Workitem", height: "56" })
      ),
      h("p", { class: "hero-tagline" }, "Plan, track and build software with an AI agent — inside guardrails."),
      h(
        "div",
        { class: "toolbar hero-actions" },
        recent ? h("a", { class: "btn primary", href: projectUrl(recent.id) }, `Open ${recent.name}`) : null,
        h("a", { class: recent ? "btn" : "btn primary", href: "#/doc" }, "Read the guide"),
        h("a", { class: "btn", href: "#/ask" }, "Ask about Workitem"),
        tool ? h("span", { class: "tag hero-version" }, `v${tool.version}`) : null
      )
    ),
    h("img", { class: "hero-icon", src: "/public/brand/icon-256.png", alt: "", "aria-hidden": "true" })
  );

  const card = (p) =>
    h(
      "a",
      { class: "project-card" + (p.id === PROJECT_ID ? " current" : ""), href: projectUrl(p.id) },
      h("div", { class: "project-card-head" }, h("strong", {}, p.name), p.id === PROJECT_ID ? h("span", { class: "tag" }, "current") : null),
      h("code", { class: "muted" }, p.id),
      h("div", { class: "project-card-foot" }, shortPath(p.projectRoot, 2), h("span", { class: "muted", title: p.lastSeen || "" }, p.lastSeen ? timeAgo(p.lastSeen) : "—"))
    );

  return h(
    "div",
    { class: "home" },
    hero,

    // --- Projects ---
    h("div", { class: "page-head" }, h("h2", { class: "section-title" }, "Projects"), h("span", { class: "sub" }, `${live.length} registered`)),
    live.length
      ? h("div", { class: "project-grid" }, live.map(card))
      : h("div", { class: "card" }, h("p", { class: "empty" }, "No projects yet. In a project folder run:"), commandChip("/workitem --init"), " then ", commandChip("/workitem --connect")),
    missing.length
      ? h(
          "details",
          { class: "card" },
          h("summary", {}, `Not found (${missing.length}) — moved or deleted folders`),
          h("p", { class: "muted" }, "Run /workitem --init in a project's new location to re-link it."),
          h(
            "table",
            {},
            h(
              "tbody",
              {},
              missing.map((p) => h("tr", {}, h("td", { class: "muted" }, p.name), h("td", {}, h("code", {}, p.id)), h("td", {}, shortPath(p.projectRoot))))
            )
          )
        )
      : null,

    // --- About Workitem ---
    h(
      "section",
      { class: "card about" },
      h(
        "div",
        { class: "page-head" },
        h("img", { class: "about-icon", src: "/public/brand/icon-64.png", alt: "", width: "32", height: "32" }),
        h("h2", {}, "What is ", h("span", { class: "wordmark" }, h("span", { class: "wm-work" }, "Work"), h("span", { class: "wm-item" }, "item")), "?"),
        tool ? h("span", { class: "muted" }, `WI schema v${tool.schema}`) : null
      ),
      h(
        "p",
        { class: "lead" },
        "Workitem is a Claude Code skill for planning, tracking and implementing features, tasks and bugs. ",
        "Work can start as a chat, and is planned into structured workitem (WI) files before any code is written; during implementation anything out of scope is deferred to a new WI instead of creeping in."
      ),
      h("ol", { class: "flow-steps", "aria-label": "Workitem flow" }, FLOW.map((step) => h("li", {}, step))),
      h("div", { class: "feature-grid" }, FEATURES.map(([t, d, link]) => h("div", { class: "feature" }, h("strong", {}, t), h("p", {}, d, link ? [" ", h("a", { href: link[1] }, link[0])] : null)))),
      h("h3", {}, "Main commands"),
      h("table", { class: "commands" }, h("tbody", {}, KEY_COMMANDS.map(([cmd, what]) => h("tr", {}, h("td", {}, commandChip(cmd)), h("td", { class: "muted" }, what))))),
      h("div", { class: "toolbar", style: { marginTop: "14px" } }, h("a", { class: "btn primary", href: "#/doc" }, "Read more"), h("a", { class: "btn", href: "#/ask" }, "Ask about Workitem"))
    )
  );
}
