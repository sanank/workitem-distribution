// Click-to-copy, shared by every copy control in the web view: the buttons the
// markdown renderer puts on code blocks and quotes (handled once in app.js),
// copyButton() in dom.js, and the message actions in chatpanel.js.
// No imports, so tests can load it on its own.

const FEEDBACK_MS = 1500;

/**
 * The text a `.copyable` block copies.
 *   code block → the code's textContent: exactly the fenced source, no newline added
 *   quote      → the quote's innerText (line breaks kept), tidied by quoteText()
 * The copy button sits beside the content, not inside it, and holds no text of its
 * own (its "Copied" label is CSS-generated), so it never ends up in the copied text.
 * @param {Element} block  a `.copyable` wrapper
 * @returns {string}
 */
export function textToCopy(block) {
  const pre = block.querySelector(":scope > pre");
  if (pre) return pre.textContent;
  const quote = block.querySelector(":scope > blockquote");
  if (quote) return quoteText(quote.innerText ?? quote.textContent ?? "");
  return "";
}

/**
 * Tidy a quote's rendered text: no trailing spaces on a line, at most one blank
 * line in a row, no blank lines at the start or end.
 * @param {string} text
 * @returns {string}
 */
export function quoteText(text) {
  return String(text)
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^\n+|\n+$/g, "");
}

/**
 * Put text on the clipboard: the Clipboard API first, then a hidden textarea with
 * execCommand("copy") for browsers that deny clipboard permission.
 * @param {string} text
 * @returns {Promise<boolean>}  true when copied
 */
export async function writeClipboard(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the textarea fallback
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.top = "-1000px";
  ta.style.opacity = "0";
  const focused = document.activeElement;
  document.body.append(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  ta.remove();
  if (focused && typeof focused.focus === "function") focused.focus();
  return ok;
}

/**
 * Copy text and show the result on the button for 1.5 s.
 *   icon buttons (.copy-btn) → data-state="copied" | "failed" (CSS swaps the icon, shows the label)
 *   text buttons             → the label becomes "Copied ✓" | "Copy failed", then returns
 * @param {HTMLElement} btn
 * @param {string} text
 * @param {(message: string) => void} [announce]  e.g. the page toast (role="status")
 * @returns {Promise<boolean>}
 */
export async function copyWithFeedback(btn, text, announce) {
  const ok = await writeClipboard(text);
  clearTimeout(btn._copyTimer);
  if (btn.classList.contains("copy-btn")) {
    btn.dataset.state = ok ? "copied" : "failed";
    btn._copyTimer = setTimeout(() => delete btn.dataset.state, FEEDBACK_MS);
  } else {
    if (btn.dataset.label === undefined) btn.dataset.label = btn.textContent;
    btn.textContent = ok ? "Copied ✓" : "Copy failed";
    btn._copyTimer = setTimeout(() => {
      btn.textContent = btn.dataset.label;
      delete btn.dataset.label;
    }, FEEDBACK_MS);
  }
  if (announce) announce(ok ? "Copied" : "Copy failed");
  return ok;
}
