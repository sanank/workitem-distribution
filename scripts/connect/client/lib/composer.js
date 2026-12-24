// The message input shared by every chat (lib/chatpanel.js) and the new-plan description
// (views/plan.js): a textarea, a chip row and a toolbar that plugins fill in.
//
// A plugin is an object with any of these hooks:
//   toolbar()     → node(s) for the toolbar, asked for once
//   onKeydown(e)  — before Enter sends; call e.preventDefault() to keep the key for yourself
//   onInput()     — the user typed
//   onPaste(e), onDrop(e)
//   payload()     → extra fields for the message body, e.g. { links: [...] }
//   clear()       → the message was sent: empty yourself; return a function that undoes it

import { h } from "./dom.js";

/**
 * @param {{ multiline?: boolean, rows?: number, placeholder?: string, label?: string,
 *           disabled?: boolean, onSubmit?: (text: string, extra: object) => void }} opts
 *   multiline: Enter adds a new line and the form's own button submits. Otherwise Enter
 *   calls onSubmit and Shift+Enter adds a new line.
 * @returns {{ el: HTMLElement, input: HTMLTextAreaElement, chips: HTMLElement, value: () => string,
 *   payload: () => object, clear: () => () => void, focus: () => void, submit: () => void, addPlugin: (p: object) => object }}
 *   input is the real textarea, for autosave (lib/drafts.js). clear() empties it but keeps
 *   its saved draft: only the owner knows when the server has accepted the text. It returns
 *   a function that puts everything back, for a message that wasn't delivered.
 */
export function composer({ multiline = false, rows = 2, placeholder = "", label = "Message", disabled = false, onSubmit } = {}) {
  const plugins = [];
  const input = h("textarea", { rows, placeholder, "aria-label": label, disabled });
  const chips = h("div", { class: "composer-chips" });
  const toolbar = h("div", { class: "composer-toolbar" });
  const el = h("div", { class: "composer" }, input, chips, toolbar);

  const run = (hook, ...args) => plugins.forEach((p) => p[hook] && p[hook](...args));
  const payload = () => Object.assign({}, ...plugins.map((p) => (p.payload && p.payload()) || {}));
  const submit = () => onSubmit && onSubmit(input.value, payload());

  input.addEventListener("keydown", (e) => {
    run("onKeydown", e);
    if (multiline || e.defaultPrevented || e.key !== "Enter" || e.shiftKey) return;
    e.preventDefault();
    submit();
  });
  input.addEventListener("input", () => run("onInput"));
  input.addEventListener("paste", (e) => run("onPaste", e));
  // The browser only fires "drop" where "dragover" was cancelled
  el.addEventListener("dragover", (e) => {
    if (!disabled && plugins.some((p) => p.onDrop)) e.preventDefault();
  });
  el.addEventListener("drop", (e) => {
    if (!disabled) run("onDrop", e);
  });

  const api = {
    el,
    input,
    chips,
    value: () => input.value,
    payload,
    clear: () => {
      const text = input.value;
      const undo = plugins.map((p) => p.clear && p.clear());
      input.value = "";
      return () => {
        if (!input.value) input.value = text; // unless the user is already typing the next one
        undo.forEach((f) => f && f());
      };
    },
    /** Focus with the caret after the text. */
    focus: () => {
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    },
    submit,
    addPlugin(p) {
      plugins.push(p);
      if (p.toolbar) toolbar.append(...[p.toolbar()].flat());
      return api;
    },
  };
  return api;
}
