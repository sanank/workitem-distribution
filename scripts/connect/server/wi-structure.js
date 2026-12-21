/**
 * connect — WI structure for the rich view
 *
 * Turns a WI markdown file into structured data using the linter's parsers
 * (single source of truth for the WI format), plus what the page needs on top:
 * item depth, dependency state (done / ready / blocked), the next actionable
 * task, annexures, completion checks, logs and the completion note — and, for a
 * v1.1.0 file, the people on the WI with their personal numbers.
 */

const { parseHeader, parseSections, parseWorkitems, parseDependencyTable } = require("../../lint/v1.0.0/linter");
const { peopleFromHeader } = require("../../utils/wi-utils");

function tableRows(lines) {
  return lines
    .map((l) => l.trim())
    .filter((l) => l.startsWith("|") && !/^\|\s*:?-{3,}/.test(l))
    .slice(1) // header row
    .map((l) => l.replace(/^\||\|$/g, "").split("|").map((c) => c.trim()));
}

function stripQuote(s) {
  return String(s || "")
    .split("\n")
    .map((l) => l.replace(/^>\s?/, ""))
    .join("\n")
    .trim();
}

function parseStructure(raw) {
  const content = String(raw).replace(/\r\n/g, "\n");
  const lines = content.split("\n");
  const header = parseHeader(lines);
  const sections = parseSections(lines, header.endLine);
  const section = (name) => sections.find((s) => s.name === name);

  // Items
  const wiSection = section("Workitems");
  const items = (wiSection ? parseWorkitems(wiSection.lines) : []).map((it) => ({
    number: it.number,
    anchor: it.anchor,
    depth: it.numberParts.length,
    completed: it.completed,
    description: it.description,
    kind: it.kind,
    priority: it.priority,
    hasAnnexure: it.hasAnnexure,
    dependsOn: [],
    blockedBy: [],
    state: it.completed ? "done" : "ready",
  }));
  const byNumber = Object.fromEntries(items.map((i) => [i.number, i]));

  // Dependencies → state
  const depSection = section("Dependency Table");
  const deps = depSection ? parseDependencyTable(depSection.lines) : [];
  for (const d of deps) {
    const it = byNumber[d.item];
    if (!it) continue;
    it.dependsOn = d.dependsOn;
    if (!it.completed) {
      // A dependency on one's own ancestor (1.1 → 1) means "part of", not "wait for":
      // the parent can only complete after its children, so it never blocks them.
      const isAncestor = (n) => it.number.startsWith(n + ".");
      it.blockedBy = d.dependsOn.filter((n) => byNumber[n] && !byNumber[n].completed && !isAncestor(n));
      if (it.blockedBy.length) it.state = "blocked";
    }
  }
  // Blocking passes down: an open item under a blocked ancestor is blocked by
  // the same items (ancestors come before their children in document order).
  for (const it of items) {
    if (it.completed || it.state === "blocked") continue;
    const parts = it.number.split(".");
    for (let k = parts.length - 1; k >= 1; k--) {
      const anc = byNumber[parts.slice(0, k).join(".")];
      if (anc && anc.state === "blocked") {
        it.state = "blocked";
        it.blockedBy = anc.blockedBy;
        it.blockedVia = anc.number;
        break;
      }
    }
  }

  // A parent counts as done for its children's purposes only when completed;
  // the next task is the first open leaf-ish item (deepest level) that is not blocked.
  const open = items.filter((i) => i.state === "ready");
  const hasOpenChild = (n) => items.some((c) => c.number.startsWith(n + ".") && !c.completed);
  const next = open.find((i) => !hasOpenChild(i.number)) || open[0] || null;

  // Work-item groups (level 1) with progress over their subtree
  const groups = items
    .filter((i) => i.depth === 1)
    .map((top) => {
      const subtree = items.filter((i) => i.number === top.number || i.number.startsWith(top.number + "."));
      return { number: top.number, total: subtree.length, done: subtree.filter((i) => i.completed).length };
    });

  // Annexures
  const annexures = sections
    .filter((s) => s.name.startsWith("Annexure/"))
    .map((s) => ({ name: s.name.slice("Annexure/".length), anchor: "annexure-" + s.name.slice(9).toLowerCase().replace(/[^\w]+/g, "-"), markdown: s.lines.join("\n").trim() }));

  // Completion checks
  const checkSection = section("Completion Checks");
  const checks = checkSection
    ? checkSection.lines
        .map((l) => l.trim().match(/^- \[([ xX])\]\s*(.+)$/))
        .filter(Boolean)
        .map((m) => ({ completed: m[1].toLowerCase() === "x", label: m[2] }))
    : [];

  // Logs
  const logSection = section("Logs");
  const logs = logSection ? tableRows(logSection.lines).map(([when, ...rest]) => ({ when, summary: rest.join(" | ") })) : [];

  // Completion note
  const noteSection = section("Completion Note");
  const note = noteSection
    ? noteSection.lines
        .filter((l) => !l.trim().startsWith("<!--"))
        .join("\n")
        .trim()
    : "";

  // Other sections (unknown to the schema) still get shown
  const known = new Set(["Workitems", "Dependency Table", "Completion Checks", "Logs", "Completion Note"]);
  const other = sections.filter((s) => !known.has(s.name) && !s.name.startsWith("Annexure/")).map((s) => ({ name: s.name, markdown: s.lines.join("\n").trim() }));

  const refOf = (s) => (s ? (s.match(/WI#\d+/g) || []).map((x) => String(Number(x.slice(3)))) : []);

  return {
    summary: stripQuote(header.summary),
    people: peopleFromHeader(header),
    references: (header.references || []).map((r) => {
      const m = r.match(/^\[(.+?)\]\((.+?)\)/);
      return m ? { label: m[1], href: m[2] } : { label: r, href: null };
    }),
    deferredFrom: refOf(header.deferredFrom),
    deferredTo: refOf(header.deferredTo),
    items,
    groups,
    next: next ? next.number : null,
    blocked: items.filter((i) => i.state === "blocked").length,
    annexures,
    checks,
    logs,
    note,
    other,
  };
}

module.exports = { parseStructure };
