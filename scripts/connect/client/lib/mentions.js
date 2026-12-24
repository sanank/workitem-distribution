// @ mentions of projects, workitems, docs, plans and scratches: the composer plugin (picker) and the links in
// sent messages. The server resolves them for the agent: connect/server/mentions.js.

import { h, icon, statusBadge } from "./dom.js";
import { picker } from "./picker.js";
import { get, projectUrl, PROJECT_ID } from "./api.js";

const DEBOUNCE_MS = 120;
const PROJ = "[a-z0-9][a-z0-9-]{0,40}-[0-9a-f]{6}";
// Same grammar as the server (tests/mentions.test.js runs both)
const TOKEN_RE = new RegExp(`(?<=^|[\\s(])@(?:project:(${PROJ})|(?:(${PROJ})/)?(?:WI#(\\d+)|doc:(\\w(?:[\\w.-]*\\w)?)|plan:(\\d{8}-[0-9a-f]{6}))|scratch:(${PROJ})(?:#(t\\d+)|(?!#)))(?![\\w-])`, "g");
const SCOPE_RE = new RegExp(`^(${PROJ})/(.*)$`);
const pad = (n) => String(n).padStart(3, "0");

/** The text with code fences and code spans blanked out; positions stay the same. */
function maskCode(text) {
  const blank = (s) => s.replace(/[^\n]/g, "x");
  return text.replace(/^[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^[ \t]*\1[^\n]*$|$(?![\s\S]))/gm, blank).replace(/(`+)(?!`)[^\n]*?[^`\n]\1(?!`)/g, blank);
}

/** The mentions in a text: [{ token, index, project, wi, doc, plan, scratch, topic }]. */
export function parseMentions(text) {
  return [...maskCode(String(text)).matchAll(TOKEN_RE)].map((m) => ({ token: m[0], index: m.index, project: m[1] || m[2] || null, wi: m[3] || null, doc: m[4] || null, plan: m[5] || null, scratch: m[6] || null, topic: m[7] || null }));
}

/** The mention being typed at the caret: { start, query, scope } (scope: a project id), or null. */
export function mentionAt(text, caret) {
  const m = text.slice(0, caret).match(/(?:^|[\s(])@(\S*)$/);
  if (!m) return null;
  const s = m[1].match(SCOPE_RE);
  return { start: caret - m[1].length - 1, query: s ? s[2] : m[1], scope: s ? s[1] : null };
}

/**
 * Composer plugin: "@" opens a list at the caret.
 * @param {{ el: HTMLElement, input: HTMLTextAreaElement }} box  the composer
 * @param {{ route: string, params?: (text: string) => string }} opts  the search route (project
 *   or tool variant); params: more of its query, for this text ("only=plans": just plans;
 *   "attached=…&self=…": from a scratch)
 */
export function mentionsPlugin(box, { route, params = () => "" }) {
  const { input } = box;
  const list = picker(box, "Mention a project, workitem, doc, plan or chat");

  const picked = new Set();
  const cache = new Map(); // while the list is open
  let at = null; // the mention being typed
  let shown = null; // the search the list shows
  let dismissed = -1; // Esc: stay closed for the mention that starts here
  let pickNext = false; // Enter came before the results
  let timer = null;

  const keyOf = (a) => `${a.scope || ""}/${a.query}?${params(input.value)}`;

  function close() {
    clearTimeout(timer);
    at = shown = null;
    pickNext = false;
    cache.clear();
    list.hide();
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
    if (!cache.has(key)) cache.set(key, get(`${route}?q=${encodeURIComponent(query)}${scope ? `&scope=${encodeURIComponent(scope)}` : ""}&${params(input.value)}`));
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
    const { scope, projects = [], workitems = [], docs = [], plans = [], scratches = [] } = found || {};
    const anything = !/^only=plans/.test(params(input.value));
    const prefix = scope && scope.id !== PROJECT_ID ? `@${scope.id}/` : "@";
    const option = (iconName, insert, done, ...content) => ({ icon: iconName, content, pick: () => pick(insert, done) });
    const title = (t) => h("span", { class: "mention-title" }, t);
    const n = list.show(
      [
        { label: scope ? scope.name : "", items: scope && !at.query && anything ? [option("projects", `@project:${scope.id}`, true, title("The project itself"))] : [] },
        { label: "Projects", items: projects.filter((p) => p.available).map((p) => option("projects", `@${p.id}/`, false, title(p.name), h("span", { class: "muted" }, p.id))) },
        { label: "Workitems", items: workitems.map((w) => option("workitems", `${prefix}WI#${pad(w.id)}`, true, h("strong", {}, `WI#${pad(w.id)}`), title(w.title || "(untitled)"), statusBadge(w.status))) },
        { label: "Docs", items: docs.map((d) => option("docs", `${prefix}doc:${d.slug}`, true, title(d.title), h("span", { class: "muted" }, d.slug))) },
        { label: "Plans", items: plans.map((p) => option("plan", `@${p.project.id === PROJECT_ID ? "" : `${p.project.id}/`}plan:${p.id}`, true, title(p.title), h("span", { class: "muted" }, [p.project.name, ...(p.wis || []).map((id) => `WI#${pad(id)}`)].join(" · ")))) },
        { label: "Chats", items: scratches.map((s) => option("chat", `@scratch:${s.id}${s.topic ? `#${s.topic}` : ""}`, true, title(s.label ? `${s.title} › ${s.label}` : s.title))) },
      ],
      at.start
    );
    shown = key; // also when nothing matches: the list is hidden, but what is typed is still followed
    const enter = pickNext;
    pickNext = false;
    if (n && enter) list.pick();
  }

  function pick(insert, done) {
    const text = done ? `${insert} ` : insert;
    const end = input.selectionStart;
    if (done) picked.add(insert);
    // One space is enough when the mention is put before existing text
    input.setRangeText(text, at.start, done && input.value[end] === " " ? end + 1 : end, "end");
    input.dispatchEvent(new Event("input", { bubbles: true })); // autosave, and the next list after a project
  }

  input.addEventListener("click", refresh);
  input.addEventListener("keyup", (e) => ["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key) && refresh());
  input.addEventListener("blur", close);
  input.addEventListener("scroll", () => list.isOpen() && list.place(at.start));

  return {
    onInput: refresh,
    onKeydown(e) {
      if (!list.isOpen() || e.isComposing) return;
      const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (step) list.move(step);
      else if (e.key === "Escape") {
        dismissed = at.start;
        close();
      } else if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey) {
        if (keyOf(at) === shown) list.pick();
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

// --- Showing ---

let names = null; // Promise<Map<projId, name>>
function projectNames() {
  if (!names) {
    names = get("/api/projects").then((all) => new Map(all.filter((p) => p.available).map((p) => [p.id, p.name])));
    names.catch(() => (names = null));
  }
  return names;
}

const NAMES_MS = 10000; // a chat or topic can be renamed while the page is open
const described = new Map(); // token → { at, promise }
/** Today's name of a mentioned scratch or plan: { title, project }; rejects when it is gone. */
function describe(token) {
  const known = described.get(token);
  if (known && Date.now() - known.at < NAMES_MS) return known.promise;
  const promise = get(`/api/tool/mention?token=${encodeURIComponent(token)}`);
  promise.catch(() => {});
  described.set(token, { at: Date.now(), promise });
  return promise;
}

/** A mentioned scratch (or topic) or plan as a link with its name. token: the complete form. */
function namedLink(m, token, owner) {
  const hash = m.plan ? `#/plan/${m.plan}` : `#/${PROJECT_ID ? "chat" : "ask"}/${m.scratch}${m.topic ? `?topic=${m.topic}` : ""}`;
  const label = h("span", {}, m.plan ? `plan ${m.plan}` : m.scratch);
  const a = h("a", { class: "mention", href: owner && owner !== PROJECT_ID ? projectUrl(owner, hash) : hash, title: m.token }, icon(m.plan ? "plan" : "chat", { size: 13 }), label);
  describe(token).then(
    (x) => {
      label.textContent = x.title;
      // From Home, a chat opens in its own project
      if (m.scratch && !PROJECT_ID && x.project) a.href = projectUrl(x.project, hash.replace("#/ask/", "#/chat/"));
    },
    (e) => e.status === 404 && a.replaceWith(m.token)
  );
  return a;
}

/**
 * A message's text as nodes, with its mentions as links. Unknown projects stay plain text.
 * project: the one short mentions belong to; null: none (sent from Home).
 */
export function withMentions(text, project = PROJECT_ID) {
  const out = [];
  let last = 0;
  for (const m of parseMentions(text)) {
    const owner = m.project || project;
    if (m.scratch || (m.plan && owner)) {
      out.push(text.slice(last, m.index), namedLink(m, m.scratch ? m.token : `@${owner}/plan:${m.plan}`, m.scratch ? null : owner));
      last = m.index + m.token.length;
      continue;
    }
    if (!owner) continue;
    const other = owner !== PROJECT_ID;
    out.push(text.slice(last, m.index));
    last = m.index + m.token.length;
    const what = m.wi ? `WI#${pad(m.wi)}` : m.doc || "";
    const hash = m.wi ? `#/wi/${Number(m.wi)}` : m.doc ? `#/docs/${encodeURIComponent(m.doc)}` : "#/";
    const label = h("span", {}, what || owner);
    const a = h("a", { class: "mention", href: other ? projectUrl(owner, hash) : hash, title: m.token }, icon(m.wi ? "workitems" : m.doc ? "docs" : "projects", { size: 13 }), label);
    if (other || !what) {
      if (what) label.textContent = `${owner}/${what}`;
      projectNames().then(
        (all) => (all.has(owner) ? (label.textContent = `${all.get(owner)}${what ? ` / ${what}` : ""}`) : a.replaceWith(m.token)),
        () => {}
      );
    }
    out.push(a);
  }
  out.push(text.slice(last));
  return out;
}
