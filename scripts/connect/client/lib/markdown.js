// Small markdown renderer for WI and KB files.
// Safety: all text is HTML-escaped first; the only raw HTML let back in is the
// WI anchor form <a id="..."></a> and &nbsp;. Links allow http(s), # and relative paths only.

import { editorUrl } from "./settings.js";
import { iconSvg } from "./icons.js";

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function safeUrl(url) {
  const u = url.trim();
  if (/^(https?:|#|\/|\.{0,2}\/|[\w.-]+(\/|$))/i.test(u) && !/^javascript:/i.test(u)) return u;
  return "#";
}

// Set per render: where relative links (project files) resolve.
let LINK_BASE = null;
// Set per render: (href) → API route of a WI's or draft's attached file, or null (opts.assetRoute).
let ASSET_ROUTE = null;
// Set per render: (project id or null, "#/wi/4") → link of a mentioned workitem or doc, or null (opts.refHref).
const thisProject = (project, hash) => (project ? null : hash);
let REF_HREF = thisProject;
// Set per render: whether code blocks and quotes get a copy button (opts.copy).
let COPY = true;

/**
 * Wrap a rendered block with a copy button. The click is handled once, in app.js
 * (data-copy); lib/copy.js picks the text. The button holds no text of its own, so
 * it never ends up in what is copied.
 */
function copyable(inner, label) {
  return `<div class="copyable"><button class="copy-btn" type="button" data-copy aria-label="${label}" title="Copy">${iconSvg("copy", { cls: "copy-icon" })}${iconSvg("check", { cls: "check-icon" })}</button>${inner}</div>`;
}

/**
 * Link target for markdown links:
 *   http(s)          → new tab
 *   #/...            → app route
 *   #anchor          → in-page anchor (handled by app.js, so the router is not triggered)
 *   attached file    → marked for bindAssets() in attachments.js, which shows or downloads it
 *   relative path    → open the project file in the editor chosen in Settings (or copy its path)
 */
function linkHtml(text, rawUrl) {
  const url = safeUrl(rawUrl.replace(/&amp;/g, "&"));
  if (/^https?:/i.test(url)) return `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${text}</a>`;
  if (url.startsWith("#/")) return `<a href="${esc(url)}">${text}</a>`;
  if (url.startsWith("#")) return `<a href="#" data-anchor="${esc(url.slice(1))}">${text}</a>`;
  if (url === "#") return text;
  const route = ASSET_ROUTE && ASSET_ROUTE(url);
  if (route) return `<a href="#" data-asset="${esc(route)}" data-name="${esc(url.split("/").pop().replace(/^[0-9a-f]{8}-/, ""))}">${text}</a>`;
  if (LINK_BASE) {
    const abs = `${LINK_BASE.replace(/[\\/]+$/, "")}/${url.replace(/^\.\//, "")}`.replace(/\\/g, "/");
    const target = editorUrl(abs);
    return target
      ? `<a href="${esc(target)}" title="Open ${esc(url)} in the editor">${text}</a>`
      : `<a href="#" data-copy-path="${esc(abs)}" title="Copy path: ${esc(abs)}">${text}</a>`;
  }
  return `<span class="muted" title="${esc(url)}">${text}</span>`;
}

// WI#012, @WI#012, and complete mentions: @shop-api-0fe185/WI#012, @shop-api-0fe185/doc:react, @shop-api-0fe185/plan:20261224-556b49
const REF_RE = /(^|[^\w/#@])(?:@([a-z0-9][a-z0-9-]{0,40}-[0-9a-f]{6})\/(WI#(\d+)|doc:(\w(?:[\w.-]*\w)?)|plan:(\d{8}-[0-9a-f]{6}))(?![\w-])|(@?WI#(\d+)))/g;

function inline(text) {
  const codes = [];
  let s = esc(text).replace(/`([^`]+)`/g, (_, c) => {
    codes.push(c);
    return `\u0000${codes.length - 1}\u0000`;
  });
  s = s
    .replace(/&lt;a id=&quot;([\w-]+)&quot;&gt;&lt;\/a&gt;/g, '<a id="$1"></a>')
    .replace(/&amp;nbsp;/g, "&nbsp;")
    .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, u) => ASSET_ROUTE && ASSET_ROUTE(u) ? linkHtml(alt, u) : `<span class="muted">[image: ${alt}]</span>`)
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, u) => linkHtml(t, u))
    .replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, (_, pre, u) => `${pre}<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`)
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>")
    .replace(/(^|[\s(])_([^_\s][^_]*)_(?=[\s.,;:)]|$)/g, "$1<em>$2</em>")
    .replace(REF_RE, (all, pre, project, ref, wi, doc, plan, short, n) => {
      const href = REF_HREF(project || null, doc ? `#/docs/${encodeURIComponent(doc)}` : plan ? `#/plan/${plan}` : `#/wi/${Number(wi || n)}`);
      if (!href) return all;
      // An item of the project this page shows: the short form is enough
      return `${pre}<a href="${esc(href)}">${short || (href.startsWith("#") ? ref : `@${project}/${ref}`)}</a>`;
    });
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[i]}</code>`);
}

function splitRow(line) {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
}

/**
 * opts.linkBase: absolute project root — relative links open that file in the editor.
 * opts.assetRoute: (href) → API route of an attached file, or null (then call bindAssets on the result).
 * opts.refHref: (project id or null, "#/wi/4" or "#/docs/x") → link, or null for plain text. By default
 *   only items without a project are links, to this one.
 * opts.copy: false renders code blocks and quotes without copy buttons (default true).
 */
export function renderMarkdown(src, opts = {}) {
  const prevBase = LINK_BASE;
  const prevCopy = COPY;
  const prevAsset = ASSET_ROUTE;
  const prevRef = REF_HREF;
  REF_HREF = opts.refHref || thisProject;
  ASSET_ROUTE = opts.assetRoute || null;
  if (opts.linkBase !== undefined) LINK_BASE = opts.linkBase;
  COPY = opts.copy !== false;
  try {
    return renderBlocks(src, 0);
  } finally {
    LINK_BASE = prevBase;
    COPY = prevCopy;
    ASSET_ROUTE = prevAsset;
    REF_HREF = prevRef;
  }
}

/** Inline-only render (for single lines such as item descriptions). */
export function renderInline(text, opts = {}) {
  const prevBase = LINK_BASE;
  if (opts.linkBase !== undefined) LINK_BASE = opts.linkBase;
  try {
    return inline(text);
  } finally {
    LINK_BASE = prevBase;
  }
}

/** @param {number} quoteDepth  >0 inside a blockquote — only the outermost quote gets a button */
function renderBlocks(src, quoteDepth) {
  const lines = String(src || "").replace(/\r\n?/g, "\n").split("\n");
  const out = [];
  let i = 0;
  let para = [];

  const flushPara = () => {
    if (para.length) out.push(`<p>${para.map(inline).join("<br>")}</p>`);
    para = [];
  };

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code
    const fence = line.match(/^(\s*)(`{3,}|~{3,})\s*([\w-]*)/);
    if (fence) {
      flushPara();
      const marker = fence[2];
      const body = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(marker)) body.push(lines[i++]);
      i++;
      const pre = `<pre><code${fence[3] ? ` data-lang="${esc(fence[3])}"` : ""}>${esc(body.join("\n"))}</code></pre>`;
      out.push(COPY ? copyable(pre, "Copy code") : pre);
      continue;
    }

    // Heading
    const hd = line.match(/^(#{1,6})\s+(.*)$/);
    if (hd) {
      flushPara();
      const level = Math.min(hd[1].length + 1, 6); // page owns h1
      const id = hd[2].toLowerCase().replace(/[^\w]+/g, "-").replace(/^-|-$/g, "");
      // Links use GitHub's name for a heading: "Header (v1.1.0)" is #header-v110 there, h-header-v1-1-0 here
      const slug = hd[2].toLowerCase().replace(/[^\w\s-]/g, "").trim().replace(/\s/g, "-");
      out.push(`<h${level} id="h-${id}"${slug && slug !== id ? ` data-slug="${slug}"` : ""}>${inline(hd[2])}</h${level}>`);
      i++;
      continue;
    }

    // Horizontal rule
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) {
      flushPara();
      out.push("<hr>");
      i++;
      continue;
    }

    // Table
    if (/^\s*\|/.test(line) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
      flushPara();
      const head = splitRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) rows.push(splitRow(lines[i++]));
      out.push(
        `<div class="table-wrap"><table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>${rows
          .map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`)
          .join("")}</tbody></table></div>`
      );
      continue;
    }

    // Blockquote
    if (/^\s*>/.test(line)) {
      flushPara();
      const body = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) body.push(lines[i++].replace(/^\s*>\s?/, ""));
      const quote = `<blockquote>${renderBlocks(body.join("\n"), quoteDepth + 1)}</blockquote>`;
      out.push(COPY && !quoteDepth ? copyable(quote, "Copy quote") : quote);
      continue;
    }

    // List (flat, indentation shown as margin; continuation lines join the item)
    if (/^\s*([-*+]|\d+\.)\s+/.test(line)) {
      flushPara();
      const items = [];
      while (i < lines.length) {
        const l = lines[i];
        const m = l.match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
        if (m) {
          const task = m[3].match(/^\[([ xX])\]\s*(.*)$/);
          items.push({ indent: m[1].length, task: task ? task[1].toLowerCase() === "x" : null, parts: [task ? task[2] : m[3]] });
          i++;
        } else if (items.length && /^\s+\S/.test(l)) {
          items[items.length - 1].parts.push(l.trim());
          i++;
        } else if (/^<a id="[\w-]+"><\/a>\s*$/.test(l.trim()) && i + 1 < lines.length && /^\s*([-*+]|\d+\.)\s+/.test(lines[i + 1])) {
          out.push(inline(l.trim())); // WI anchor between items
          i++;
        } else break;
      }
      out.push(
        `<ul>${items
          .map((it) => {
            const style = it.indent ? ` style="margin-left:${it.indent * 8}px"` : "";
            const box = it.task === null ? "" : `<input type="checkbox" disabled${it.task ? " checked" : ""}>`;
            const [first, ...rest] = it.parts.map(inline);
            const cont = rest.length ? `<div class="cont">${rest.join("<br>")}</div>` : "";
            return `<li${it.task === null ? "" : ' class="task"'}${style}>${box}${first}${cont}</li>`;
          })
          .join("")}</ul>`
      );
      continue;
    }

    if (!line.trim()) {
      flushPara();
      i++;
      continue;
    }

    para.push(line);
    i++;
  }
  flushPara();
  return out.join("\n");
}

/** Line diff (LCS). Returns [{ op: "same"|"add"|"del", text }]. Fine for KB-sized files. */
export function diffLines(a, b) {
  const x = String(a).replace(/\r\n?/g, "\n").split("\n");
  const y = String(b).replace(/\r\n?/g, "\n").split("\n");
  const n = x.length;
  const m = y.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = x[i] === y[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (x[i] === y[j]) out.push({ op: "same", text: x[i++] }), j++;
    else if (dp[i + 1][j] >= dp[i][j + 1]) out.push({ op: "del", text: x[i++] });
    else out.push({ op: "add", text: y[j++] });
  }
  while (i < n) out.push({ op: "del", text: x[i++] });
  while (j < m) out.push({ op: "add", text: y[j++] });
  return out;
}
