// Unsent text autosave: every bound textarea is saved to localStorage under a
// stable key, so a refresh, a reload for a new token or a dead server never loses
// what was typed. Drafts stay in this browser — they are never sent to the server.
//
//   key:   connect-draft:<projId or "home">:<view>:<field>[:<sessionId>]
//   value: { text, savedAt }
//
// No imports and no DOM needed at load time, so tests can drive it with a fake
// storage and fake elements (configureDrafts).

const PREFIX = "connect-draft:";
const DEBOUNCE_MS = 500;
const MAX_AGE_MS = 7 * 24 * 3600 * 1000;
const MAX_CHARS = 100 * 1024;

let storage = null;
let now = () => Date.now();
let pruned = false;
let listening = false;
const bound = new Map(); // key -> { el, timer, dirty, dropHint }

function store() {
  if (storage) return storage;
  try {
    return globalThis.localStorage || null;
  } catch {
    return null; // storage disabled (privacy mode)
  }
}

/** Tests: use another storage / clock, and forget bindings. */
export function configureDrafts(opts = {}) {
  if ("storage" in opts) storage = opts.storage;
  if (opts.now) now = opts.now;
  for (const b of bound.values()) clearTimeout(b.timer);
  bound.clear();
  pruned = false;
}

/** The draft key for a field. projId null = the home page. */
export function draftKey({ projId, view, field, session }) {
  return `${PREFIX}${projId || "home"}:${view}:${field}${session ? `:${session}` : ""}`;
}

/** The draft key of a saved chat's message box: the same in every project. */
export const chatDraftKey = (id) => draftKey({ projId: "scratch", view: "chat", field: "message", session: id });

/** The saved text for a key, or null. */
export function readDraft(key) {
  const s = store();
  if (!s) return null;
  try {
    const v = JSON.parse(s.getItem(key) || "null");
    return v && typeof v.text === "string" && v.text ? v : null;
  } catch {
    return null;
  }
}

/** Save `text` under `key`; empty text removes it, text over 100 KB is not saved. */
export function saveDraft(key, text) {
  const s = store();
  if (!s) return false;
  try {
    if (!text || !text.trim()) {
      s.removeItem(key);
      return true;
    }
    if (text.length > MAX_CHARS) return false;
    s.setItem(key, JSON.stringify({ text, savedAt: now() }));
    return true;
  } catch {
    return false; // quota full
  }
}

/** Put text into a draft from another page, below what is there. False when it can't be saved. */
export function addToDraft(key, text) {
  const saved = readDraft(key);
  return !!store() && saveDraft(key, saved ? `${saved.text.trimEnd()}\n\n${text}` : text);
}

/** Forget a draft (after a successful send or save), and its "Restored unsent text" hint. */
export function clearDraft(key) {
  const b = bound.get(key);
  if (b) {
    clearTimeout(b.timer);
    b.dirty = false; // leaving the page must not save it again
    if (b.dropHint) b.dropHint();
  }
  const s = store();
  try {
    s && s.removeItem(key);
  } catch {}
}

/** A field's draft gets another key (a new chat was given its id), also while it is being typed. */
export function moveDraft(from, to) {
  const b = bound.get(from);
  if (b) {
    bound.delete(from);
    bound.set(to, b);
    b.key = to;
  }
  const saved = readDraft(from);
  if (!saved) return;
  saveDraft(to, saved.text);
  saveDraft(from, "");
}

/** Remove drafts older than 7 days. Returns how many were removed. */
export function pruneDrafts() {
  const s = store();
  if (!s) return 0;
  const keys = [];
  for (let i = 0; i < s.length; i++) {
    const k = s.key(i);
    if (k && k.startsWith(PREFIX)) keys.push(k);
  }
  let n = 0;
  for (const k of keys) {
    let v = null;
    try {
      v = JSON.parse(s.getItem(k) || "null");
    } catch {}
    if (!v || typeof v.savedAt !== "number" || now() - v.savedAt > MAX_AGE_MS) {
      s.removeItem(k);
      n++;
    }
  }
  return n;
}

/** Save every bound field now (before a reload, when the tab is hidden). */
export function flushAllDrafts() {
  for (const [key, b] of bound) {
    clearTimeout(b.timer);
    b.timer = null;
    if (b.dirty) saveDraft(key, b.el.value);
    b.dirty = false;
    if (b.el.isConnected === false) bound.delete(key); // the view was left
  }
}

function listenOnce() {
  if (listening) return;
  listening = true;
  try {
    globalThis.addEventListener && globalThis.addEventListener("pagehide", flushAllDrafts);
    globalThis.document && globalThis.document.addEventListener("visibilitychange", () => globalThis.document.visibilityState === "hidden" && flushAllDrafts());
  } catch {}
}

/**
 * Autosave a textarea under `key`. Restores the saved text when the field is empty
 * (so a prefill wins). Returns { restored, clear() }.
 * opts.hint: show "Restored unsent text · Discard" after the field (default true in a page);
 * opts.hintAfter: the element to put that hint after (default the field; it needs a parent).
 */
export function bindDraft(el, key, opts = {}) {
  if (!pruned) {
    pruned = true;
    pruneDrafts();
  }
  listenOnce();
  const old = bound.get(key);
  if (old && old.el !== el) {
    if (old.dirty) saveDraft(key, old.el.value);
    clearTimeout(old.timer);
  }
  const b = { el, key, timer: null, dirty: false }; // moveDraft can change the key
  bound.set(key, b);

  let restored = false;
  const saved = readDraft(key);
  if (saved && !el.value) {
    el.value = saved.text;
    restored = true;
  }

  el.addEventListener("input", () => {
    if (bound.get(b.key) !== b) return;
    b.dirty = true;
    clearTimeout(b.timer);
    b.timer = setTimeout(() => {
      b.timer = null;
      b.dirty = false;
      saveDraft(b.key, el.value);
    }, DEBOUNCE_MS);
  });

  const binding = { restored, clear: () => clearDraft(b.key) };
  if (restored && opts.hint !== false && globalThis.document && el.insertAdjacentElement) b.dropHint = showHint(el, () => b.key, opts.hintAfter || el);
  return binding;
}

/** Show the hint. Returns a function that removes it, also when it is not on the page yet. */
function showHint(el, keyOf, after) {
  const doc = globalThis.document;
  let dropped = false;
  const hint = doc.createElement("p");
  hint.className = "muted small draft-hint";
  hint.append("Restored unsent text · ");
  const discard = doc.createElement("a");
  discard.href = "#";
  discard.textContent = "Discard";
  discard.addEventListener("click", (e) => {
    e.preventDefault();
    clearDraft(keyOf());
    el.value = "";
    drop();
    el.focus();
  });
  hint.append(discard);
  // Views build their nodes before putting them on the page: wait for a parent
  let tries = 0;
  const place = () => {
    if (dropped) return;
    if (after.parentNode) after.insertAdjacentElement("afterend", hint);
    else if (tries++ < 20) requestAnimationFrame(place);
  };
  const drop = () => {
    dropped = true;
    hint.remove();
  };
  place();
  el.addEventListener("input", () => !el.value && drop());
  return drop;
}
