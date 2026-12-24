// The list that opens at the caret of a message box: @ mentions (mentions.js) and slash
// commands (commands.js). The focus stays in the textarea; the list follows its keys.

import { h, icon } from "./dom.js";

let count = 0;

/**
 * @param {{ el: HTMLElement, input: HTMLTextAreaElement }} box  the composer
 * @param {string} label  accessible name
 */
export function picker(box, label) {
  const { input } = box;
  const id = `picker-${++count}`;
  const el = h("div", { class: "mention-list", id, role: "listbox", "aria-label": label, hidden: true });
  el.addEventListener("mousedown", (e) => e.preventDefault()); // keep the focus (and caret) in the textarea
  box.el.append(el);
  for (const [k, v] of Object.entries({ "aria-autocomplete": "list", "aria-haspopup": "listbox", "aria-expanded": "false" })) input.setAttribute(k, v);

  let options = []; // [{ el, pick }]
  let active = 0;

  function select(n) {
    if (options[active]) options[active].el.setAttribute("aria-selected", "false");
    active = (n + options.length) % options.length;
    const o = options[active].el;
    o.setAttribute("aria-selected", "true");
    o.scrollIntoView({ block: "nearest" });
    input.setAttribute("aria-activedescendant", o.id);
  }

  /** Next to the character at `index`: above it when there is more room there. */
  function place(index) {
    const c = caretRect(input, index);
    const below = innerHeight - c.bottom - 12;
    const above = c.top - 12;
    const up = below < 280 && above > below;
    el.style.maxHeight = `${Math.min(320, up ? above : below)}px`;
    el.style.left = `${Math.max(8, Math.min(c.left, innerWidth - el.offsetWidth - 8))}px`;
    el.style.top = up ? "auto" : `${c.bottom + 4}px`;
    el.style.bottom = up ? `${innerHeight - c.top + 4}px` : "auto";
  }

  const api = {
    isOpen: () => !el.hidden,
    /** groups: [{ label, items: [{ icon, content: Node[], pick() }] }]; empty ones are left out. Returns the number of options. */
    show(groups, index) {
      options = [];
      const option = (item) => {
        const n = options.length;
        const o = h("div", { class: "mention-option", role: "option", id: `${id}-${n}`, "aria-selected": "false", onclick: item.pick, onmousemove: () => active !== n && select(n) }, icon(item.icon, { size: 15 }), item.content);
        options.push({ el: o, pick: item.pick });
        return o;
      };
      el.replaceChildren(
        ...groups
          .filter((g) => g.items.length)
          .map((g) => h("div", { role: "group", "aria-label": g.label }, h("div", { class: "mention-group", "aria-hidden": "true" }, g.label), g.items.map(option)))
      );
      if (!options.length) {
        api.hide();
        return 0;
      }
      el.hidden = false;
      input.setAttribute("aria-controls", id);
      input.setAttribute("aria-expanded", "true");
      select(0);
      place(index);
      return options.length;
    },
    hide() {
      options = [];
      if (el.hidden) return; // the other list may be the open one
      el.hidden = true;
      input.setAttribute("aria-expanded", "false");
      input.removeAttribute("aria-activedescendant");
    },
    place,
    move: (step) => select(active + step),
    pick: () => options[active].pick(),
  };
  return api;
}

/** Where a character of a textarea is on screen, measured in a copy with the same layout. */
export function caretRect(input, index) {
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
