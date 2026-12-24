// Slash commands in the message box: the composer plugin with the list and the faded hint.
// chatpanel.js runs a command instead of sending it; it never reaches the agent.

import { h } from "./dom.js";
import { caretRect, picker } from "./picker.js";
import { parseCommand } from "./command-text.js";

/**
 * Composer plugin.
 * @param {{ el: HTMLElement, input: HTMLTextAreaElement, submit: () => void }} box  the composer
 * @param {{ commands: object[] }} opts  the page's commands:
 *   { name, description, icon,
 *     hint            — faded text after the command, e.g. "label, or ↵ to skip"
 *     options(arg)    — optional, async: what can follow, [{ icon, content: Node[], value }]; picking one runs the command
 *     run(arg)        — async; throws with a message for the user, whose text then stays }
 */
export function commandsPlugin(box, { commands }) {
  const { input } = box;
  const list = picker(box, "Commands");
  const ghost = h("span", { class: "command-hint", "aria-hidden": "true", hidden: true });
  const spoken = h("span", { class: "sr-only", role: "status" });
  box.el.append(ghost, spoken);
  let dismissed = false; // Esc: stay closed until the command is gone
  let seq = 0;

  function hint(text) {
    ghost.hidden = !text;
    if (spoken.textContent !== text) spoken.textContent = text;
    if (!text) return;
    ghost.textContent = text;
    const c = caretRect(input, input.value.length);
    const r = box.el.getBoundingClientRect();
    ghost.style.left = `${c.left - r.left + (/\s$/.test(input.value) ? 0 : 6)}px`;
    ghost.style.top = `${c.top - r.top}px`;
  }

  function write(text) {
    input.value = text;
    input.setSelectionRange(text.length, text.length);
    input.dispatchEvent(new Event("input", { bubbles: true })); // autosave, and what comes next
  }

  async function refresh() {
    const now = ++seq;
    const text = input.value;
    if (!text.startsWith("/")) dismissed = false;
    const found = parseCommand(text, commands);
    const atEnd = input.selectionStart === text.length;
    hint(found && !found.arg && atEnd ? found.command.hint : "");
    if (dismissed || !atEnd) return list.hide();

    const typed = /^\/([a-z]*)$/.exec(text);
    if (typed) {
      if (found && !found.command.options) return list.hide(); // complete: Enter runs it
      const item = (c) => ({ icon: c.icon, content: [h("strong", {}, `/${c.name}`), h("span", { class: "mention-title muted" }, c.description)], pick: () => write(`/${c.name} `) });
      return void list.show([{ label: "Commands", items: commands.filter((c) => c.name.startsWith(typed[1])).map(item) }], 0);
    }
    // "@…" is the mention picker's
    if (!found || !found.command.options || found.arg.startsWith("@")) return list.hide();
    let options = [];
    try {
      options = await found.command.options(found.arg);
    } catch {} // server away: no list
    if (now !== seq) return; // typed on meanwhile
    const pick = (o) => () => {
      write(`/${found.command.name} ${o.value}`);
      list.hide();
      box.submit();
    };
    list.show([{ label: found.command.description, items: options.map((o) => ({ ...o, pick: pick(o) })) }], 0);
  }

  input.addEventListener("click", refresh);
  input.addEventListener("keyup", (e) => ["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key) && refresh());
  input.addEventListener("blur", () => (seq++, list.hide()));
  input.addEventListener("scroll", () => list.isOpen() && list.place(0));

  return {
    onInput: refresh,
    onKeydown(e) {
      if (!list.isOpen() || e.isComposing) return;
      const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (step) list.move(step);
      else if (e.key === "Escape") {
        dismissed = true;
        list.hide();
      } else if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey) list.pick();
      else return;
      e.preventDefault();
    },
    clear() {
      seq++;
      dismissed = false;
      list.hide();
      hint("");
    },
  };
}
