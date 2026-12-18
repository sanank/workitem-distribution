// Single-series bar charts (SVG). One measure per chart, one color (series-1),
// thin bars with rounded data-ends, recessive grid, hover tooltip on every bar.

import { s, fmtCompact, showTooltip, hideTooltip } from "./dom.js";

function niceMax(v) {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

/** Bar path with 4px rounded end away from the baseline. */
function hBarPath(x0, y, w, hgt, r = 4) {
  r = Math.min(r, w, hgt / 2);
  return `M${x0},${y}h${w - r}a${r},${r} 0 0 1 ${r},${r}v${hgt - 2 * r}a${r},${r} 0 0 1 -${r},${r}h-${w - r}z`;
}
function vBarPath(x, yBase, w, hgt, r = 4) {
  r = Math.min(r, hgt, w / 2);
  return `M${x},${yBase}v-${hgt - r}a${r},${r} 0 0 1 ${r},-${r}h${w - 2 * r}a${r},${r} 0 0 1 ${r},${r}v${hgt - r}z`;
}

/**
 * Horizontal bars — rows: [{ label, value, tooltip: [title, rows], onClick? }]
 */
export function hBars(rows, { width = 720, labelWidth = 170, barH = 14, gap = 12, format = fmtCompact } = {}) {
  const max = niceMax(Math.max(0, ...rows.map((r) => r.value)));
  const plotW = width - labelWidth - 60;
  const top = 22;
  const height = top + rows.length * (barH + gap) + 4;
  const x = (v) => labelWidth + (v / max) * plotW;

  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * max);
  const svg = s("svg", { class: "chart", viewBox: `0 0 ${width} ${height}`, role: "img" });
  for (const t of ticks) {
    svg.append(
      s("line", { class: "grid", x1: x(t), x2: x(t), y1: top - 4, y2: height - 4 }),
      s("text", { x: x(t), y: 12, "text-anchor": "middle" }, format(t))
    );
  }
  svg.append(s("line", { class: "baseline", x1: labelWidth, x2: labelWidth, y1: top - 4, y2: height - 4 }));

  rows.forEach((r, i) => {
    const y = top + i * (barH + gap);
    const w = Math.max(r.value > 0 ? 2 : 0, x(r.value) - labelWidth);
    const label = r.label.length > 26 ? r.label.slice(0, 25) + "…" : r.label;
    const g = s("g", {});
    g.append(s("text", { class: "label", x: labelWidth - 10, y: y + barH - 3, "text-anchor": "end" }, label));
    if (w > 0) g.append(s("path", { class: "bar", d: hBarPath(labelWidth, y, w, barH) }));
    g.append(s("text", { class: "value", x: labelWidth + w + 6, y: y + barH - 3 }, format(r.value)));
    const hit = s("rect", { class: "hit", x: 0, y: y - gap / 2, width, height: barH + gap });
    hit.addEventListener("mousemove", (e) => showTooltip(e, ...(r.tooltip || [r.label, [["Value", format(r.value)]]])));
    hit.addEventListener("mouseleave", hideTooltip);
    if (r.onClick) {
      hit.style.cursor = "pointer";
      hit.addEventListener("click", r.onClick);
    }
    g.append(hit);
    svg.append(g);
  });
  return svg;
}

/**
 * Vertical columns over time — rows: [{ label, value, tooltip }]
 */
export function columns(rows, { width = 720, height = 220, format = fmtCompact } = {}) {
  const left = 48;
  const bottom = 26;
  const top = 10;
  const plotW = width - left - 8;
  const plotH = height - top - bottom;
  const max = niceMax(Math.max(0, ...rows.map((r) => r.value)));
  const slot = plotW / Math.max(rows.length, 1);
  const barW = Math.max(3, Math.min(28, slot - 2)); // 2px surface gap between adjacent bars
  const y = (v) => top + plotH - (v / max) * plotH;

  const svg = s("svg", { class: "chart", viewBox: `0 0 ${width} ${height}`, role: "img" });
  for (const t of [0, 0.25, 0.5, 0.75, 1].map((f) => f * max)) {
    svg.append(
      s("line", { class: t === 0 ? "baseline" : "grid", x1: left, x2: width - 8, y1: y(t), y2: y(t) }),
      s("text", { x: left - 6, y: y(t) + 4, "text-anchor": "end" }, format(t))
    );
  }
  const every = Math.ceil(rows.length / 8);
  rows.forEach((r, i) => {
    const cx = left + slot * i + slot / 2;
    const hgt = Math.max(r.value > 0 ? 2 : 0, top + plotH - y(r.value));
    if (hgt > 0) svg.append(s("path", { class: "bar", d: vBarPath(cx - barW / 2, top + plotH, barW, hgt) }));
    if (i % every === 0) svg.append(s("text", { x: cx, y: height - 8, "text-anchor": "middle" }, r.label));
    const hit = s("rect", { class: "hit", x: cx - slot / 2, y: top, width: slot, height: plotH });
    hit.addEventListener("mousemove", (e) => showTooltip(e, ...(r.tooltip || [r.label, [["Value", format(r.value)]]])));
    hit.addEventListener("mouseleave", hideTooltip);
    svg.append(hit);
  });
  return svg;
}
