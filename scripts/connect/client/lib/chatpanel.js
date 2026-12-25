// Reusable chat panel (chats, planning, KB Lab). The server saves the messages and keeps
// the Claude Code session; pages pass the saved history. A running answer is kept per
// `sessionKey` for the life of the tab, so leaving the page and coming back still shows it.

import { stream, projectUrl, PROJECT_ID } from "./api.js";
import { h, copyIconButton, toast } from "./dom.js";
import { renderMarkdown } from "./markdown.js";
import { bindDraft, clearDraft, saveDraft } from "./drafts.js";
import { commandsPlugin } from "./commands.js";
import { composer } from "./composer.js";
import { mentionsPlugin, withMentions } from "./mentions.js";
import { restAt, endAt, openAt, spaceBelow, moreBelow, firstVisible } from "./chat-scroll.js";
import { attachmentsPlugin, attachmentStore, messageAttachments } from "./attachments.js";

const STATES = new Map(); // sessionKey → { messages, busy, controller, files, view: the panel on the page }

const fromHistory = (history) => history.map((m) => ({ ...m, done: true, tools: (m.tools || []).map(toolText) }));

function stateFor(key, history) {
  if (!STATES.has(key)) STATES.set(key, { messages: [], busy: false, controller: null, files: attachmentStore(), view: null });
  const st = STATES.get(key);
  if (history && !st.busy) st.messages = fromHistory(history); // busy: what is coming in is not saved yet
  return st;
}

/** The chat got its own key (a scratch is created by its first message). */
export function renameChat(from, to) {
  const st = STATES.get(from);
  if (!st) return;
  STATES.delete(from);
  STATES.set(to, st);
}

const valueOf = (x, ...args) => (typeof x === "function" ? x(...args) : x);

/**
 * opts: {
 *   endpoint, sessionKey, intro, placeholder, suggestions[], prefill,
 *   history[]        — the saved messages
 *   prepare(text)    — awaited before a message or a file is sent (text: "" for a file)
 *   linkBase         — where relative links in a message point: a path, or (message) → path
 *   disabled         — read-only (e.g. confirmed plan) with this message
 *   onDone()         — after each agent turn
 *   onReady(api)     — { ask(text), busy(), show(history), redraw(), focus() } for the page
 *   decorate(m, el)  — may change a message's element; returns an element to put after it, or null
 *   onOpen()         — once, when the panel is on the page; returns true when it has scrolled itself
 *   commands[]       — slash commands (lib/commands.js); they are run here and never sent
 *   compact          — the smaller size, next to other content
 *   attachments      — route for files and links; none: no Attach button
 *   mentions         — search route for the @ picker; none: no picker, no links
 *   mentionParams    — (command) → more of its query (lib/mentions.js); command: the name of the one being typed, or null
 *   draftKey         — autosave unsent text under this key (lib/drafts.js)
 * }
 * endpoint, attachments and draftKey can be functions: a new chat gets its address with
 * the first message.
 */
export function chatPanel(opts) {
  const state = stateFor(opts.sessionKey, opts.history);
  const fileRoute = () => valueOf(opts.attachments);
  let files = null;
  let commands = null; // the plugin
  const list = h("div", { class: "messages", "aria-live": "polite" });
  const more = h("button", { class: "btn small", type: "button", hidden: true, onclick: () => toEnd() }, "↓ More below");
  const box = composer({
    placeholder: opts.placeholder || "Ask a question… (Enter to send, Shift+Enter for a new line)",
    disabled: !!opts.disabled,
    onSubmit: (text, extra) => {
      const found = commands && commands.current();
      if (found) return runCommand(found, text);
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

  // Only the latest agent message, not yet answered, keeps its option/question buttons clickable
  const render = (m) => {
    const last = state.messages[state.messages.length - 1];
    return messageEl(m, { linkBase: valueOf(opts.linkBase, m), fileRoute, mentions: !!opts.mentions, onChoose: (text) => ask(text), interactive: !opts.disabled && m === last && !state.busy });
  };

  const els = new Map(); // message → its element
  const draw = (m) => {
    const el = render(m);
    els.set(m, el);
    return [el, opts.decorate && opts.decorate(m, el)];
  };

  const drawAll = () => {
    els.clear();
    list.replaceChildren(
      ...(state.messages.length
        ? state.messages.flatMap(draw).filter(Boolean)
        : [
            h("p", { class: "muted" }, opts.intro),
            h("div", { class: "suggestions" }, (opts.suggestions || []).map((q) => h("button", { class: "btn", type: "button", onclick: () => ask(q) }, q))),
          ]),
      space
    );
  };

  // --- Scrolling: the list moves when a message is sent or the chat opens, never while an answer is read ---

  const space = h("div", { "aria-hidden": "true" }); // below the last message: room for the question to reach the top
  let asked = null; // the question sent from this panel; the space is there for it

  /** An element's place in the list's content. */
  const boxOf = (el) => {
    const r = el.getBoundingClientRect();
    return { top: r.top - list.getBoundingClientRect().top - list.clientTop + list.scrollTop, height: r.height };
  };
  /** The same message after the chat was loaded again: messages are new objects then. */
  const current = (m) => (!m || els.has(m) ? m : state.messages.find((x) => x.id && x.id === m.id) || null);
  const contentEnd = () => boxOf(space).top;

  function showMore() {
    // "+ Mark" is only seen on hover, so it is not text to scroll to
    const last = [...list.children].filter((el) => el !== space && !el.classList.contains("mark-add")).pop();
    const box = last && boxOf(last);
    more.hidden = !box || !moreBelow(box.top + box.height, list.scrollTop, list.clientHeight);
  }

  /** The space follows the answer and the size of the list. */
  function fit() {
    asked = current(asked);
    const rest = asked && list.clientHeight ? restAt(boxOf(els.get(asked)), list.clientHeight) : null;
    space.style.height = `${rest === null ? 0 : spaceBelow(rest, contentEnd(), list.clientHeight)}px`;
    showMore();
  }

  /** Change the messages, and leave what the user sees (and the keyboard focus) where it is. */
  function keep(change) {
    const { scrollTop } = list;
    const shown = [...els];
    const first = shown[firstVisible(shown.map(([, el]) => boxOf(el)), scrollTop)];
    const focused = shown.find(([, el]) => el === document.activeElement);
    // Tool lines are added above the text of an answer: once they are out of view, its text stays put
    const textOf = (el) => el.querySelector(":scope > .msg-text");
    const inText = !!first && !!textOf(first[1]) && boxOf(textOf(first[1])).top <= scrollTop;
    const top = () => {
      const el = els.get(current(first[0]));
      return el ? boxOf((inText && textOf(el)) || el).top : null;
    };
    const before = first ? top() : null;
    change();
    fit();
    const after = first ? top() : null;
    list.scrollTop = after === null ? scrollTop : scrollTop + after - before;
    const again = focused && els.get(current(focused[0]));
    if (again && again !== document.activeElement) focusMessage(again);
    showMore();
  }

  function focusMessage(el) {
    el.tabIndex = -1;
    el.focus({ preventScroll: true });
  }

  /** A question was sent: it goes to the top. */
  function toQuestion(m) {
    asked = m;
    fit();
    if (list.clientHeight) list.scrollTop = restAt(boxOf(els.get(m)), list.clientHeight); // else: when the panel opens
    showMore();
  }

  function toEnd() {
    list.scrollTop = endAt(contentEnd(), list.clientHeight);
    const last = els.get(state.messages[state.messages.length - 1]);
    if (last) focusMessage(last); // the button goes away
    showMore();
  }

  function open() {
    if (asked) return toQuestion(asked);
    const question = state.messages.filter((m) => m.role === "user").pop();
    list.scrollTop = openAt(question ? boxOf(els.get(question)) : null, contentEnd(), list.clientHeight);
    showMore();
  }

  list.addEventListener("scroll", showMore, { passive: true });
  list.addEventListener("load", fit, true); // an image came in
  new ResizeObserver(fit).observe(list);

  const setSend = () => (send.disabled = state.busy || !!opts.disabled || !!(files && files.busy()));
  const setBusy = () => {
    setSend();
    stop.hidden = !state.busy;
  };
  const update = (m) => {
    const old = els.get(m);
    if (!old) return;
    keep(() => {
      const [el] = draw(m); // what follows it is drawn again when the turn ends
      old.replaceWith(el);
    });
  };
  /** The same messages, with other decorations: stay where the user is, and don't read them out again. */
  const redraw = () => {
    list.setAttribute("aria-live", "off");
    keep(drawAll);
    setTimeout(() => list.setAttribute("aria-live", "polite"), 100);
  };
  // An answer started by an earlier panel of this chat goes on in this one
  state.view = { drawAll: () => keep(drawAll), sent: (m) => (drawAll(), toQuestion(m)), update, setBusy, done: () => opts.onDone && opts.onDone() };

  /** Run a command of the message. What else is in the box stays there, unless the command has taken it elsewhere. */
  async function runCommand({ command, arg, rest }, text) {
    let taken = false;
    try {
      taken = await command.run(arg, rest.text);
    } catch (e) {
      return toast(e.message); // the text stays, to be corrected
    }
    if (box.value() !== text) return;
    const left = taken === true ? { text: "", caret: 0 } : rest;
    box.input.value = left.text;
    const caret = () => box.value() === left.text && box.input.setSelectionRange(left.caret, left.caret);
    caret();
    // The command opened a dialog: the browser forgets the caret when that gives the focus back
    if (document.activeElement !== box.input) box.input.addEventListener("focus", () => setTimeout(caret), { once: true });
    box.input.dispatchEvent(new Event("input", { bubbles: true })); // the plugins and the autosave see what is left
    if (!opts.draftKey) return;
    // At once: the command may be leaving the page
    if (left.text.trim()) saveDraft(valueOf(opts.draftKey), left.text);
    else clearDraft(valueOf(opts.draftKey));
  }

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
    const sent = state.messages[state.messages.length - 2];
    state.busy = true;
    state.view.sent(sent);
    state.view.setBusy();
    state.controller = new AbortController();
    try {
      if (opts.prepare) await opts.prepare(text);
      await stream(
        valueOf(opts.endpoint),
        { ...extra, message: text },
        (event, data) => {
          if (!accepted) {
            accepted = true;
            // The server has the message now. After a click on a button, other text may still be in the box
            if (opts.draftKey && !box.value().trim()) clearDraft(valueOf(opts.draftKey));
          }
          if (event === "saved") {
            // As saved: with its id, its project and complete mentions
            const { tools, ...message } = data.message;
            const m = message.role === "user" ? sent : reply;
            Object.assign(m, message);
            state.view.update(m);
          } else if (event === "note") {
            // Before the user's message is saved: it belongs above it
            state.messages.splice(state.messages.indexOf(sent.id ? reply : sent), 0, { ...data.message, done: true });
            state.view.drawAll();
          } else if (event === "text") {
            reply.text += (reply.text ? "\n\n" : "") + data.text;
            state.view.update(reply);
          } else if (event === "tool") {
            reply.tools.push(toolText(data));
            state.view.update(reply);
          } else if (event === "result") {
            reply.costUsd = data.costUsd;
            reply.durationMs = data.durationMs;
            if (data.isError && !reply.text) reply.error = "The agent reported an error.";
          } else if (event === "error") {
            reply.error = data.message;
            state.view.update(reply);
          }
        },
        state.controller.signal
      );
    } catch (e) {
      if (e.name === "AbortError") reply.stopped = true;
      else reply.error = e.message;
    } finally {
      reply.done = true;
      state.busy = false; // before the final redraw, so the reply's buttons are clickable
      state.controller = null;
      state.view.setBusy();
      state.view.update(reply);
      state.view.done();
    }
    return accepted;
  }

  if (opts.attachments && !opts.disabled) {
    const route = async () => {
      if (opts.prepare) await opts.prepare("");
      return fileRoute();
    };
    files = attachmentsPlugin(box, { store: state.files, route, onChange: setSend });
    box.addPlugin(files);
  }

  if (opts.commands && !opts.disabled) commands = commandsPlugin(box, { commands: opts.commands });
  if (opts.mentions && !opts.disabled) {
    const typing = () => (commands && commands.current() ? commands.current().command.name : null);
    box.addPlugin(mentionsPlugin(box, { route: opts.mentions, params: opts.mentionParams && (() => opts.mentionParams(typing())) }));
  }
  if (commands) box.addPlugin(commands); // after the mentions: their open list gets the keys first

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

  drawAll();
  setBusy();
  // Once the panel is on the page: open at the last question, ready to type
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      if (opts.onOpen && opts.onOpen()) return showMore();
      open();
      if (!opts.disabled && (document.activeElement === document.body || !document.activeElement)) box.focus();
    })
  );
  if (opts.prefill) box.input.value = opts.prefill;
  if (opts.draftKey && !opts.disabled) bindDraft(box.input, valueOf(opts.draftKey), { hintAfter: form });
  if (opts.onReady) {
    opts.onReady({
      ask,
      busy: () => state.busy,
      show(history) {
        if (state.busy) return;
        keep(() => {
          state.messages = fromHistory(history);
          drawAll();
        });
      },
      redraw,
      focus: () => box.focus(),
    });
  }

  return h("div", { class: "chat" + (opts.compact ? " compact" : "") }, list, h("div", { class: "more-below" }, more), opts.disabled ? h("p", { class: "muted chat-closed" }, opts.disabled) : form);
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

/** Where a workitem or doc in a message links to: its own project, or the one the message was sent from. */
export const refHref = (m) => (project, hash) => {
  const id = project || m.project;
  return !id ? null : id === PROJECT_ID ? hash : projectUrl(id, hash);
};

function messageEl(m, { linkBase, fileRoute, mentions, onChoose, interactive }) {
  if (m.role === "note") return h("p", { class: "msg-note muted small" }, m.text);
  // Saved chats say which project a message belongs to; planning and KB Lab are always in this one
  const md = { linkBase, ...(m.project !== undefined ? { refHref: refHref(m) } : {}) };
  if (m.role === "user") {
    return h(
      "div",
      { class: "msg user" },
      h("div", { class: "who" }, h("span", {}, "You"), m.text ? copyIconButton(() => m.text, "Copy message") : null),
      h("div", { class: "user-text" }, mentions ? withMentions(m.text, m.project) : m.text),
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
    m.text ? renderWithBlocks(m.text, md, onChoose, interactive && m.done) : null,
    m.error ? h("p", { class: "error" }, m.error) : null,
    m.stopped ? h("p", { class: "muted" }, "Stopped") : null
  );
}

function renderWithBlocks(text, md, onChoose, interactive) {
  const parts = [];
  let last = 0;
  for (const match of text.matchAll(BLOCK_RE)) {
    if (match.index > last) parts.push(h("div", { class: "md", html: renderMarkdown(text.slice(last, match.index), md) }));
    let data = null;
    try {
      data = JSON.parse(match[2]);
    } catch {}
    parts.push(data ? blockEl(match[1], data, onChoose, interactive) : h("div", { class: "md", html: renderMarkdown(match[0], md) }));
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push(h("div", { class: "md", html: renderMarkdown(text.slice(last), md) }));
  return h("div", { class: "msg-text" }, parts);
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
