// @ mentions of projects, workitems and docs: the composer plugin (picker) and the links in
// sent messages. The server resolves them for the agent: connect/server/mentions.js.

import { h, icon, statusBadge } from "./dom.js";
import { get, projectUrl, PROJECT_ID } from "./api.js";

const DEBOUNCE_MS = 120;
const PROJ = "[a-z0-9][a-z0-9-]{0,40}-[0-9a-f]{6}";
// Same grammar as the server (tests/mentions.test.js runs both)
const TOKEN_RE = new RegExp(`(?<=^|[\\s(])@(?:project:(${PROJ})|(?:(${PROJ})/)?(?:WI#(\\d+)|doc:(\\w(?:[\\w.-]*\\w)?)))(?![\\w-])`, "g");
const SCOPE_RE = new RegExp(`^(${PROJ})/(.*)$`);
const pad = (n) => String(n).padStart(3, "0");

/** The text with code fences and code spans blanked out; positions stay the same. */
function maskCode(text) {
  const blank = (s) => s.replace(/[^\n]/g, "x");
  return text.replace(/^[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^[ \t]*\1[^\n]*$|$(?![\s\S]))/gm, blank).replace(/(`+)(?!`)[^\n]*?[^`\n]\1(?!`)/g, blank);
}

/** The mentions in a text: [{ token, index, project, wi, doc }]. */
export function parseMentions(text) {
  return [...maskCode(String(text)).matchAll(TOKEN_RE)].map((m) => ({ token: m[0], index: m.index, project: m[1] || m[2] || null, wi: m[3] || null, doc: m[4] || null }));
}

/** The mention being typed at the caret: { start, query, scope } (scope: a project id), or null. */
export function mentionAt(text, caret) {
  const m = text.slice(0, caret).match(/(?:^|[\s(])@(\S*)$/);
  if (!m) return null;
  const s = m[1].match(SCOPE_RE);
  return { start: caret - m[1].length - 1, query: s ? s[2] : m[1], scope: s ? s[1] : null };
}

let popups = 0;

/**
 * Composer plugin: "@" opens a list at the caret.
 * @param {{ el: HTMLElement, input: HTMLTextAreaElement }} box  the composer
 * @param {{ route: string }} opts  the search route (project or tool variant)
 */
export function mentionsPlugin(box, { route }) {
  const { input } = box;
  const id = `mentions-${++popups}`;
  const list = h("div", { class: "mention-list", id, role: "listbox", "aria-label": "Mention a project, workitem or doc", hidden: true });
  // Keep the focus (and caret) in the textarea
  list.addEventListener("mousedown", (e) => e.preventDefault());
  box.el.append(list);
  for (const [k, v] of Object.entries({ "aria-autocomplete": "list", "aria-haspopup": "listbox", "aria-controls": id, "aria-expanded": "false" })) input.setAttribute(k, v);

  const picked = new Set();
  const cache = new Map(); // while the list is open
  let at = null; // the mention being typed
  let options = []; // [{ el, insert, done }]
  let active = 0;
  let shown = null; // the search the list shows
  let dismissed = -1; // Esc: stay closed for the mention that starts here
  let pickNext = false; // Enter came before the results
  let timer = null;

  const isOpen = () => !list.hidden;
  const keyOf = (a) => `${a.scope || ""}/${a.query}`;

  function close() {
    clearTimeout(timer);
    at = shown = null;
    pickNext = false;
    options = [];
    cache.clear();
    list.hidden = true;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
  }

  function refresh() {
    const now = input.selectionStart === input.selectionEnd ? mentionAt(input.value, input.selectionStart) : null;
    if (!now || now.start !== dismissed) dismissed = -1;
    if (!now || dismissed >= 0) return close();
    const first = !at;
    at = now;
    if (keyOf(now) === shown) return;
    clearTimeout(timer);
    timer = setTimeout(load, first ? 0 : DEBOUNCE_MS);
  }

  async function load() {
    const key = keyOf(at);
    const { query, scope } = at;
    if (!cache.has(key)) cache.set(key, get(`${route}?q=${encodeURIComponent(query)}${scope ? `&scope=${encodeURIComponent(scope)}` : ""}`));
    let found = null;
    try {
      found = await cache.get(key);
    } catch {
      cache.delete(key); // server away: no list, typing goes on
    }
    if (!at || keyOf(at) !== key) return; // typed on meanwhile
    draw(found, key);
  }

  function draw(found, key) {
    const { scope, projects = [], workitems = [], docs = [] } = found || {};
    const prefix = scope && scope.id !== PROJECT_ID ? `@${scope.id}/` : "@";
    options = [];
    const option = (iconName, insert, done, ...content) => {
      const n = options.length;
      const el = h("div", { class: "mention-option", role: "option", id: `${id}-${n}`, "aria-selected": "false", onclick: () => pick(n), onmousemove: () => active !== n && select(n) }, icon(iconName, { size: 15 }), ...content);
      options.push({ el, insert, done });
      return el;
    };
    const title = (t) => h("span", { class: "mention-title" }, t);
    const group = (label, items) => (items.length ? h("div", { role: "group", "aria-label": label }, h("div", { class: "mention-group", "aria-hidden": "true" }, label), items) : null);
    list.replaceChildren(
      ...[
        scope && !at.query ? group(scope.name, [option("projects", `@project:${scope.id}`, true, title("The project itself"))]) : null,
        group("Projects", projects.filter((p) => p.available).map((p) => option("projects", `@${p.id}/`, false, title(p.name), h("span", { class: "muted" }, p.id)))),
        group("Workitems", workitems.map((w) => option("workitems", `${prefix}WI#${pad(w.id)}`, true, h("strong", {}, `WI#${pad(w.id)}`), title(w.title || "(untitled)"), statusBadge(w.status)))),
        group("Docs", docs.map((d) => option("docs", `${prefix}doc:${d.slug}`, true, title(d.title), h("span", { class: "muted" }, d.slug)))),
      ].filter(Boolean)
    );
    const enter = pickNext;
    if (!options.length) {
      // Nothing matches: hide, but keep following what is typed
      shown = key;
      pickNext = false;
      list.hidden = true;
      input.setAttribute("aria-expanded", "false");
      input.removeAttribute("aria-activedescendant");
      return;
    }
    shown = key;
    list.hidden = false;
    input.setAttribute("aria-expanded", "true");
    select(0);
    place();
    pickNext = false;
    if (enter) pick(0);
  }

  function select(n) {
    if (options[active]) options[active].el.setAttribute("aria-selected", "false");
    active = (n + options.length) % options.length;
    const { el } = options[active];
    el.setAttribute("aria-selected", "true");
    el.scrollIntoView({ block: "nearest" });
    input.setAttribute("aria-activedescendant", el.id);
  }

  function pick(n) {
    const { insert, done } = options[n];
    const text = done ? `${insert} ` : insert;
    const end = input.selectionStart;
    if (done) picked.add(insert);
    // One space is enough when the mention is put before existing text
    input.setRangeText(text, at.start, done && input.value[end] === " " ? end + 1 : end, "end");
    input.dispatchEvent(new Event("input", { bubbles: true })); // autosave, and the next list after a project
  }

  /** Put the list next to the "@": above it when there is more room there. */
  function place() {
    const c = caretRect(input, at.start);
    const below = innerHeight - c.bottom - 12;
    const above = c.top - 12;
    const up = below < 280 && above > below;
    list.style.maxHeight = `${Math.min(320, up ? above : below)}px`;
    list.style.left = `${Math.max(8, Math.min(c.left, innerWidth - list.offsetWidth - 8))}px`;
    list.style.top = up ? "auto" : `${c.bottom + 4}px`;
    list.style.bottom = up ? `${innerHeight - c.top + 4}px` : "auto";
  }

  input.addEventListener("click", refresh);
  input.addEventListener("keyup", (e) => ["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key) && refresh());
  input.addEventListener("blur", close);
  input.addEventListener("scroll", () => isOpen() && place());

  return {
    onInput: refresh,
    onKeydown(e) {
      if (!isOpen() || e.isComposing) return;
      const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (step) select(active + step);
      else if (e.key === "Escape") {
        dismissed = at.start;
        close();
      } else if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey) {
        if (keyOf(at) === shown) pick(active);
        else pickNext = true;
      } else return;
      e.preventDefault();
    },
    /** The picked mentions that are still in the text. */
    payload() {
      const mentions = [...picked].filter((t) => input.value.includes(t));
      return mentions.length ? { mentions } : {};
    },
    clear() {
      dismissed = -1;
      close();
    },
  };
}

/** Where a character of a textarea is on screen, measured in a copy with the same layout. */
function caretRect(input, index) {
  const cs = getComputedStyle(input);
  const copy = h("div", { "aria-hidden": "true" });
  for (const p of ["boxSizing", "width", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth", "borderStyle", "fontFamily", "fontSize", "fontWeight", "letterSpacing", "lineHeight", "tabSize"]) copy.style[p] = cs[p];
  Object.assign(copy.style, { position: "fixed", top: "0", left: "0", visibility: "hidden", whiteSpace: "pre-wrap", overflowWrap: "break-word" });
  const mark = h("span", {}, "@");
  copy.append(input.value.slice(0, index), mark);
  document.body.append(copy);
  const m = mark.getBoundingClientRect();
  copy.remove();
  const r = input.getBoundingClientRect();
  const top = Math.min(Math.max(r.top + m.top - input.scrollTop, r.top), r.bottom - m.height);
  return { left: r.left + m.left, top, bottom: top + m.height };
}

// --- Showing ---

let names = null; // Promise<Map<projId, name>>
function projectNames() {
  if (!names) {
    names = get("/api/projects").then((all) => new Map(all.filter((p) => p.available).map((p) => [p.id, p.name])));
    names.catch(() => (names = null));
  }
  return names;
}

/** A message's text as nodes, with its mentions as links. Unknown projects stay plain text. */
export function withMentions(text) {
  const out = [];
  let last = 0;
  for (const m of parseMentions(text)) {
    const other = m.project && m.project !== PROJECT_ID;
    if (!m.project && !PROJECT_ID) continue; // tool chat: no current project
    out.push(text.slice(last, m.index));
    last = m.index + m.token.length;
    const what = m.wi ? `WI#${pad(m.wi)}` : m.doc || "";
    const hash = m.wi ? `#/wi/${Number(m.wi)}` : m.doc ? `#/docs/${encodeURIComponent(m.doc)}` : "#/";
    const label = h("span", {}, what || m.project);
    const a = h("a", { class: "mention", href: m.project ? projectUrl(m.project, hash) : hash, title: m.token }, icon(m.wi ? "workitems" : m.doc ? "docs" : "projects", { size: 13 }), label);
    if (other || !what) {
      if (what) label.textContent = `${m.project}/${what}`;
      projectNames().then(
        (all) => (all.has(m.project) ? (label.textContent = `${all.get(m.project)}${what ? ` / ${what}` : ""}`) : a.replaceWith(m.token)),
        () => {}
      );
    }
    out.push(a);
  }
  out.push(text.slice(last));
  return out;
}
