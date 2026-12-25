// connect client — hash router and shell.
// Each view module exports `render(params, query)` returning a Node (or a Promise of one).
// To add a feature: add a view under views/, a route below, and a link in index.html.

import { get, PROJECT_ID, projectUrl, keepPresence } from "./lib/api.js";
import { h, toast } from "./lib/dom.js";
import { textToCopy, copyWithFeedback } from "./lib/copy.js";
import { getSettings, setSetting, nextTextSize, DEFAULT_TEXT_SIZE, TEXT_SIZES, EDITORS } from "./lib/settings.js";
import { setupNav, toggleNav, closeNavOverlay } from "./lib/nav.js";
import { lifetimeSection, serverHint } from "./lib/lifetime.js";
import { CHANNEL, askForTab, answerLaunches } from "./lib/handoff.js";

// --- One tab per project: `--connect` opens ?launch=<nonce>; an open tab takes over ---
const tabs = "BroadcastChannel" in window ? new BroadcastChannel(CHANNEL) : null;
const launch = new URLSearchParams(location.search).get("launch");
if (launch) {
  if (tabs && (await askForTab(tabs, PROJECT_ID, launch))) {
    window.close(); // allowed for a tab the CLI just opened (one history entry)
    await new Promise((r) => setTimeout(r, 300));
    showAlreadyOpen();
    await new Promise(() => {}); // stop here: the other tab is the one in use
  }
  const url = new URL(location.href);
  url.searchParams.delete("launch");
  history.replaceState(history.state, "", url);
}

/** The browser kept this tab open although another tab has the project. */
function showAlreadyOpen() {
  document.title = "Already open — Workitem Connect";
  const use = () => {
    const url = new URL(location.href);
    url.searchParams.delete("launch");
    location.replace(url);
  };
  document.body.replaceChildren(
    h(
      "main",
      { class: "already-open" },
      h("h1", {}, "Already open in another tab"),
      h("p", { class: "muted" }, "This project is open in another tab, which has been brought forward. You can close this one."),
      h("button", { class: "btn primary", type: "button", onclick: use }, "Use this tab instead")
    )
  );
}

/** Draw attention to this tab after a launch handed over to it. */
function flashTitle() {
  const original = document.title;
  let n = 0;
  const t = setInterval(() => {
    document.title = n % 2 ? original : "● Opened again — Workitem";
    if (++n >= 8) {
      clearInterval(t);
      document.title = original;
    }
  }, 700);
}

setupNav();

// Project pages (URL has ?projId=...)
const PROJECT_ROUTES = [
  { re: /^\/?$/, nav: "overview", load: () => import("./views/overview.js") },
  { re: /^\/workitems$/, nav: "workitems", load: () => import("./views/workitems.js") },
  { re: /^\/wi\/([^/]+)$/, nav: "workitems", load: () => import("./views/workitem.js") },
  { re: /^\/docs$/, nav: "docs", load: () => import("./views/docs.js") },
  { re: /^\/docs\/([^/]+)$/, nav: "docs", load: () => import("./views/doc.js") },
  { re: /^\/search$/, nav: null, live: false, load: () => import("./views/search.js") },
  { re: /^\/graph$/, nav: "graph", load: () => import("./views/graph.js") },
  { re: /^\/tokens$/, nav: "tokens", load: () => import("./views/tokens.js") },
  { re: /^\/chat$/, nav: "chat", live: false, load: () => import("./views/chat.js") },
  { re: /^\/chat\/([^/]+)$/, nav: "chat", live: false, load: () => import("./views/chat.js") },
  { re: /^\/plan$/, nav: "plan", load: () => import("./views/plan.js") },
  { re: /^\/lab$/, nav: "docs", load: () => import("./views/lab.js") },
  { re: /^\/lab\/([^/]+)$/, nav: "docs", live: false, self: true, load: () => import("./views/lab.js") },
  { re: /^\/plan\/([^/]+)$/, nav: "plan", live: false, self: true, load: () => import("./views/plan.js") },
];

// Home pages (no project): all projects + the Workitem tool itself
const HOME_ROUTES = [
  { re: /^\/?$/, nav: "home", load: () => import("./views/home.js") },
  { re: /^\/projects$/, nav: "home", load: () => import("./views/home.js") },
  { re: /^\/remotes$/, nav: "remotes", live: false, load: () => import("./views/remotes.js") },
  { re: /^\/doc$/, nav: "guide", load: () => import("./views/guide.js") },
  { re: /^\/ask$/, nav: "ask", live: false, load: () => import("./views/ask.js") },
  { re: /^\/ask\/([^/]+)$/, nav: "ask", live: false, load: () => import("./views/ask.js") },
];

const view = document.getElementById("view");
let renderSeq = 0;

function parseHash() {
  const raw = location.hash.replace(/^#/, "") || "/";
  const [path, qs] = raw.split("?");
  return { path, query: new URLSearchParams(qs || "") };
}

function currentMatch() {
  const { path, query } = parseHash();
  const routes = PROJECT_ID ? PROJECT_ROUTES : HOME_ROUTES;
  const match = routes.map((r) => ({ r, m: path.match(r.re) })).find((x) => x.m);
  return { match, query };
}

/**
 * Render the current route. opts.soft = refresh in place (live refresh / ↻):
 * no "Loading…", keep the scroll position and which sections are expanded.
 */
async function route(opts = {}) {
  const seq = ++renderSeq;
  const { match, query } = currentMatch();

  document.querySelectorAll("[data-nav]").forEach((a) => {
    const active = !!match && a.dataset.nav === match.r.nav;
    a.classList.toggle("active", active);
    if (active) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });

  if (!match) {
    view.replaceChildren(h("p", { class: "empty" }, "Page not found. ", h("a", { href: "#/" }, PROJECT_ID ? "Go to overview" : "Go home")));
    return;
  }

  const scrollY = window.scrollY;
  const openState = opts.soft ? [...view.querySelectorAll("details")].map((d) => d.open) : null;
  if (!opts.soft) view.replaceChildren(h("p", { class: "muted" }, "Loading…"));
  try {
    const mod = await match.r.load();
    const node = await mod.render(match.m.slice(1).map(decodeURIComponent), query);
    if (seq !== renderSeq) return; // a newer navigation won
    view.replaceChildren(node);
    if (opts.soft) {
      const details = [...view.querySelectorAll("details")];
      if (openState && details.length === openState.length) details.forEach((d, i) => (d.open = openState[i]));
      window.scrollTo(0, scrollY);
    } else {
      window.scrollTo(0, 0);
    }
    setUpdated(false);
  } catch (e) {
    if (seq !== renderSeq) return;
    // "No route" = this page is newer than the running server (released while it was running)
    const outdated = /^No route for /.test(e.message);
    view.replaceChildren(
      outdated
        ? h("p", { class: "error" }, "The connect server is older than this page (the tool was updated while it was running). Restart it: run /workitem --connect --stop, then /workitem --connect.")
        : h("p", { class: "error" }, `Could not load this page: ${e.message} `, h("a", { href: "/#/" }, "Home"))
    );
  }
}

// --- In-page anchors ---
// Markdown/WI anchors (#wi-1-1, #h-logs, #annexure-...) must not touch location.hash,
// which drives the router. They carry data-anchor instead and scroll here.
document.addEventListener("click", (e) => {
  const a = e.target.closest("[data-anchor]");
  if (!a) return;
  e.preventDefault();
  // Markdown headings render with an "h-" prefix; spec links (#init-flow) name the bare slug
  const name = a.dataset.anchor;
  const el = document.getElementById(name) || document.getElementById("h-" + name) || document.querySelector(`[data-slug="${CSS.escape(name)}"]`);
  if (!el) return;
  // Open any collapsed section that holds the target
  for (let p = el.parentElement; p; p = p.parentElement) if (p.tagName === "DETAILS") p.open = true;
  el.scrollIntoView({ behavior: "smooth", block: "start" });
  el.classList.add("flash");
  setTimeout(() => el.classList.remove("flash"), 1200);
});

// --- Tables: horizontal scroll ---
// Wrap every table (including ones views add later) so wide tables scroll
// inside their card instead of breaking the layout.
function wrapTables(root) {
  for (const t of root.querySelectorAll("table")) {
    if (t.parentElement && t.parentElement.classList.contains("table-wrap")) continue;
    const w = document.createElement("div");
    w.className = "table-wrap";
    t.replaceWith(w);
    w.append(t);
  }
}
new MutationObserver(() => wrapTables(view)).observe(view, { childList: true, subtree: true });

// --- Theme: system (light/dark by OS), light, dark, brand ---
const themeKey = "connect-theme";
const THEMES = ["light", "dark", "brand"];
const THEME_LABEL = { system: "Match system (light or dark)", light: "Light", dark: "Dark", brand: "Brand (Workitem purple)" };

function currentTheme() {
  return document.documentElement.dataset.theme || "system";
}

function applyTheme(t) {
  if (t === "system") {
    delete document.documentElement.dataset.theme;
    localStorage.removeItem(themeKey);
  } else {
    document.documentElement.dataset.theme = t;
    localStorage.setItem(themeKey, t);
  }
  const btn = document.getElementById("theme-toggle");
  btn.title = `Theme: ${THEME_LABEL[t]} — click for the next one`;
  btn.textContent = t === "brand" ? "✦" : "◐";
}

document.getElementById("theme-toggle").addEventListener("click", () => {
  // From "system", start at whatever the OS shows, then cycle light → dark → brand
  const now = currentTheme() === "system" ? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light") : currentTheme();
  applyTheme(THEMES[(THEMES.indexOf(now) + 1) % THEMES.length]);
});
applyTheme(localStorage.getItem(themeKey) || "system");

// --- Global search ---
document.getElementById("global-search").addEventListener("submit", (e) => {
  e.preventDefault();
  const q = new FormData(e.target).get("q").trim();
  if (q) location.hash = `#/search?q=${encodeURIComponent(q)}`;
});

// --- Project switcher ---
// Switching keeps list pages (#/docs, #/workitems, ...) and an open chat, and drops
// detail pages, whose ids belong to the previous project.
function sectionHash() {
  const { path } = parseHash();
  const chat = path.match(/^\/(?:chat|ask)\/([^/]+)$/);
  if (chat) return `#/chat/${chat[1]}`; // stay in the same chat
  if (path === "/chat") return "#/chat";
  const top = path.match(/^\/(workitems|docs|graph|tokens|search)$/);
  return top ? `#/${top[1]}` : "#/";
}

async function setupSwitcher() {
  const slot = document.getElementById("project-name");
  // Project pages and home pages have their own sidebar links
  const showNav = (project) => {
    document.querySelector(".nav-project").hidden = !project;
    document.querySelector(".nav-home").hidden = project;
    document.getElementById("global-search").hidden = !project;
  };
  showNav(!!PROJECT_ID);
  let projects = [];
  try {
    projects = (await get("/api/projects")).filter((p) => p.available || p.id === PROJECT_ID);
  } catch {
    return true;
  }
  const current = projects.find((p) => p.id === PROJECT_ID);
  if (PROJECT_ID && !current) showNav(false);
  const select = h(
    "select",
    {
      "aria-label": "Switch project",
      class: "project-switch",
      onchange: (e) => {
        const v = e.target.value;
        if (v === "__all") return (location.href = "/#/");
        // An open chat refuses while the agent is answering (lib/scratch.js)
        if (!window.dispatchEvent(new CustomEvent("connect-switch-project", { cancelable: true }))) return (e.target.value = PROJECT_ID || "");
        location.href = projectUrl(v, sectionHash());
      },
    },
    current ? null : h("option", { value: "", selected: true }, "Choose a project…"),
    projects.map((p) => {
      const dup = projects.some((o) => o !== p && o.name === p.name);
      return h("option", { value: p.id, selected: p.id === PROJECT_ID }, dup ? `${p.name} (${p.id})` : p.name);
    }),
    h("option", { value: "__all" }, "All Projects")
  );
  slot.replaceChildren(select);
  document.title = current ? `${current.name} · Workitem Connect` : "Workitem Connect";
  if (PROJECT_ID && !current) {
    view.replaceChildren(h("p", { class: "error" }, `Project '${PROJECT_ID}' is not registered. `, h("a", { href: "/#/" }, "Choose a project")));
    return false;
  }
  return true;
}

// --- Refresh: ↻ button, and live refresh when the project's files change ---
const updatedPill = document.getElementById("updated-pill");

/** Show/hide the "Updated — refresh" pill (used when an automatic refresh would disturb the page). */
function setUpdated(on) {
  updatedPill.hidden = !on;
}

function isTyping() {
  const a = document.activeElement;
  return !!a && view.contains(a) && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.tagName === "SELECT" || a.isContentEditable);
}

function onFilesChanged(info) {
  // Pages that update themselves (e.g. the planning workspace) listen for this
  window.dispatchEvent(new CustomEvent("connect-files-changed", { detail: info || {} }));
  const { match } = currentMatch();
  if (match && match.r.self) return; // the page refreshes its own parts
  const canAuto = getSettings().liveRefresh && match && match.r.live !== false && !isTyping();
  if (canAuto) route({ soft: true });
  else setUpdated(true);
}

document.getElementById("refresh-btn").addEventListener("click", () => route({ soft: true }));
updatedPill.addEventListener("click", () => route({ soft: true }));

// --- Presence (keeps the shared server alive while this page is open) ---
const banner = document.getElementById("server-banner");

// Is the running server older than the installed tool (and so than this page)?
fetch("/healthz")
  .then((r) => r.json())
  .then((info) => {
    if (info.stale) {
      banner.textContent = `The connect server is running v${info.version}, but v${info.installed} is installed. Restart it to use the new version: /workitem --connect --stop, then /workitem --connect.`;
      banner.hidden = false;
      banner.dataset.sticky = banner.textContent;
    }
  })
  .catch(() => {});
let reloading = false;
window.addEventListener("connect-reloading", () => {
  reloading = true;
  banner.textContent = "Server restarted with a new key — reloading, your text is kept.";
  banner.hidden = false;
});
const presence = keepPresence({
  // Reconnects by itself (lib/api.js); the banner only reports it
  onState: (state, { long }) => {
    if (reloading) return;
    if (state !== "down") {
      // back up: show the "server out of date" notice again if there is one
      banner.textContent = banner.dataset.sticky || "";
      banner.hidden = !banner.dataset.sticky;
      return;
    }
    banner.textContent = long
      ? "Server stopped — run workitem --connect; this tab reconnects by itself. Your unsent text is kept."
      : "Reconnecting to the connect server…";
    banner.hidden = false;
  },
  onChanged: onFilesChanged,
  onHello: showServerHint,
});

// Answer later launches of the same project: reconnect, and come forward
if (tabs) {
  answerLaunches(tabs, PROJECT_ID, () => {
    presence.reconnect();
    flashTitle();
    try {
      window.focus();
    } catch {}
  });
}

/** Footer: "Server: active · stays alive until 19:00" / "· stops after 8h idle". */
function showServerHint(status) {
  const el = document.getElementById("footer-server");
  const text = serverHint(status);
  el.textContent = text;
  el.hidden = !text;
  el.title = status && status.stopsAt ? `Stops at ${new Date(status.stopsAt).toLocaleString()} if no page is open` : "";
}

// --- "Copy path" links (editor setting = copy) ---
document.addEventListener("click", async (e) => {
  const a = e.target.closest("[data-copy-path]");
  if (!a) return;
  e.preventDefault();
  try {
    await navigator.clipboard.writeText(a.dataset.copyPath);
    toast(`Copied: ${a.dataset.copyPath}`);
  } catch {
    toast("Could not copy the path");
  }
});

// --- Copy buttons on code blocks and quotes (lib/markdown.js puts them on every page) ---
document.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-copy]");
  if (!btn) return;
  const block = btn.closest(".copyable");
  if (!block) return;
  e.preventDefault();
  copyWithFeedback(btn, textToCopy(block), toast);
});

// --- Settings (editor, live refresh, text size, theme) ---
window.addEventListener("connect-settings", (e) => document.documentElement.style.setProperty("--text-size", e.detail.textSize));

/** Smaller, default, bigger. The page changes at once. */
function textSizeField() {
  const size = () => getSettings().textSize;
  const now = h("span", { class: "muted small", role: "status" });
  const button = (text, name, next) => h("button", { class: "btn", type: "button", "aria-label": name, title: name, onclick: () => next() !== size() && (setSetting("textSize", next()), draw()) }, text);
  const smaller = button("A−", "Smaller text", () => nextTextSize(size(), -1));
  const normal = button("A", "Default text size", () => DEFAULT_TEXT_SIZE);
  const bigger = button("A+", "Bigger text", () => nextTextSize(size(), 1));
  function draw() {
    now.textContent = `${size()} px${size() === DEFAULT_TEXT_SIZE ? " (default)" : ""}`;
    // Not `disabled`: that would take the keyboard focus away
    smaller.setAttribute("aria-disabled", String(size() === TEXT_SIZES[0]));
    bigger.setAttribute("aria-disabled", String(size() === TEXT_SIZES[TEXT_SIZES.length - 1]));
  }
  draw();
  return h("div", { class: "field", role: "group", "aria-labelledby": "text-size-label", style: { marginTop: "14px" } }, h("span", { id: "text-size-label" }, "Text size"), h("div", { class: "text-size" }, smaller, normal, bigger, now));
}

const settingsDialog = document.getElementById("settings");
document.getElementById("settings-btn").addEventListener("click", () => {
  const s = getSettings();
  const body = settingsDialog.querySelector(".dialog-body");
  body.replaceChildren(
    h(
      "label",
      { class: "field" },
      h("span", {}, "Open files in"),
      h(
        "select",
        { onchange: (e) => (setSetting("editor", e.target.value), route({ soft: true })) },
        Object.entries(EDITORS).map(([k, ed]) => h("option", { value: k, selected: s.editor === k }, ed.label))
      )
    ),
    h("p", { class: "muted small" }, "Used by every “Open in editor” button and by links to project files."),
    h(
      "label",
      { class: "field inline" },
      h("input", { type: "checkbox", checked: s.liveRefresh, onchange: (e) => setSetting("liveRefresh", e.target.checked) }),
      h("span", {}, "Refresh pages automatically when workitem files change")
    ),
    h("p", { class: "muted small" }, "Chat and search pages, and pages where you are typing, show an “Updated” button instead."),
    h(
      "label",
      { class: "field inline", style: { marginTop: "14px" } },
      h("input", { type: "checkbox", checked: !!s.navCollapsed, onchange: (e) => setSetting("navCollapsed", e.target.checked) }),
      h("span", {}, "Collapse the left navigation")
    ),
    h("p", { class: "muted small" }, "Shows icons only. Toggle it any time with [ or the button at the bottom of the navigation. Narrow windows always show icons only."),
    h(
      "label",
      { class: "field", style: { marginTop: "14px" } },
      h("span", {}, "Theme"),
      h(
        "select",
        { onchange: (e) => applyTheme(e.target.value) },
        ["system", ...THEMES].map((t) => h("option", { value: t, selected: currentTheme() === t }, THEME_LABEL[t]))
      )
    ),
    textSizeField(),
    lifetimeSection({ toast, onSaved: (view) => view.server && showServerHint(view.server) })
  );
  settingsDialog.showModal();
});

// --- Keyboard shortcuts ---
const SHORTCUTS = [
  ["/", "Search (in a project)"],
  ["g o", "Overview"],
  ["g w", "Workitems"],
  ["g d", "Docs"],
  ["g p", "Project graph"],
  ["g t", "Token usage"],
  ["g a", "Ask the agent"],
  ["g h", "All Projects (home)"],
  ["g g", "Workitem guide"],
  ["r", "Refresh this page"],
  ["[", "Collapse or expand the left navigation"],
  ["@", "In a message to the agent: mention a project, workitem, doc, plan or chat (↑ ↓ to move, Enter or Tab to pick)"],
  ["/", "At the start of a message in a chat: commands, such as /mark and /plan; in a plan, /scratch"],
  ["?", "Show these shortcuts"],
  ["Esc", "Close a dialog or the navigation overlay"],
];
const GO = { o: "#/", w: "#/workitems", d: "#/docs", p: "#/graph", t: "#/tokens", a: "#/chat" };
let pendingG = 0;

const helpDialog = document.getElementById("shortcuts");
helpDialog.querySelector(".dialog-body").replaceChildren(
  h("table", { class: "kv" }, h("tbody", {}, SHORTCUTS.map(([k, what]) => h("tr", {}, h("th", {}, k.split(" ").map((x) => h("kbd", {}, x))), h("td", {}, what)))))
);
document.getElementById("help-btn").addEventListener("click", () => helpDialog.showModal());

document.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target;
  if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
  if (document.querySelector("dialog[open]")) return;

  if (e.key === "Escape" && closeNavOverlay()) {
    document.getElementById("nav-toggle").focus();
    return;
  }
  if (Date.now() - pendingG < 1200) {
    pendingG = 0;
    if (e.key === "h") return (location.href = "/#/");
    if (e.key === "g") return (location.href = "/#/doc");
    if (PROJECT_ID && GO[e.key]) return (location.hash = GO[e.key]);
    return;
  }
  if (e.key === "g") {
    pendingG = Date.now();
    return;
  }
  if (e.key === "/" && PROJECT_ID) {
    e.preventDefault();
    document.querySelector("#global-search input").focus();
  } else if (e.key === "?") {
    helpDialog.showModal();
  } else if (e.key === "r") {
    route({ soft: true });
  } else if (e.key === "[") {
    toggleNav();
  }
});

for (const d of document.querySelectorAll("dialog")) {
  d.querySelector(".dialog-close").addEventListener("click", () => d.close());
  d.addEventListener("click", (e) => e.target === d && d.close()); // click outside
}

// --- Footer ---
document.getElementById("footer-shortcuts").addEventListener("click", (e) => {
  e.preventDefault();
  document.getElementById("shortcuts").showModal();
});
document.getElementById("footer-settings").addEventListener("click", (e) => {
  e.preventDefault();
  document.getElementById("settings-btn").click();
});
fetch("/healthz")
  .then((r) => r.json())
  .then((info) => {
    if (info.version) document.getElementById("footer-version").textContent = `v${info.version} · port ${location.port || 80}`;
    showServerHint(info);
  })
  .catch(() => {});

window.addEventListener("hashchange", () => route());
setupSwitcher().then((ok) => ok && route());
