// Reusable chat panel (project chat, tool chat, planning). Conversation state is
// kept per `sessionKey` for the life of the tab, and follow-ups resume the same
// Claude Code session. Planning passes its saved history and handles the session
// on the server instead.

import { stream, remove } from "./api.js";
import { h, copyIconButton } from "./dom.js";
import { renderMarkdown } from "./markdown.js";
import { bindDraft, clearDraft } from "./drafts.js";
import { composer } from "./composer.js";
import { mentionsPlugin, withMentions } from "./mentions.js";
import { attachmentsPlugin, attachmentStore, messageAttachments } from "./attachments.js";

const STATES = new Map();

function stateFor(key, history) {
  if (!STATES.has(key)) STATES.set(key, { sessionId: sessionStorage.getItem(key) || null, messages: [], busy: false, controller: null, files: attachmentStore() });
  const st = STATES.get(key);
  if (history) st.messages = history.map((m) => ({ ...m, done: true, tools: (m.tools || []).map(toolText) }));
  return st;
}

/** Names the folder this chat's uploads go to; kept with the session until "New chat". */
function chatKey(sessionKey) {
  const k = `${sessionKey}:files`;
  let key = sessionStorage.getItem(k);
  if (!key) {
    key = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
    sessionStorage.setItem(k, key);
  }
  return key;
}

/**
 * opts: {
 *   endpoint, sessionKey, title, intro, placeholder, suggestions[], prefill, linkBase,
 *   history[]        — saved messages to show (planning); server keeps the Claude session
 *   serverSession    — true: don't send/keep a sessionId in the browser (planning)
 *   headExtra        — node(s) added to the header (buttons)
 *   disabled         — read-only (e.g. confirmed plan) with this message
 *   onDone()         — after each agent turn
 *   onReady(api)     — api.ask(text) lets the page send messages (e.g. "Draft now")
 *   compact          — no page header (embedded in another page)
 *   attachments      — route for files and links; none: no Attach button. Without a
 *                      serverSession, files are kept per chat (?chat=<key>)
 *   mentions         — search route for the @ picker; none: no picker, no links
 *   draftKey         — autosave unsent text under this key (lib/drafts.js)
 * }
 */
export function chatPanel(opts) {
  const state = stateFor(opts.sessionKey, opts.history);
  const fileRoute = () => (opts.serverSession ? opts.attachments : `${opts.attachments}?chat=${chatKey(opts.sessionKey)}`);
  let files = null;
  const list = h("div", { class: "messages", "aria-live": "polite" });
  const box = composer({
    placeholder: opts.placeholder || "Ask a question… (Enter to send, Shift+Enter for a new line)",
    disabled: !!opts.disabled,
    onSubmit: (text, extra) => {
      if (!text.trim() || state.busy || (files && files.busy())) return;
      const shown = files ? files.shown() : {};
      const undo = box.clear();
      ask(text, extra, shown).then((ok) => {
        // Not delivered (server down, error): give it all back; the text's draft is still saved
        if (!ok) undo();
      });
    },
  });
  const send = h("button", { class: "btn primary", type: "submit", disabled: !!opts.disabled }, "Send");
  const stop = h("button", { class: "btn", type: "button", hidden: true, onclick: () => state.controller && state.controller.abort() }, "Stop");
  const meta = h("span", { class: "muted" });

  const setMeta = () => (meta.textContent = opts.serverSession ? "" : state.sessionId ? `Session ${state.sessionId.slice(0, 8)}` : "New session");

  // Only the latest agent message, not yet answered, keeps its option/question buttons clickable
  const render = (m) => {
    const last = state.messages[state.messages.length - 1];
    return messageEl(m, { linkBase: opts.linkBase, fileRoute, mentions: !!opts.mentions, onChoose: (text) => ask(text), interactive: !opts.disabled && m === last && !state.busy });
  };

  const drawAll = () => {
    list.replaceChildren(
      ...(state.messages.length
        ? state.messages.map(render)
        : [
            h("p", { class: "muted" }, opts.intro),
            h("div", { class: "suggestions" }, (opts.suggestions || []).map((q) => h("button", { class: "btn", type: "button", onclick: () => ask(q) }, q))),
          ])
    );
    list.scrollTop = list.scrollHeight;
  };

  const setSend = () => (send.disabled = state.busy || !!opts.disabled || !!(files && files.busy()));
  const setBusy = (b) => {
    state.busy = b;
    setSend();
    stop.hidden = !b;
  };

  /**
   * Send a message, with the composer plugins' extra body fields. shown: the attachments
   * and links the message shows ({ attachments: [{ id, name, type, size }], links }). Resolves true once the
   * server accepted it (first event), false if it failed before that.
   */
  async function ask(text, extra = {}, shown = {}) {
    if (!text.trim() || state.busy || opts.disabled) return false;
    let accepted = false;
    state.messages.push({ role: "user", text, ...shown, done: true, tools: [] });
    const reply = { role: "agent", text: "", tools: [], error: null, done: false };
    state.messages.push(reply);
    drawAll();
    let current = list.lastElementChild;
    const update = () => {
      const fresh = render(reply);
      current.replaceWith(fresh);
      current = fresh;
      list.scrollTop = list.scrollHeight;
    };

    setBusy(true);
    state.controller = new AbortController();
    try {
      await stream(
        opts.endpoint,
        { ...extra, message: text, ...(opts.serverSession ? {} : { sessionId: state.sessionId, ...(files ? { chatKey: chatKey(opts.sessionKey) } : {}) }) },
        (event, data) => {
          if (!accepted) {
            accepted = true;
            if (opts.draftKey) clearDraft(opts.draftKey); // the server has the message now
          }
          if (event === "session" && data.sessionId && !opts.serverSession) {
            state.sessionId = data.sessionId;
            sessionStorage.setItem(opts.sessionKey, data.sessionId);
            setMeta();
          } else if (event === "text") {
            reply.text += (reply.text ? "\n\n" : "") + data.text;
            update();
          } else if (event === "tool") {
            reply.tools.push(toolText(data));
            update();
          } else if (event === "result") {
            reply.costUsd = data.costUsd;
            reply.durationMs = data.durationMs;
            if (data.isError && !reply.text) reply.error = "The agent reported an error.";
          } else if (event === "error") {
            reply.error = data.message;
            update();
          }
        },
        state.controller.signal
      );
    } catch (e) {
      reply.error = e.name === "AbortError" ? "Stopped." : e.message;
    } finally {
      reply.done = true;
      setBusy(false); // before the final redraw, so the reply's buttons are clickable
      update();
      state.controller = null;
      if (opts.onDone) opts.onDone();
    }
    return accepted;
  }

  if (opts.attachments && !opts.disabled) {
    files = attachmentsPlugin(box, { store: state.files, route: fileRoute, onChange: setSend });
    box.addPlugin(files);
  }

  if (opts.mentions && !opts.disabled) box.addPlugin(mentionsPlugin(box, { route: opts.mentions }));

  const form = h(
    "form",
    {
      onsubmit: (e) => {
        e.preventDefault();
        box.submit();
      },
    },
    box.el,
    send,
    stop
  );

  const reset = opts.serverSession
    ? null
    : h(
        "button",
        {
          class: "btn",
          type: "button",
          onclick: () => {
            if (state.busy) return;
            state.sessionId = null;
            state.messages = [];
            if (files) {
              files.reset();
              remove(fileRoute()).catch(() => {}); // left over: the server prunes old folders
              sessionStorage.removeItem(`${opts.sessionKey}:files`);
            }
            sessionStorage.removeItem(opts.sessionKey);
            setMeta();
            drawAll();
          },
        },
        "New chat"
      );

  setMeta();
  drawAll();
  setBusy(state.busy);
  // Once the panel is on the page: open at the latest message, ready to type
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      list.scrollTop = list.scrollHeight;
      if (!opts.disabled && (document.activeElement === document.body || !document.activeElement)) box.focus();
    })
  );
  if (opts.prefill) box.input.value = opts.prefill;
  if (opts.draftKey && !opts.disabled) bindDraft(box.input, opts.draftKey, { hintAfter: form });
  if (opts.onReady) opts.onReady({ ask, busy: () => state.busy });

  const body = h("div", { class: "chat" + (opts.compact ? " compact" : "") }, list, opts.disabled ? h("p", { class: "muted chat-closed" }, opts.disabled) : form);
  if (opts.compact) return body;
  return h("div", {}, h("div", { class: "page-head" }, h("h1", {}, opts.title), meta, reset, opts.headExtra || null), body);
}

function toolText(t) {
  if (typeof t === "string") return t;
  const i = t.input || {};
  const arg = t.target || i.file_path || i.pattern || i.path || i.query || i.url || "";
  return `${t.name}${arg ? " " + String(arg).replace(/^.*[\\/](\.workitems[\\/])/, "$1").replace(/^.*[\\/]drafts[\\/][^\\/]+[\\/]/, "draft/") : ""}`;
}

// --- Messages, with interactive blocks ---
// The agent may include ```wi-options {json}``` (approaches to choose from) and
// ```wi-question {json}``` (a question with fixed answers). They render as cards
// and buttons; a click sends the choice as the user's next message.

const BLOCK_RE = /```(wi-options|wi-question)\s*\n([\s\S]*?)```/g;

function messageEl(m, { linkBase, fileRoute, mentions, onChoose, interactive }) {
  if (m.role === "user") {
    return h(
      "div",
      { class: "msg user" },
      h("div", { class: "who" }, h("span", {}, "You"), m.text ? copyIconButton(() => m.text, "Copy message") : null),
      h("div", { class: "user-text" }, mentions ? withMentions(m.text) : m.text),
      messageAttachments(m, fileRoute())
    );
  }
  const cost = m.costUsd != null && m.done ? ` · ${((m.durationMs || 0) / 1000).toFixed(1)}s · $${Number(m.costUsd).toFixed(4)}` : "";
  // "Copy message" copies the reply's markdown source, wi-options / wi-question JSON blocks included
  return h(
    "div",
    { class: "msg" },
    h("div", { class: "who" }, h("span", {}, "Agent", !m.done ? " · working…" : cost), m.done && m.text ? copyIconButton(() => m.text, "Copy message") : null),
    m.tools && m.tools.length ? h("div", { class: "tool" }, m.tools.slice(-6).map((t) => h("div", {}, "↳ ", t)), m.tools.length > 6 ? h("div", {}, `… ${m.tools.length - 6} more`) : null) : null,
    m.text ? renderWithBlocks(m.text, linkBase, onChoose, interactive && m.done) : null,
    m.error ? h("p", { class: "error" }, m.error) : null
  );
}

function renderWithBlocks(text, linkBase, onChoose, interactive) {
  const parts = [];
  let last = 0;
  for (const match of text.matchAll(BLOCK_RE)) {
    if (match.index > last) parts.push(h("div", { class: "md", html: renderMarkdown(text.slice(last, match.index), { linkBase }) }));
    let data = null;
    try {
      data = JSON.parse(match[2]);
    } catch {}
    parts.push(data ? blockEl(match[1], data, onChoose, interactive) : h("div", { class: "md", html: renderMarkdown(match[0], { linkBase }) }));
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push(h("div", { class: "md", html: renderMarkdown(text.slice(last), { linkBase }) }));
  return h("div", {}, parts);
}

function blockEl(kind, data, onChoose, interactive) {
  if (kind === "wi-question") {
    return h(
      "div",
      { class: "choice-block" },
      h("div", { class: "choice-q" }, data.question || "Choose:"),
      h(
        "div",
        { class: "suggestions" },
        (data.choices || []).map((c) => h("button", { class: "btn", type: "button", disabled: !interactive, onclick: () => onChoose(String(c)) }, String(c)))
      )
    );
  }
  const rec = Number.isInteger(data.recommended) ? data.recommended : -1;
  return h(
    "div",
    { class: "choice-block" },
    h("div", { class: "choice-q" }, data.question || "Options"),
    h(
      "div",
      { class: "option-cards" },
      (data.options || []).map((o, i) =>
        h(
          "div",
          { class: "option-card" + (i === rec ? " recommended" : "") },
          h("div", { class: "option-head" }, h("strong", {}, o.label || `Option ${i + 1}`), i === rec ? h("span", { class: "tag next-tag" }, "recommended") : null),
          o.summary ? h("p", {}, o.summary) : null,
          o.pros && o.pros.length ? h("ul", { class: "pros" }, o.pros.map((p) => h("li", {}, p))) : null,
          o.cons && o.cons.length ? h("ul", { class: "cons" }, o.cons.map((c) => h("li", {}, c))) : null,
          h("button", { class: "btn small" + (i === rec ? " primary" : ""), type: "button", disabled: !interactive, onclick: () => onChoose(`I choose: ${o.label || `Option ${i + 1}`}`) }, "Choose this")
        )
      )
    )
  );
}
