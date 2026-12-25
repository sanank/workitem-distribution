// Marks in a scratch: the lines and "+ Mark" controls between the messages, and the outline
// of topics with their summaries. The rules are the server's: connect/server/marks.js.

import { h, icon, copyIconButton } from "./dom.js";
import { renderMarkdown } from "./markdown.js";
import { refHref } from "./chatpanel.js";

const num = (id) => Number(String(id).slice(1)); // "m12" → 12
const plural = (n, what) => `${n} ${what}${n === 1 ? "" : "s"}`;
const clock = (iso) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const LABEL_RULES = { maxlength: "60", autocomplete: "off" };

/**
 * @param {{ data: () => object | null, call: (method: string, path: string, body?: object) => Promise<boolean>, plan: (label: string) => void, root: () => HTMLElement }} page
 *   data: the open scratch ({ messages, marks }); call: change it on the server and draw it
 *   again (false when refused); plan: what /plan with this label does; root: the element that holds the messages
 */
export function marksView({ data, call, plan, root }) {
  const marks = () => (data() ? data().marks : null);
  const label = (topic) => (topic ? (marks().topics.find((t) => t.id === topic) || {}).label : null);
  const at = (mid) => root().querySelector(`[data-mid="${mid}"]`);
  const focusOn = (selector) => {
    const el = root().querySelector(selector) || root().querySelector("textarea");
    if (el) el.focus({ preventScroll: true });
  };

  /** Copy a reference to a topic, to paste in another chat or a plan, and take it to a plan. */
  const topicActions = (id) => [
    copyIconButton(() => `@scratch:${data().id}#${id}`, `Copy a reference to ${label(id)}`),
    h("button", { class: "icon-btn", type: "button", "data-act": "plan", title: `Plan ${label(id)}`, "aria-label": `Plan ${label(id)}`, onclick: () => plan(label(id)) }, icon("plan", { size: 14 })),
  ];

  /** One field in place of a control. save(text) resolves to false when it was refused. */
  function field({ value = "", placeholder, name, save, close }) {
    const listId = `topics-${Math.random().toString(36).slice(2, 8)}`;
    const input = h("input", { type: "text", value, placeholder, "aria-label": name, list: listId, ...LABEL_RULES });
    const form = h(
      "form",
      {
        class: "mark-form",
        onsubmit: async (e) => {
          e.preventDefault();
          if ((await save(input.value.trim())) === false) input.focus();
        },
      },
      input,
      h("datalist", { id: listId }, (marks() ? marks().topics : []).map((t) => h("option", { value: t.label }))),
      h("button", { class: "btn small", type: "submit" }, "Save"),
      h("button", { class: "btn small", type: "button", onclick: close }, "Cancel")
    );
    form.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      close();
    });
    return form;
  }

  /** Swap a control for a field, and back on Esc or Cancel. */
  function edit(control, opts) {
    const form = field({
      ...opts,
      close: () => {
        form.replaceWith(control);
        (control.matches("button") ? control : control.querySelector("button")).focus();
      },
    });
    control.replaceWith(form);
    const input = form.querySelector("input");
    input.focus();
    input.select();
  }

  // --- Between the messages ---

  function addControl(m) {
    const btn = h("button", { class: "btn small", type: "button", "aria-label": "Mark the messages above" }, "+ Mark");
    const wrap = h("div", { class: "mark-add" }, btn);
    btn.addEventListener("click", () =>
      edit(btn, {
        placeholder: "Label, or ↵ to skip",
        name: "Label for the messages above; leave it empty to skip them",
        save: async (text) => (await call("POST", "/marks", { after: m.id, label: text })) && focusOn(`[data-after="${m.id}"] [data-act="label"]`),
      })
    );
    return wrap;
  }

  /** Where a line can go: after the answers between its neighbours, or after a last question without one. */
  function places(section) {
    const all = marks().sections;
    const i = all.indexOf(section);
    const from = i > 0 ? num(all[i - 1].to) : 0;
    const to = all[i + 1] ? num(all[i + 1].to) : Infinity;
    const list = data().messages.filter((m) => m.id);
    return list.filter((m, n) => (m.role === "agent" || n === list.length - 1) && num(m.id) > from && num(m.id) < to).map((m) => m.id);
  }

  const move = async (s, after) => after !== s.to && (await call("POST", `/marks/${s.line}`, { after })) && focusOn(`[data-line="${s.line}"] [data-act="move"]`);

  function lineEl(s) {
    const text = s.topic ? `${label(s.topic)} · ${plural(s.count, "message")}` : `Skipped · ${clock(s.at)}`;
    const name = s.topic ? `mark ${label(s.topic)}` : "skip mark";
    const labelBtn = h("button", { class: "mark-label", type: "button", "data-act": "label", title: "Change the label", "aria-label": `${text}. Change the label` }, text);
    labelBtn.addEventListener("click", () =>
      edit(labelBtn, {
        value: label(s.topic) || "",
        placeholder: "Label, or ↵ to skip",
        name: "Label for this section; leave it empty to skip it",
        save: async (t) => (await call("POST", `/marks/${s.line}`, { label: t })) && focusOn(`[data-line="${s.line}"] [data-act="label"]`),
      })
    );
    const handle = h("button", { class: "icon-btn mark-move", type: "button", "data-act": "move", title: "Drag, or use ↑ and ↓", "aria-label": `Move ${name} with the up and down arrow keys` }, icon("move", { size: 14 }));
    handle.addEventListener("keydown", (e) => {
      const step = { ArrowUp: -1, ArrowDown: 1 }[e.key];
      if (!step) return;
      e.preventDefault();
      const list = places(s);
      const to = list[list.indexOf(s.to) + step];
      if (to) move(s, to);
    });
    handle.addEventListener("pointerdown", (e) => e.button === 0 && drag(e, handle, s));
    return h(
      "div",
      { class: "mark-line" + (s.topic ? "" : " skip"), role: "group", "aria-label": `End of section: ${text}`, "data-line": s.line, "data-after": s.to },
      handle,
      labelBtn,
      s.topic ? topicActions(s.topic) : null,
      h("button", { class: "icon-btn", type: "button", title: "Remove this mark", "aria-label": `Remove ${name}`, onclick: async () => (await call("DELETE", `/marks/${s.line}`)) && focusOn(`[data-after-add="${s.to}"] button`) }, icon("close", { size: 14 }))
    );
  }

  /** Drag a line by its handle: the nearest allowed place is shown, and used on release. */
  function drag(e, handle, s) {
    e.preventDefault();
    handle.focus();
    handle.setPointerCapture(e.pointerId);
    const list = root().querySelector(".messages");
    const spots = places(s).map((id) => ({ id, el: at(id) })).filter((x) => x.el);
    let to = s.to;
    const show = (id) => spots.forEach((x) => x.el.classList.toggle("drop-here", x.id === id && id !== s.to));
    const onMove = (ev) => {
      const box = list.getBoundingClientRect();
      if (ev.clientY < box.top + 40) list.scrollBy(0, -14);
      else if (ev.clientY > box.bottom - 40) list.scrollBy(0, 14);
      const gap = (x) => Math.abs(x.el.getBoundingClientRect().bottom - ev.clientY);
      to = spots.reduce((a, b) => (gap(b) < gap(a) ? b : a)).id;
      show(to);
    };
    const end = (ev) => {
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
      show(null);
      if (ev.type === "pointerup") move(s, to);
    };
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  }

  /** For the chat panel: what comes after a message (a line, a "+ Mark" control or nothing). */
  function decorate(m, el) {
    if (!m.id) return null;
    el.dataset.mid = m.id;
    const v = marks();
    if (!v) return null;
    const s = v.sections.find((x) => num(m.id) >= num(x.from) && num(m.id) <= num(x.to));
    el.classList.toggle("skipped", !!s && !s.topic);
    if (s && s.to === m.id) return lineEl(s);
    if (m.role !== "agent") return null;
    const add = addControl(m);
    add.dataset.afterAdd = m.id;
    return add;
  }

  // --- Outline ---

  /** Scroll to a message, and put the focus there for the keyboard. */
  function jump(mid) {
    const el = at(mid);
    if (!el) return;
    const list = root().querySelector(".messages"); // only the list: the page itself stays put
    list.scrollTop += el.getBoundingClientRect().top - list.getBoundingClientRect().top;
    el.tabIndex = -1;
    el.focus({ preventScroll: true });
    el.classList.remove("flash");
    void el.offsetWidth; // restart the animation
    el.classList.add("flash");
  }

  const jumpToTopic = (topic) => {
    const s = marks() && marks().sections.find((x) => x.topic === topic);
    if (s) jump(s.from);
  };

  const STATE = { current: () => "up to date", newer: (s) => plural(s.newer, "newer message"), changed: () => "the topic has changed since" };
  const openSummaries = new Set(); // topic ids, so a redraw keeps them open
  const writing = new Set(); // summaries asked for here

  function summaryEl(t) {
    const busy = t.summarising || writing.has(t.id);
    const btn = (text) =>
      h(
        "button",
        {
          class: "btn small",
          type: "button",
          disabled: busy,
          title: "Costs one agent call",
          "aria-label": `${text} the summary of ${t.label}`,
          "data-act": `summary-${t.id}`,
          onclick: async () => {
            writing.add(t.id);
            openSummaries.add(t.id);
            drawOutline();
            try {
              await call("POST", `/topics/${t.id}/summary`);
            } finally {
              writing.delete(t.id);
              drawOutline();
            }
          },
        },
        busy ? "Summarising…" : text
      );
    if (!t.summary) return btn("Summarise");
    const details = h(
      "details",
      { open: openSummaries.has(t.id) },
      h("summary", {}, "Summary · ", h("span", { class: t.summary.state === "current" ? "muted" : "summary-old" }, STATE[t.summary.state](t.summary))),
      h("div", { class: "md", html: renderMarkdown(t.summary.text, { linkBase: null, copy: false, refHref: refHref({ project: null }) }) })
    );
    details.addEventListener("toggle", () => (details.open ? openSummaries.add(t.id) : openSummaries.delete(t.id)));
    return [details, t.summary.state === "current" && !busy ? null : btn("Refresh")];
  }

  const outline = h("div", {});
  function drawOutline() {
    const v = marks();
    if (!v || !v.sections.length) {
      outline.replaceChildren(h("p", { class: "muted small" }, "No topics yet. Type ", h("code", {}, "/mark login"), " to name what was said so far, or use “+ Mark” after an answer."));
      return;
    }
    const topic = (t) => {
      const own = v.sections.filter((s) => s.topic === t.id);
      const head = h(
        "span",
        { class: "topic-head" },
        h("button", { class: "topic-name", type: "button", title: "Go to this topic", onclick: () => jump(own[0].from) }, h("strong", {}, t.label), h("span", { class: "muted small" }, plural(t.count, "message"))),
        topicActions(t.id),
        h("button", { class: "icon-btn", type: "button", "data-act": "rename", title: "Rename", "aria-label": `Rename topic ${t.label}`, onclick: () => edit(head, { value: t.label, name: "New name of the topic", save: async (text) => (await call("POST", `/topics/${t.id}`, { label: text })) && focusOn(`[data-topic="${t.id}"] [data-act="rename"]`) }) }, icon("edit", { size: 14 }))
      );
      return h(
        "li",
        { "data-topic": t.id },
        head,
        own.length > 1 ? h("span", { class: "topic-sections small" }, own.map((s, i) => h("button", { type: "button", onclick: () => jump(s.from) }, `Part ${i + 1} (${s.count})`))) : null,
        summaryEl(t)
      );
    };
    outline.replaceChildren(
      ...[
        v.topics.length ? h("ul", {}, v.topics.map(topic)) : null,
        v.open.count
          ? h("button", { class: "topic-name open-part", type: "button", onclick: () => jump(v.open.from) }, h("span", {}, "Not marked yet"), h("span", { class: "muted small" }, plural(v.open.count, "message")))
          : h("p", { class: "muted small" }, "Everything is marked."),
      ].filter(Boolean)
    );
  }

  return { decorate, outline, drawOutline, jumpToTopic };
}
