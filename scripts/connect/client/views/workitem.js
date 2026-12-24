import { get } from "../lib/api.js";
import { h, statusBadge, progressBar, copyButton, editorLink, fileLink, timeAgo, fmtCompact } from "../lib/dom.js";
import { renderMarkdown, renderInline } from "../lib/markdown.js";
import { bindAssets } from "../lib/attachments.js";

// WI page: Rich view (structured, from the WI format) or Document view (the file as markdown).
const VIEW_KEY = "connect-wi-view";
const pad = (n) => String(n).padStart(3, "0");

export async function render([id], query) {
  const w = await get(`/api/workitems/${encodeURIComponent(id)}`);
  const st = w.structure;
  const linkBase = w.projectRoot;
  // Files attached while planning, copied next to the WI on confirm
  w.assetRoute = (href) => {
    const m = href.match(/^(?:\.\/)?\d+_assets\/([^/]+)$/);
    return m && `/api/workitems/${encodeURIComponent(w.id)}/assets/${encodeURIComponent(m[1])}`;
  };
  // ?view=rich|doc in the URL wins over the remembered choice
  const asked = query && query.get("view");
  let mode = asked === "doc" || asked === "rich" ? asked : localStorage.getItem(VIEW_KEY) === "doc" ? "doc" : "rich";

  const body = h("div");
  const draw = () => body.replaceChildren(mode === "rich" ? richView(w, linkBase) : docView(w, linkBase));

  const toggle = h(
    "div",
    { class: "segmented", role: "group", "aria-label": "View" },
    [
      ["rich", "Rich view"],
      ["doc", "Document view"],
    ].map(([key, label]) =>
      h(
        "button",
        {
          type: "button",
          "aria-pressed": String(mode === key),
          onclick: (e) => {
            mode = key;
            localStorage.setItem(VIEW_KEY, key);
            e.currentTarget.parentNode.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b === e.currentTarget)));
            draw();
          },
        },
        label
      )
    )
  );

  const askText = `Summarise WI#${pad(w.id)} (${w.title}): what is done, what is next, and what is blocking it.`;
  const tokensTile = h("span", { class: "muted" }, "…");
  get("/api/tokens")
    .then((t) => {
      const b = t.available && t.byWi[String(Number(w.id))];
      tokensTile.textContent = b ? fmtCompact(b.input + b.cacheWrite + b.cacheRead + b.output) : "none recorded";
      if (b) tokensTile.title = `${b.messages} responses · output ${b.output.toLocaleString()}`;
    })
    .catch(() => (tokensTile.textContent = "—"));

  const nextItem = st.items.find((i) => i.number === st.next);
  draw();

  return h(
    "div",
    { class: "wi-page" },
    h("p", { class: "muted" }, h("a", { href: "#/workitems" }, "Workitems"), " / ", `WI#${pad(w.id)}`),
    h("div", { class: "page-head" }, h("h1", {}, w.title || `WI#${pad(w.id)}`), statusBadge(w.status), h("code", { class: "muted" }, `WI#${pad(w.id)}`), w.type ? h("span", { class: "tag" }, w.type) : null),
    st.summary ? h("p", { class: "lead" }, st.summary) : null,
    h(
      "div",
      { class: "toolbar" },
      toggle,
      h("span", { class: "spacer" }),
      copyButton(w.resumeCommand || `/workitem WI#${pad(w.id)}`, "Copy resume command"),
      editorLink(w.absPath),
      h("a", { class: "btn small", href: `#/chat?ask=${encodeURIComponent(askText)}` }, "Ask about this")
    ),
    h(
      "div",
      { class: "tiles" },
      tile("Items", progressBar(w.progress.items.completed, w.progress.items.total)),
      tile("Completion checks", progressBar(w.progress.completionChecks.done, w.progress.completionChecks.total)),
      tile(
        "Next task",
        nextItem
          ? h("a", { href: "#", "data-anchor": nextItem.anchor, title: nextItem.description, class: "clamp" }, `${nextItem.number} ${nextItem.description}`)
          : h("span", { class: "muted" }, w.progress.items.total && w.progress.items.completed === w.progress.items.total ? "All items done" : "—")
      ),
      tile("Blocked", st.blocked ? h("span", {}, `${st.blocked} item${st.blocked === 1 ? "" : "s"}`) : h("span", { class: "muted" }, "none")),
      tile("Tokens spent", tokensTile),
      tile("Last changed", h("span", { title: w.updated }, timeAgo(w.updated)))
    ),
    metaLine(w, linkBase),
    peopleHistory(w.history),
    body
  );
}

function tile(label, value) {
  return h("div", { class: "tile" }, h("div", { class: "label" }, label), h("div", { style: { marginTop: "6px" } }, value));
}

function chainLink(label, n, exists) {
  if (!n) return null;
  const text = label.startsWith("←") ? `${label} WI#${pad(n)}` : `WI#${pad(n)} ${label.replace("next ", "")}`;
  return exists
    ? h("a", { class: "tag", href: `#/wi/${Number(n)}`, title: label.startsWith("←") ? "Previous in execution order" : "Next in execution order" }, text)
    : h("span", { class: "tag missing", title: "Referenced in the header, but no such WI file exists" }, `${text} (not found)`);
}

const ROLE_LABEL = { owner: "owner", assignee: "assignee", "co-worker": "co-worker", reviewer: "reviewer" };

/** v1.1.0: who is on the WI — "[sanan] WI#007 owner", each with their personal number. */
function peoplePart(people) {
  if (!people || !people.length) return null;
  return h(
    "span",
    { class: "people-inline" },
    h("span", { class: "muted" }, "People "),
    people.map((p) =>
      h(
        "span",
        { class: "tag", title: [`${p.user}'s own number: WI#${p.number}`, p.since ? `since ${p.since}` : null].filter(Boolean).join(" · ") },
        `[${p.user}] WI#${p.number} `,
        h("span", { class: "muted" }, ROLE_LABEL[p.role] || p.role || "?")
      )
    )
  );
}

const EVENT_TEXT = {
  created: (e) => `created by ${e.user} (their ${e.personal})`,
  assigned: (e) => `${e.user} assigned (their ${e.personal}) by ${e.by}`,
  "co-worker-added": (e) => `${e.user} added as co-worker (their ${e.personal}) by ${e.by}`,
  "reviewer-added": (e) => `${e.user} added as reviewer (their ${e.personal}) by ${e.by}`,
  unassigned: (e) => `${e.user} removed by ${e.by}`,
};

/** Who was on the WI over time, from the ledger. Shown only once someone besides the owner was involved. */
function peopleHistory(history) {
  if (!history || history.length < 2) return null;
  return h(
    "details",
    { class: "people-history" },
    h("summary", { class: "muted" }, `People history (${history.length})`),
    h(
      "ul",
      {},
      history.map((e) =>
        h("li", {}, h("span", { class: "muted", title: e.at }, `${String(e.at || "").slice(0, 16).replace("T", " ")} `), (EVENT_TEXT[e.event] || ((x) => x.event))(e))
      )
    )
  );
}

function metaLine(w, linkBase) {
  const st = w.structure;
  const parts = [];
  const people = peoplePart(st.people);
  if (people) parts.push(people);
  if (w.prev || w.next)
    parts.push(h("span", { class: "chain-inline" }, h("span", { class: "muted" }, "Order "), chainLink("← previous", w.prev, w.prevExists), chainLink("next →", w.next, w.nextExists)));
  if (w.groups.length) parts.push(h("span", {}, h("span", { class: "muted" }, "Groups "), w.groups.map((g) => h("a", { class: "tag", href: `#/workitems?group=${encodeURIComponent(g)}` }, g))));
  if (st.deferredFrom.length) parts.push(h("span", {}, h("span", { class: "muted" }, "Deferred from "), st.deferredFrom.map((n) => h("a", { class: "tag", href: `#/wi/${n}` }, `WI#${pad(n)}`))));
  if (st.deferredTo.length) parts.push(h("span", {}, h("span", { class: "muted" }, "Deferred to "), st.deferredTo.map((n) => h("a", { class: "tag", href: `#/wi/${n}` }, `WI#${pad(n)}`))));
  if (st.references.length)
    parts.push(h("span", {}, h("span", { class: "muted" }, "References "), st.references.map((r) => h("span", { class: "tag", html: r.href ? renderInline(`[${r.label}](${r.href})`, { linkBase }) : "" }, r.href ? null : r.label))));
  return parts.length ? h("div", { class: "meta-line" }, parts) : null;
}

// --- Document view ---

export function docView(w, linkBase) {
  const start = w.content.search(/^##\s/m);
  const md = start >= 0 ? w.content.slice(start) : w.content;
  return bindAssets(h("article", { class: "card md", html: renderMarkdown(md, { linkBase, assetRoute: w.assetRoute }) }));
}

// --- Rich view ---

export function richView(w, linkBase) {
  const st = w.structure;
  return h(
    "div",
    { class: "rich" },
    itemsSection(st, linkBase),
    dependencySection(st),
    st.annexures.length
      ? h(
          "section",
          { class: "card", id: "annexures" },
          h("h2", {}, "Annexures"),
          st.annexures.map((a, i) =>
            h("details", { class: "annexure", id: a.anchor, open: i === 0 }, h("summary", {}, a.name), bindAssets(h("div", { class: "md", html: renderMarkdown(a.markdown, { linkBase, assetRoute: w.assetRoute }) })))
          )
        )
      : null,
    st.other.map((o) => h("section", { class: "card" }, h("h2", {}, o.name), h("div", { class: "md", html: renderMarkdown(o.markdown, { linkBase }) }))),
    h(
      "div",
      { class: "grid-2" },
      h(
        "section",
        { class: "card" },
        h("h2", {}, "Completion checks"),
        st.checks.length
          ? h("ul", { class: "checklist" }, st.checks.map((c) => h("li", { class: c.completed ? "done" : "" }, h("span", { class: "tick", "aria-label": c.completed ? "done" : "open" }, c.completed ? "✓" : "○"), c.label)))
          : h("p", { class: "muted" }, "No completion checks.")
      ),
      h(
        "section",
        { class: "card" },
        h("h2", {}, "Logs"),
        st.logs.length
          ? h("ol", { class: "timeline" }, [...st.logs].reverse().map((l) => h("li", {}, h("div", { class: "when" }, l.when), h("div", { html: renderInline(l.summary, { linkBase }) }))))
          : h("p", { class: "muted" }, "No log entries.")
      )
    ),
    w.todos.length
      ? h(
          "section",
          { class: "card" },
          h("h2", {}, "Deferred TODOs"),
          h("p", { class: "muted" }, "Code TODOs recorded for this WI in todos.json."),
          h(
            "table",
            {},
            h("thead", {}, h("tr", {}, ["File", "Function", "Description"].map((t) => h("th", {}, t)))),
            h("tbody", {}, w.todos.map((t) => h("tr", {}, h("td", {}, t.absPath ? fileLink(t.absPath, t.file) : t.file), h("td", {}, h("code", {}, t.fn || "—")), h("td", {}, t.description || ""))))
          )
        )
      : null,
    st.note ? h("section", { class: "card callout" }, h("h2", {}, "Completion note"), h("div", { class: "md", html: renderMarkdown(st.note, { linkBase }) })) : null
  );
}

const STATE_LABEL = { done: "Done", ready: "Open", blocked: "Blocked" };
const STATE_ICON = { done: "✓", ready: "○", blocked: "⏸" };

function itemRow(it, st, linkBase) {
  const isNext = it.number === st.next;
  return h(
    "div",
    { class: `item depth-${Math.min(it.depth, 4)} ${it.state}${isNext ? " next" : ""}`, id: it.anchor },
    h("span", { class: "state", title: STATE_LABEL[it.state], "aria-label": STATE_LABEL[it.state] }, STATE_ICON[it.state]),
    h("span", { class: "num" }, it.number),
    h(
      "div",
      { class: "body" },
      h("span", { class: "desc", html: renderInline(it.description, { linkBase }) }),
      h(
        "div",
        { class: "badges" },
        isNext ? h("span", { class: "tag next-tag" }, "next") : null,
        it.priority ? h("span", { class: `tag prio-${it.priority}` }, it.priority) : null,
        it.kind ? h("span", { class: "kind" }, it.kind) : null,
        it.state === "blocked"
          ? h(
              "span",
              { class: "waits" },
              it.blockedVia ? `blocked via ${it.blockedVia} · waits on ` : "waits on ",
              it.blockedBy.map((n, i) => [i ? ", " : "", h("a", { href: "#", "data-anchor": `wi-${n.replace(/\./g, "-")}` }, n)])
            )
          : it.dependsOn.length && !it.completed
            ? h("span", { class: "muted after" }, "after ", it.dependsOn.map((n, i) => [i ? ", " : "", h("a", { href: "#", "data-anchor": `wi-${n.replace(/\./g, "-")}` }, n)]))
            : null,
        it.hasAnnexure ? h("a", { class: "tag", href: "#", "data-anchor": "annexures" }, "annexure") : null
      )
    )
  );
}

function itemsSection(st, linkBase) {
  if (!st.items.length) return h("section", { class: "card" }, h("h2", {}, "Workitems"), h("p", { class: "muted" }, "No items yet — this WI is still being drafted."));
  const groups = st.groups.map((g) => {
    const top = st.items.find((i) => i.number === g.number);
    const children = st.items.filter((i) => i.number.startsWith(g.number + "."));
    const hasNext = st.next && (st.next === g.number || st.next.startsWith(g.number + "."));
    return h(
      "details",
      { class: "wi-group", open: g.done < g.total || hasNext },
      h(
        "summary",
        {},
        itemRow(top, st, linkBase),
        h("span", { class: "group-progress" }, progressBar(g.done, g.total))
      ),
      h("div", { class: "children" }, children.map((c) => itemRow(c, st, linkBase)))
    );
  });
  return h(
    "section",
    { class: "card" },
    h("div", { class: "page-head" }, h("h2", {}, "Workitems"), h("span", { class: "muted" }, "✓ done · ○ open · ⏸ blocked (waiting on another item)")),
    groups
  );
}

function dependencySection(st) {
  const withDeps = st.items.filter((i) => i.dependsOn.length);
  if (!withDeps.length) return null;
  return h(
    "details",
    { class: "card" },
    h("summary", {}, h("strong", {}, `Dependency table (${withDeps.length})`)),
    h(
      "table",
      {},
      h("thead", {}, h("tr", {}, ["Item", "Depends on", "State"].map((t) => h("th", {}, t)))),
      h(
        "tbody",
        {},
        withDeps.map((i) =>
          h(
            "tr",
            {},
            h("td", {}, h("a", { href: "#", "data-anchor": i.anchor }, i.number), " ", h("span", { class: "muted" }, i.description)),
            h("td", {}, i.dependsOn.map((n, k) => [k ? ", " : "", h("a", { href: "#", "data-anchor": `wi-${n.replace(/\./g, "-")}` }, n)])),
            h("td", {}, h("span", { class: `state-label ${i.state}` }, `${STATE_ICON[i.state]} ${STATE_LABEL[i.state]}`))
          )
        )
      )
    )
  );
}
