/**
 * /workitem --status Handler v1.0.0
 *
 * Routing (pattern-based):
 *   no arg                  -> tabular list of all WIs
 *   numeric / WI#NNN        -> WI detail view
 *   anything else           -> group lookup (errors if no group)
 *
 * Flags:
 *   --refresh               -> rebuild status.json from disk before output
 *
 * Usage:
 *   node status.js <wi-root> [--target <arg>] [--refresh]
 */

const fs = require("fs");
const path = require("path");
const {
  lookupWI,
  readWIStatus,
  readStatusIndex,
  refreshStatusIndex,
  getWIsInGroup,
  getGroupsForWI,
  normalizeWIKey,
  formatWIRef,
} = require("../utils/wi-utils");

// --- Helpers ---

/** Guardrail state under the table: the WI being implemented and any running override. */
function showGuard(wiRoot) {
  const guard = require("../utils/guard");
  const a = guard.readActive(wiRoot);
  const o = guard.currentOverride(wiRoot);
  const last = guard.readGuardLog(wiRoot).filter((e) => e.type === "unguard").slice(-3);
  console.log(a ? `\nActive:  WI#${String(a.id).padStart(3, "0")} ${a.title} (since ${new Date(a.since).toLocaleString()}, ${a.by})` : "\nActive:  none — project edits are guarded (workitem --work WI#NNN)");
  if (o) console.log(`Guard:   lifted until ${new Date(o.until).toLocaleTimeString()} by ${o.by} — ${o.reason}`);
  if (last.length && !o) console.log(`Overrides (last ${last.length}): ${last.map((e) => `${e.at.slice(0, 10)} ${e.by}: ${e.reason}`).join("; ")}`);
}

function padRight(s, n) {
  s = String(s ?? "");
  return s.length >= n ? s.slice(0, n - 1) + "…" : s + " ".repeat(n - s.length);
}

function progressStr(p) {
  if (!p || !p.items) return "0/0";
  return `${p.items.completed}/${p.items.total}`;
}

function hasAnyWIFiles(wiRoot) {
  if (!fs.existsSync(wiRoot)) return false;
  const folders = fs.readdirSync(wiRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory() && /^\d{8}$/.test(d.name));
  for (const d of folders) {
    const files = fs.readdirSync(path.join(wiRoot, d.name));
    if (files.some((f) => f.endsWith(".md"))) return true;
  }
  return false;
}

// --- Views ---

function renderTable(rows) {
  if (rows.length === 0) {
    console.log("No workitems found.");
    return;
  }

  // The ID column holds "WI#123" or, for v1.1.0 WIs, "WI#123 · [sanan] WI#007"
  const widths = { id: Math.max(7, ...rows.map((r) => formatWIRef(r).length + 1)), type: 10, status: 12, progress: 8, title: 50 };
  const header =
    padRight("ID", widths.id) + "  " +
    padRight("Type", widths.type) + "  " +
    padRight("Status", widths.status) + "  " +
    padRight("Prog", widths.progress) + "  " +
    "Title";
  console.log(header);
  console.log("-".repeat(header.length));

  for (const r of rows) {
    console.log(
      padRight(r.id ? formatWIRef(r) : "?", widths.id) + "  " +
      padRight((r.type || "").replace(/^\[|\]$/g, ""), widths.type) + "  " +
      padRight(r.status || "?", widths.status) + "  " +
      padRight(progressStr(r.progress), widths.progress) + "  " +
      (r.title || "Untitled")
    );
  }
  console.log();
  console.log(`Total: ${rows.length}`);
}

function showAll(wiRoot, { refresh = false } = {}) {
  let index = readStatusIndex(wiRoot);

  // Auto-refresh once if index is empty but WI files exist on disk
  const empty = Object.keys(index).length === 0;
  if ((refresh || empty) && hasAnyWIFiles(wiRoot)) {
    const { count } = refreshStatusIndex(wiRoot);
    index = readStatusIndex(wiRoot);
    if (refresh) console.log(`Refreshed status.json (${count} WIs indexed)\n`);

    // Silent aux commit after refresh
    try {
      const { commitAuxFiles } = require("./commit");
      commitAuxFiles(wiRoot, "auto: refresh status index");
    } catch {}
  }

  const rows = Object.values(index).sort((a, b) => {
    const na = parseInt(String(a.id || "").replace(/^#/, ""), 10) || 0;
    const nb = parseInt(String(b.id || "").replace(/^#/, ""), 10) || 0;
    return na - nb;
  });

  renderTable(rows);
}

function showDetail(wiRoot, wiId) {
  const matches = lookupWI(wiRoot, wiId);
  if (matches.length === 0) {
    console.log(`WI#${wiId} not found.`);
    process.exit(1);
  }
  if (matches.length > 1) {
    console.log(`Multiple matches for WI#${wiId}:`);
    matches.forEach((m, i) => console.log(`  ${i + 1}. ${path.relative(wiRoot, m)}`));
    process.exit(1);
  }

  const wiFile = matches[0];
  const s = readWIStatus(wiFile, { verbose: true });

  console.log("=".repeat(60));
  console.log(`  ${formatWIRef(s)}  ${s.title}`);
  console.log("=".repeat(60));
  console.log(`  Type:     ${s.type}`);
  console.log(`  Created:  ${s.datetime}`);
  console.log(`  Status:   ${s.status}`);
  console.log(`  Progress: ${progressStr(s.progress)} items, ${s.progress.workItems.completed}/${s.progress.workItems.total} work-items`);
  console.log(`  Checks:   ${s.progress.completionChecks.done}/${s.progress.completionChecks.total}`);
  if (s.people && s.people.length > 0) {
    console.log(`  People:   ${s.people.map((p) => `[${p.user}] WI#${p.number} ${p.role || "?"}${p.since ? ` since ${p.since}` : ""}`).join("\n            ")}`);
  }

  // Groups this WI belongs to
  const groups = getGroupsForWI(wiRoot, s.id.replace(/^#/, ""));
  if (groups.length > 0) {
    console.log(`  Groups:   ${groups.join(", ")}`);
  }

  if (s.items && s.items.length > 0) {
    console.log("\n  Work-items:");
    for (const it of s.items) {
      const mark = it.completed ? "[x]" : "[ ]";
      const depth = String(it.number || "").split(".").length - 1;
      const indent = "  ".repeat(depth);
      const tag = it.kind ? ` (${it.kind}${it.priority ? `, ${it.priority}` : ""})` : "";
      console.log(`    ${indent}${mark} ${it.number} ${it.description || ""}${tag}`);
    }
  }

  if (s.completionCheckItems && s.completionCheckItems.length > 0) {
    console.log("\n  Completion checks:");
    for (const c of s.completionCheckItems) {
      const mark = c.completed ? "[x]" : "[ ]";
      console.log(`    ${mark} ${c.label}`);
    }
  }

  console.log(`\n  File: ${wiFile}`);
}

function showGroup(wiRoot, groupName) {
  const name = String(groupName).trim();
  const ids = getWIsInGroup(wiRoot, name);
  if (ids.length === 0) {
    console.log(`No WI linked to group '${name}'.`);
    process.exit(1);
  }

  const index = readStatusIndex(wiRoot);
  const rows = [];
  const stale = [];

  for (const id of ids) {
    const key = normalizeWIKey(id);
    if (index[key]) rows.push(index[key]);
    else stale.push(key);
  }

  console.log(`Group: ${name}\n`);
  renderTable(rows);

  if (stale.length > 0) {
    console.log(`\nNote: ${stale.length} stale entry(ies) in group: ${stale.join(", ")}`);
    console.log("Run --status --refresh to clean up.");
  }
}

// --- Routing ---

function status(wiRoot, flags = {}) {
  const target = flags.target;
  const refresh = !!flags.refresh;

  if (!target) {
    const out = showAll(wiRoot, { refresh });
    showGuard(wiRoot);
    return out;
  }

  // Numeric or WI#NNN -> detail
  if (/^WI#\d+$/i.test(target) || /^\d+$/.test(target)) {
    return showDetail(wiRoot, target.replace(/^WI#/i, ""));
  }

  // Else: group lookup
  if (refresh) {
    refreshStatusIndex(wiRoot);
    try {
      const { commitAuxFiles } = require("./commit");
      commitAuxFiles(wiRoot, "auto: refresh status index");
    } catch {}
  }
  return showGroup(wiRoot, target);
}

// --- CLI ---

if (require.main === module) {
  const args = process.argv.slice(2);
  const wiRoot = args[0];
  if (!wiRoot) {
    console.log("Usage: node status.js <wi-root> [target] [--refresh]");
    process.exit(1);
  }
  const flags = {};
  for (let i = 1; i < args.length; i++) {
    if (args[i] === "--refresh") flags.refresh = true;
    else if (!args[i].startsWith("-")) flags.target = args[i];
  }
  status(path.resolve(wiRoot), flags);
}

module.exports = { status };
