import { editorUrl } from "./settings.js";
import { copyWithFeedback } from "./copy.js";
import { iconSvg } from "./icons.js";

// Tiny DOM helpers. Text is always inserted as text nodes (never as HTML) unless
// a caller passes { html } with content it has already escaped (markdown.js).

export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "html") el.innerHTML = v;
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  append(el, children);
  return el;
}

export function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

const SVG_NS = "http://www.w3.org/2000/svg";
export function s(tag, attrs, ...children) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v);
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

/**
 * An icon as an element, for h(). Give a label only when nothing around it names it.
 * @param {string} name  key of ICONS (lib/icons.js)
 * @param {{ label?: string, size?: number, cls?: string }} [opts]
 */
export function icon(name, opts) {
  return h("span", { html: iconSvg(name, opts) }).firstElementChild;
}

export function fmtInt(n) {
  return Number(n || 0).toLocaleString();
}

/** 1234567 → "1.2M" */
export function fmtCompact(n) {
  return new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 }).format(n || 0);
}

export function statusBadge(status) {
  return h("span", { class: `status ${status || ""}` }, status || "unknown");
}

export function progressBar(done, total) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  return h(
    "span",
    { title: `${done}/${total} items` },
    h("span", { class: "progress", "aria-hidden": "true" }, h("span", { style: { width: `${pct}%` } })),
    " ",
    h("span", { class: "muted" }, `${done}/${total}`)
  );
}

// --- Actions ---

/**
 * Short message in the page toast. The toast is role="status", so screen readers
 * announce it politely.
 * @param {string} text
 */
export function toast(text) {
  const t = document.getElementById("toast");
  if (!t) return;
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), 2200);
}

/** Button that copies `text` (e.g. a /workitem command) to the clipboard. */
export function copyButton(text, label = "Copy") {
  const btn = h("button", { class: "btn small", type: "button", title: `Copy: ${text}` }, label);
  btn.addEventListener("click", () => copyWithFeedback(btn, text, toast));
  return btn;
}

/**
 * Icon-only copy button, styled like the ones on code blocks (.copy-btn).
 * @param {() => string} getText  read at click time, so it can follow live content
 * @param {string} label  accessible name, e.g. "Copy message"
 */
export function copyIconButton(getText, label) {
  const btn = h("button", {
    class: "copy-btn inline",
    type: "button",
    "aria-label": label,
    title: label,
    html: iconSvg("copy", { cls: "copy-icon" }) + iconSvg("check", { cls: "check-icon" }),
  });
  btn.addEventListener("click", () => copyWithFeedback(btn, getText(), toast));
  return btn;
}

/** A command shown as code with a copy button. */
export function commandChip(cmd) {
  return h("span", { class: "cmd" }, h("code", {}, cmd), copyButton(cmd, "Copy"));
}

/**
 * Link that opens a file in the editor chosen in Settings, or — when the
 * setting is "copy the path" — copies the path (handled by app.js via data-copy-path).
 */
export function fileLink(absPath, text, cls) {
  const url = editorUrl(absPath);
  return url
    ? h("a", { href: url, class: cls, title: absPath }, text)
    : h("a", { href: "#", "data-copy-path": absPath, class: cls, title: `Copy path: ${absPath}` }, text);
}

export function editorLink(absPath, label = "Open in editor") {
  return fileLink(absPath, editorUrl(absPath) ? label : "Copy path", "btn small");
}

/** "C:\a\b\c\d\e" → "…\c\d\e" with the full path on hover. */
export function shortPath(p, keep = 3) {
  const s = String(p || "");
  const sep = s.includes("\\") ? "\\" : "/";
  const parts = s.split(/[\\/]/).filter(Boolean);
  const text = parts.length > keep ? `…${sep}${parts.slice(-keep).join(sep)}` : s;
  return h("span", { class: "path", title: s }, text);
}

/** "3 hours ago" style relative time. */
export function timeAgo(iso) {
  const t = new Date(iso).getTime();
  if (!t) return "—";
  const s = Math.round((Date.now() - t) / 1000);
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  for (const [unit, secs] of [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600], ["minute", 60]]) {
    if (Math.abs(s) >= secs) return rtf.format(-Math.round(s / secs), unit);
  }
  return rtf.format(-s, "second");
}

// --- Tooltip (shared) ---

const tip = () => document.getElementById("tooltip");

export function showTooltip(evt, title, rows) {
  const el = tip();
  el.replaceChildren(
    h("div", { class: "tt-title" }, title),
    ...rows.map(([k, v]) => h("div", { class: "tt-row" }, h("span", {}, k), h("b", {}, v)))
  );
  el.hidden = false;
  const pad = 14;
  const { innerWidth, innerHeight } = window;
  const r = el.getBoundingClientRect();
  let x = evt.clientX + pad;
  let y = evt.clientY + pad;
  if (x + r.width > innerWidth - 8) x = evt.clientX - r.width - pad;
  if (y + r.height > innerHeight - 8) y = evt.clientY - r.height - pad;
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
}

export function hideTooltip() {
  tip().hidden = true;
}
