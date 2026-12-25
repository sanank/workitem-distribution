// Slash commands in the message box: the composer plugin with the list and the faded hint.
// chatpanel.js runs a command instead of sending it; it never reaches the agent.

import { h } from "./dom.js";
import { caretRect, picker } from "./picker.js";
import { commandAt, followCommand, parseCommand } from "./command-text.js";

/**
 * Composer plugin. A command at the start of a message is run by Enter, typed or picked. Within
 * a message it has to be picked from the list; it stays picked until Esc, or an edit of the text around it.
 * @param {{ el: HTMLElement, input: HTMLTextAreaElement, submit: () => void }} box  the composer
 * @param {{ commands: object[] }} opts  the page's commands:
 *   { name, description, icon,
 *     hint            — faded text after the command, e.g. "label, or ↵ to skip"
 *     options(arg)    — optional, async: what can follow, [{ icon, content: Node[], value }]; picking one runs the command
 *     run(arg, rest)  — async; rest: the message without the command. Returns true when it has taken that text
 *                       elsewhere. Throws with a message for the user, whose text then stays as typed }
 * The plugin also has current(): the command that Enter runs now, or null:
 *   { command, arg, rest: { text, caret }, start, end, within: picked within a message }
 */
export function commandsPlugin(box, { commands }) {
  const { input } = box;
  const names = commands.map((c) => c.name);
  const list = picker(box, "Commands");
  const ghost = h("span", { class: "command-hint", "aria-hidden": "true", hidden: true });
  const line = h("p", { class: "command-line muted small", "aria-hidden": "true", hidden: true });
  const spoken = h("span", { class: "sr-only", role: "status" });
  input.after(line); // right below the text, also when the toolbar is out of view
  box.el.append(ghost, spoken);
  let picked = null; // within a message: { command, name, before, after } (followCommand)
  let plain = false; // the command at the start was picked before existing text, and let go: it is text now
  let dismissed = -1; // Esc: the list stays closed for the command that starts here
  let shownAt = 0;
  let seq = 0;

  function current() {
    const text = input.value;
    const own = picked && followCommand(text, picked);
    if (own) return { command: picked.command, ...own, start: picked.before.length, end: text.length - picked.after.length, within: true };
    if (plain && text.startsWith("/")) return null;
    const found = parseCommand(text, commands);
    return found && { ...found, rest: { text: "", caret: 0 }, start: 0, end: text.length, within: false };
  }

  function letGo() {
    if (picked && !picked.before) plain = true;
    picked = null;
  }

  /** The faded hint at the caret, and the line that says what Enter and Esc do. */
  function tell(run) {
    const hint = run && !run.arg && input.selectionStart === run.end ? run.command.hint || "" : "";
    const keys = run && run.within ? `Enter runs /${run.command.name} · Esc keeps it as text` : "";
    line.hidden = !keys;
    line.textContent = keys;
    const all = [hint, keys].filter(Boolean).join(". ");
    if (spoken.textContent !== all) spoken.textContent = all;
    ghost.hidden = !hint || !/^(\n|$)/.test(input.value.slice(run.end)); // no room before other text
    if (ghost.hidden) return;
    ghost.textContent = hint;
    const c = caretRect(input, run.end);
    const r = box.el.getBoundingClientRect();
    ghost.style.left = `${c.left - r.left + (/\s$/.test(input.value.slice(0, run.end)) ? 0 : 6)}px`;
    ghost.style.top = `${c.top - r.top}px`;
  }

  function write(start, end, text) {
    input.value = input.value.slice(0, start) + text + input.value.slice(end);
    input.setSelectionRange(start + text.length, start + text.length);
    input.dispatchEvent(new Event("input", { bubbles: true })); // autosave, and what comes next
  }

  function pickCommand(command, { start, end }) {
    const before = input.value.slice(0, start);
    let after = input.value.slice(end);
    if (after && !/^\s/.test(after)) {
      after = ` ${after}`; // room for the argument
      input.value = before + input.value.slice(start, end) + after;
    }
    plain = false;
    picked = before || after ? { command, name: command.name, before, after } : null;
    write(start, end, `/${command.name} `);
  }

  function show(group, start) {
    shownAt = start;
    list.show([group], start);
  }

  async function refresh() {
    const now = ++seq;
    const text = input.value;
    const caret = input.selectionStart === input.selectionEnd ? input.selectionStart : -1;
    if (picked && !followCommand(text, picked)) letGo();
    if (!text.startsWith("/")) plain = false;
    if (text[dismissed] !== "/") dismissed = -1;
    const run = current();
    tell(run);

    const typed = caret < 0 ? null : commandAt(text, caret, names);
    if (typed && (!run || typed.start === run.start)) {
      if (dismissed === typed.start || (run && !run.command.options)) return list.hide(); // complete: Enter runs it
      const item = (c) => ({ icon: c.icon, content: [h("strong", {}, `/${c.name}`), h("span", { class: "mention-title muted" }, c.description)], pick: () => pickCommand(c, typed) });
      return show({ label: "Commands", items: commands.filter((c) => c.name.startsWith(typed.typed)).map(item) }, typed.start);
    }
    // "@…" is the mention picker's
    if (!run || caret !== run.end || dismissed === run.start || !run.command.options || run.arg.startsWith("@")) return list.hide();
    let options = [];
    try {
      options = await run.command.options(run.arg);
    } catch {} // server away: no list
    if (now !== seq) return; // typed on meanwhile
    const pick = (o) => () => {
      write(run.start, run.end, `/${run.command.name} ${o.value}`);
      seq++; // no list for what was just picked
      list.hide();
      box.submit();
    };
    show({ label: run.command.description, items: options.map((o) => ({ ...o, pick: pick(o) })) }, run.start);
  }

  input.addEventListener("click", refresh);
  input.addEventListener("keyup", (e) => ["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key) && refresh());
  input.addEventListener("focus", () => tell(current())); // the text can be changed from outside
  input.addEventListener("blur", () => (seq++, list.hide()));
  input.addEventListener("scroll", () => list.isOpen() && list.place(shownAt));

  return {
    current,
    onInput: refresh,
    onKeydown(e) {
      if (e.isComposing || e.defaultPrevented) return; // the mention list was open
      const run = e.key === "Escape" ? current() : null;
      if (run && run.within) {
        dismissed = run.start;
        letGo();
        refresh();
        return e.preventDefault();
      }
      if (!list.isOpen()) return;
      const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (step) list.move(step);
      else if (e.key === "Escape") {
        dismissed = shownAt;
        list.hide();
      } else if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey) list.pick();
      else return;
      e.preventDefault();
    },
    clear() {
      const was = plain;
      seq++;
      picked = null;
      plain = false;
      dismissed = -1;
      list.hide();
      tell(null);
      return () => (plain = was);
    },
  };
}
