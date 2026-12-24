/**
 * Workitem Lint Parser v1.0.0
 *
 * Validates a workitem markdown file against its schema version: v1.0.0 or
 * v1.1.0 (identity header: WI#NNN plus person lines). One parser for both;
 * the header's version line picks the rules.
 * Auto-fixes what it can, reports what needs human input.
 *
 * Usage:
 *   node linter.js <path-to-wi-file> [--fix]
 *
 * Exit codes:
 *   0 — all checks passed
 *   1 — warnings or auto-fixed issues
 *   2 — errors requiring human input
 */

const fs = require("fs");
const path = require("path");

// --- Constants ---

const VALID_TYPES = ["feature", "workitem", "bug", "spike"];
const VALID_KINDS = ["work-item", "sub-workitem", "task"];
const VALID_PRIORITIES = ["high", "medium", "low"];

// v1.1.0 identity header
const KNOWN_SCHEMA_VERSIONS = ["1.0.0", "1.1.0"];
const VALID_ROLES = ["owner", "assignee", "co-worker", "reviewer"];
const ROLE_ORDER = { owner: 0, assignee: 1, "co-worker": 2, reviewer: 3 };
const ID_LINE_RE = /^(WI)?#(\d+)$/;
// Loose on purpose: anything shaped like "[a] [b] - [c]" is a person line, so a
// bad username, number or meta is reported precisely instead of as "missing datetime".
const PERSON_LINE_RE = /^\[([^\]]*)\]\s+\[([^\]]*)\]\s+-\s+\[(.*)\]$/;
const USERNAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const META_PAIR_RE = /^([a-z][a-z0-9-]*): (.+)$/;

/** "1.1.0" -> true when the version uses the identity header (1.1.0 and later). */
function usesIdentityHeader(version) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(version || ""));
  if (!m) return false;
  const [maj, min] = [Number(m[1]), Number(m[2])];
  return maj > 1 || (maj === 1 && min >= 1);
}

/** Parse "[user] [WI#NNN] - [k: v | k: v]" into { user, number, numberRaw, meta, metaErrors }. */
function parsePersonLine(line) {
  const m = PERSON_LINE_RE.exec(line.trim());
  if (!m) return null;
  const numM = /^WI#(\d+)$/.exec(m[2].trim());
  const meta = {};
  const metaErrors = [];
  for (const part of m[3].split("|").map((x) => x.trim())) {
    const pm = META_PAIR_RE.exec(part);
    if (!pm) {
      metaErrors.push(`'${part}' is not a key: value pair (lowercase key)`);
      continue;
    }
    if (Object.prototype.hasOwnProperty.call(meta, pm[1])) metaErrors.push(`key '${pm[1]}' appears twice`);
    else meta[pm[1]] = pm[2].trim();
  }
  return {
    user: m[1].trim(),
    numberRaw: m[2].trim(),
    number: numM ? numM[1] : null,
    meta,
    metaErrors,
  };
}

const LIMITS = {
  "work-item": { maxPerFile: 7 },
  "sub-workitem": { maxPerParent: 5 },
  task: { maxPerParent: 3 },
};

const SECTION_ORDER = [
  "Workitems",
  "Dependency Table",
  "Annexure/*",
  "Completion Checks",
  "Logs",
  "Completion Note",
];

// WI-level annexures — describe the whole WI, not a specific item, so they are
// exempt from the "annexure section <-> `annexure` tag" pairing check.
const WI_LEVEL_ANNEXURES = new Set(["Annexure/Task Description", "Annexure/Attachments"]);

function itemLinkedAnnexureNames(sections) {
  return sections
    .filter((s) => s.name.startsWith("Annexure/") && !WI_LEVEL_ANNEXURES.has(s.name))
    .map((s) => s.name);
}

// --- Result Collector ---

class LintResult {
  constructor() {
    this.fixed = [];
    this.warnings = [];
    this.errors = [];
  }

  addFixed(msg) {
    this.fixed.push(msg);
  }
  addWarning(msg) {
    this.warnings.push(msg);
  }
  addError(msg) {
    this.errors.push(msg);
  }

  report() {
    const lines = [];
    for (const f of this.fixed) lines.push(`[fixed]  ${f}`);
    for (const w of this.warnings) lines.push(`[warn]   ${w}`);
    for (const e of this.errors) lines.push(`[error]  ${e}`);

    lines.push("");
    if (this.errors.length > 0) {
      lines.push(
        `Result: ${this.fixed.length} fixed, ${this.warnings.length} warnings, ${this.errors.length} errors — needs attention`
      );
    } else if (this.warnings.length > 0 || this.fixed.length > 0) {
      lines.push(
        `Result: ${this.fixed.length} fixed, ${this.warnings.length} warnings — review recommended`
      );
    } else {
      lines.push("Result: all checks passed");
    }

    return lines.join("\n");
  }

  get exitCode() {
    if (this.errors.length > 0) return 2;
    if (this.warnings.length > 0 || this.fixed.length > 0) return 1;
    return 0;
  }
}

// --- Parsers ---

function parseHeader(lines) {
  const header = {};
  let i = 0;

  // Line 1: #NNN (v1.0.0) or WI#NNN (v1.1.0). header.id stays "#NNN" in both
  // versions so callers that strip the "#" keep working; idForm tells them apart.
  const idM = i < lines.length ? ID_LINE_RE.exec(lines[i].trim()) : null;
  if (idM) {
    header.id = `#${idM[2]}`;
    header.idForm = idM[1] ? "WI#" : "#";
    header.idRaw = lines[i].trim();
    header.idLine = i;
    i++;
  }

  // v1.1.0: person lines, one per person on the WI
  header.people = [];
  while (i < lines.length) {
    const person = parsePersonLine(lines[i]);
    if (!person) break;
    person.line = i;
    header.people.push(person);
    i++;
  }

  // Line 2: datetime IST
  if (
    i < lines.length &&
    /^\d{4}-\d{2}-\d{2} \d{2}:\d{2} IST$/.test(lines[i].trim())
  ) {
    header.datetime = lines[i].trim();
    header.datetimeLine = i;
    i++;
  }

  // Line 3: [type]
  if (i < lines.length && /^\[.+\]$/.test(lines[i].trim())) {
    header.type = lines[i].trim().replace(/[\[\]]/g, "");
    header.typeLine = i;
    i++;
  }

  // Line 4: nav links (optional)
  if (
    i < lines.length &&
    /\[(prev|next): WI#\d+\]/.test(lines[i].trim())
  ) {
    header.navLinks = lines[i].trim();
    header.navLinksLine = i;
    i++;
  }

  // Line 5: schema version
  if (i < lines.length && /^\d+\.\d+\.\d+$/.test(lines[i].trim())) {
    header.schemaVersion = lines[i].trim();
    header.schemaVersionLine = i;
    i++;
  }

  // Skip blank lines
  while (i < lines.length && lines[i].trim() === "") i++;

  // Optional: deferred-from
  if (
    i < lines.length &&
    /^\[deferred-from: WI#\d+\]$/.test(lines[i].trim())
  ) {
    header.deferredFrom = lines[i].trim();
    header.deferredFromLine = i;
    i++;
  }

  // Optional: deferred-to
  if (
    i < lines.length &&
    /^\[deferred-to: (WI#\d+)(, WI#\d+)*\]$/.test(lines[i].trim())
  ) {
    header.deferredTo = lines[i].trim();
    header.deferredToLine = i;
    i++;
  }

  // Optional: reference links
  header.references = [];
  while (i < lines.length && /^\[.+\]\(.+\)/.test(lines[i].trim())) {
    header.references.push(lines[i].trim());
    i++;
  }

  // Skip blank lines
  while (i < lines.length && lines[i].trim() === "") i++;

  // Title
  if (i < lines.length && lines[i].trim() !== "" && !lines[i].startsWith(">")) {
    header.title = lines[i].trim();
    header.titleLine = i;
    i++;
  }

  // Skip blank lines
  while (i < lines.length && lines[i].trim() === "") i++;

  // Summary (blockquote)
  if (i < lines.length && lines[i].trim().startsWith(">")) {
    const summaryLines = [];
    while (i < lines.length && lines[i].trim().startsWith(">")) {
      summaryLines.push(lines[i].trim());
      i++;
    }
    header.summary = summaryLines.join("\n");
    header.summaryLine = i - summaryLines.length;
  }

  header.endLine = i;
  return header;
}

function parseSections(lines, startLine) {
  const sections = [];
  let current = null;

  for (let i = startLine; i < lines.length; i++) {
    const match = lines[i].match(/^## (.+)$/);
    if (match) {
      if (current) {
        current.endLine = i - 1;
        sections.push(current);
      }
      current = {
        name: match[1],
        startLine: i,
        contentStart: i + 1,
        lines: [],
      };
    } else if (current) {
      current.lines.push(lines[i]);
    }
  }

  if (current) {
    current.endLine = lines.length - 1;
    sections.push(current);
  }

  return sections;
}

// Every checkbox item in the Workitems section is parsed, with or without its anchor
// line (anchor: null when the line above is not one); any kind/priority value is kept,
// so an invalid or missing one is reported by validateWorkitems.
function parseWorkitems(sectionLines) {
  const items = [];
  for (let i = 0; i < sectionLines.length; i++) {
    const cbMatch = sectionLines[i].match(/^- \[([ x])\] ([\d.]+) (.+)$/);
    if (!cbMatch) continue;
    const anchorMatch = i > 0 ? sectionLines[i - 1].match(/<a id="(wi-[\d-]+)"><\/a>/) : null;
    const item = {
      anchor: anchorMatch ? anchorMatch[1] : null,
      line: sectionLines[i],
      completed: cbMatch[1] === "x",
      number: cbMatch[2],
      description: cbMatch[3],
      numberParts: cbMatch[2].split(".").map(Number),
      metadata: null,
      kind: null,
      priority: null,
      hasDependent: false,
      hasAnnexure: false,
    };
    const metaLine = i + 1 < sectionLines.length ? sectionLines[i + 1].trim() : "";
    if (metaLine.includes("`kind:") || metaLine.includes("`priority:")) {
      item.metadata = metaLine;
      const kindMatch = metaLine.match(/`kind:\s*([^`]*)`/);
      if (kindMatch) item.kind = kindMatch[1].trim();
      const prioMatch = metaLine.match(/`priority:\s*([^`]*)`/);
      if (prioMatch) item.priority = prioMatch[1].trim();
      item.hasDependent = metaLine.includes("`dependent`");
      item.hasAnnexure = metaLine.includes("`annexure`");
      i++;
    }
    items.push(item);
  }
  return items;
}

function parseDependencyTable(sectionLines) {
  const deps = [];
  let inTable = false;

  for (const line of sectionLines) {
    const trimmed = line.trim();

    // Skip header row and separator
    if (trimmed.startsWith("| Work Item")) {
      inTable = true;
      continue;
    }
    if (trimmed.startsWith("| ---")) continue;
    if (!inTable) continue;

    if (trimmed.startsWith("|")) {
      const cols = trimmed
        .split("|")
        .map((c) => c.trim())
        .filter(Boolean);
      if (cols.length === 2) {
        const itemRef = cols[0].match(/\[([\d.]+)\]/);
        const depRefs = [...cols[1].matchAll(/\[([\d.]+)\]/g)].map(
          (m) => m[1]
        );
        if (itemRef) {
          deps.push({ item: itemRef[1], dependsOn: depRefs });
        }
      }
    }
  }

  return deps;
}

// --- Validators ---

function validateHeader(header, result) {
  const v = header.schemaVersion;
  const identity = usesIdentityHeader(v);

  if (v && !KNOWN_SCHEMA_VERSIONS.includes(v)) {
    result.addWarning(`Unknown schema version '${v}' — checked with the ${identity ? "1.1.0" : "1.0.0"} rules`);
  }

  if (!header.id) {
    result.addError(`Missing WI ID (expected ${identity ? "WI#NNN" : "#NNN"} on first line)`);
  } else if (identity && header.idForm !== "WI#") {
    result.addError(`First line must be the project number WI#${header.id.slice(1)} in a ${v} file (found ${header.idRaw})`);
  } else if (v && !identity && header.idForm === "WI#") {
    result.addError(`First line ${header.idRaw} needs schema version 1.1.0 — a ${v} file starts with ${header.id}`);
  }

  if (identity) validatePeople(header, result);
  else if (header.people.length > 0) {
    result.addError(`Person lines need schema version 1.1.0 (found ${header.people.length} in a ${v || "versionless"} file)`);
  }

  if (!header.datetime) {
    result.addError("Missing datetime (expected YYYY-MM-DD HH:MM IST)");
  }

  if (!header.type) {
    result.addError("Missing type (expected [feature|workitem|bug|spike])");
  } else if (!VALID_TYPES.includes(header.type)) {
    result.addError(
      `Invalid type '${header.type}' — expected one of: ${VALID_TYPES.join(", ")}`
    );
  }

  if (!header.schemaVersion) {
    result.addError("Missing schema version (expected N.N.N)");
  }

  if (!header.title) {
    result.addError("Missing title");
  }

  if (!header.summary) {
    result.addError("Missing summary (expected blockquote starting with >)");
  }
}

/** v1.1.0 person lines: grammar of each line, then owner / uniqueness / order. */
function validatePeople(header, result) {
  const people = header.people;
  if (people.length === 0) {
    result.addError("Missing owner line (expected [username] [WI#NNN] - [role: owner] after the first line)");
    return;
  }

  people.forEach((p, idx) => {
    const at = `Person line ${idx + 1}`;
    if (!USERNAME_RE.test(p.user)) {
      result.addError(`${at}: invalid username '${p.user}' (letters, digits, '.', '_', '-'; starts with a letter or digit)`);
    }
    if (!p.number) {
      result.addError(`${at}: personal number '${p.numberRaw}' must be WI#NNN`);
    }
    for (const e of p.metaErrors) result.addError(`${at}: ${e}`);
    if (!p.meta.role) {
      result.addError(`${at}: missing role (owner|assignee|co-worker|reviewer)`);
    } else if (!VALID_ROLES.includes(p.meta.role)) {
      result.addError(`${at}: invalid role '${p.meta.role}' — expected one of: ${VALID_ROLES.join(", ")}`);
    }
    if (p.meta.since !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(p.meta.since)) {
      result.addError(`${at}: since '${p.meta.since}' must be YYYY-MM-DD`);
    }
  });

  const owners = people.filter((p) => p.meta.role === "owner");
  if (owners.length === 0) result.addError("No owner — exactly one person line must have role: owner");
  else if (owners.length > 1) result.addError(`${owners.length} owners — exactly one person line may have role: owner`);
  if (owners.length >= 1 && people[0].meta.role !== "owner") {
    result.addError(`The owner must be the first person line (found ${people[0].user} first)`);
  }

  const seen = new Set();
  for (const p of people) {
    const key = p.user.toLowerCase();
    if (seen.has(key)) result.addError(`User '${p.user}' appears more than once`);
    seen.add(key);
  }

  // Order after the owner: assignees, co-workers, reviewers (a warning — nothing breaks)
  const ranked = people.filter((p) => ROLE_ORDER[p.meta.role] !== undefined);
  for (let k = 1; k < ranked.length; k++) {
    if (ROLE_ORDER[ranked[k].meta.role] < ROLE_ORDER[ranked[k - 1].meta.role]) {
      result.addWarning(`Person lines out of order: ${ranked[k].user} (${ranked[k].meta.role}) comes after ${ranked[k - 1].user} (${ranked[k - 1].meta.role}) — order is owner, assignees, co-workers, reviewers`);
      break;
    }
  }
}

function validateSectionOrder(sections, result) {
  const sectionNames = sections.map((s) => s.name);

  // Normalize annexure sections for order checking
  const normalized = sectionNames.map((n) =>
    n.startsWith("Annexure/") ? "Annexure/*" : n
  );

  // Check required sections
  const required = ["Workitems", "Completion Checks", "Logs", "Completion Note"];
  for (const req of required) {
    if (!sectionNames.includes(req)) {
      result.addError(`Missing required section: ## ${req}`);
    }
  }

  // Check order
  let lastOrder = -1;
  for (const name of normalized) {
    const orderIdx = SECTION_ORDER.indexOf(name);
    if (orderIdx === -1) {
      result.addWarning(`Unknown section: ## ${name}`);
      continue;
    }
    if (orderIdx < lastOrder) {
      result.addWarning(`Section order incorrect — ## ${name} is out of place`);
    }
    lastOrder = Math.max(lastOrder, orderIdx);
  }
}

function validateWorkitems(items, result) {
  if (items.length === 0) {
    result.addError("Workitems section is empty");
    return;
  }

  // Check size limits
  const workItems = items.filter((i) => i.kind === "work-item");
  if (workItems.length > LIMITS["work-item"].maxPerFile) {
    result.addWarning(
      `Work-item count (${workItems.length}) exceeds limit of ${LIMITS["work-item"].maxPerFile} — consider splitting`
    );
  }

  // Group by parent for sub-limits
  const parentGroups = {};
  for (const item of items) {
    if (item.numberParts.length > 1) {
      const parentNum = item.numberParts.slice(0, -1).join(".");
      if (!parentGroups[parentNum]) parentGroups[parentNum] = [];
      parentGroups[parentNum].push(item);
    }
  }

  for (const [parent, children] of Object.entries(parentGroups)) {
    const parentItem = items.find((i) => i.number === parent);
    if (!parentItem) continue;

    if (
      parentItem.kind === "work-item" &&
      children.length > LIMITS["sub-workitem"].maxPerParent
    ) {
      result.addWarning(
        `Work-item ${parent} has ${children.length} sub-items — exceeds limit of ${LIMITS["sub-workitem"].maxPerParent}`
      );
    }
    if (
      parentItem.kind === "sub-workitem" &&
      children.length > LIMITS["task"].maxPerParent
    ) {
      result.addWarning(
        `Sub-workitem ${parent} has ${children.length} tasks — exceeds limit of ${LIMITS["task"].maxPerParent}`
      );
    }
  }

  // Validate numbering sequence
  for (const item of items) {
    // Check anchor matches number
    const expectedAnchor = `wi-${item.number.replace(/\./g, "-")}`;
    if (item.anchor === null) {
      result.addError(`Item ${item.number} has no anchor line (expected <a id="${expectedAnchor}"></a>; --fix adds it)`);
    } else if (item.anchor !== expectedAnchor) {
      result.addError(
        `Anchor mismatch for item ${item.number}: found '${item.anchor}', expected '${expectedAnchor}'`
      );
    }

    // Check kind matches depth
    const depth = item.numberParts.length;
    const expectedKind =
      depth === 1 ? "work-item" : depth === 2 ? "sub-workitem" : "task";
    if (item.kind && VALID_KINDS.includes(item.kind) && item.kind !== expectedKind) {
      result.addWarning(
        `Item ${item.number} has kind '${item.kind}' but depth ${depth} suggests '${expectedKind}'`
      );
    }

    // Check kind is valid
    if (item.kind && !VALID_KINDS.includes(item.kind)) {
      result.addError(`Item ${item.number} has invalid kind '${item.kind}'`);
    }

    // Check priority is valid
    if (item.priority && !VALID_PRIORITIES.includes(item.priority)) {
      result.addError(
        `Item ${item.number} has invalid priority '${item.priority}'`
      );
    }

    // Check metadata exists, with both a kind and a priority
    if (!item.metadata) {
      result.addError(`Item ${item.number} is missing metadata line`);
    } else {
      if (!item.kind) result.addError(`Item ${item.number} has no kind`);
      if (!item.priority) result.addError(`Item ${item.number} has no priority`);
    }
  }

  // Check sequential numbering
  validateNumberingSequence(items, result);
}

function validateNumberingSequence(items, result) {
  // Group items by parent
  const byParent = {};
  for (const item of items) {
    const parts = item.numberParts;
    const parentKey = parts.length === 1 ? "root" : parts.slice(0, -1).join(".");
    if (!byParent[parentKey]) byParent[parentKey] = [];
    byParent[parentKey].push(item);
  }

  for (const [parent, children] of Object.entries(byParent)) {
    const lastParts = children.map((c) => c.numberParts[c.numberParts.length - 1]);
    for (let i = 0; i < lastParts.length; i++) {
      if (lastParts[i] !== i + 1) {
        result.addWarning(
          `Numbering gap under ${parent === "root" ? "root" : parent}: expected ${i + 1}, found ${lastParts[i]}`
        );
        break;
      }
    }
  }
}

function validateDependencyTable(deps, items, result) {
  const itemNumbers = new Set(items.map((i) => i.number));
  const itemsWithDepTag = new Set(
    items.filter((i) => i.hasDependent).map((i) => i.number)
  );
  const itemsInTable = new Set(deps.map((d) => d.item));

  // Check all referenced items exist
  for (const dep of deps) {
    if (!itemNumbers.has(dep.item)) {
      result.addError(
        `Dependency table references non-existent item ${dep.item}`
      );
    }
    for (const d of dep.dependsOn) {
      if (!itemNumbers.has(d)) {
        result.addError(
          `Dependency table: item ${dep.item} depends on non-existent item ${d}`
        );
      }
    }
  }

  // Check dependent tag consistency
  for (const dep of deps) {
    if (!itemsWithDepTag.has(dep.item)) {
      result.addWarning(
        `Item ${dep.item} is in dependency table but missing 'dependent' tag`
      );
    }
  }

  for (const num of itemsWithDepTag) {
    if (!itemsInTable.has(num)) {
      result.addWarning(
        `Item ${num} has 'dependent' tag but is not in dependency table`
      );
    }
  }

  // Check for circular dependencies
  const graph = {};
  for (const dep of deps) {
    graph[dep.item] = dep.dependsOn;
  }
  detectCycles(graph, result);
}

function detectCycles(graph, result) {
  const visited = new Set();
  const inStack = new Set();

  function dfs(node, path) {
    if (inStack.has(node)) {
      const cycleStart = path.indexOf(node);
      const cycle = path.slice(cycleStart).concat(node);
      result.addError(
        `Circular dependency detected: ${cycle.join(" -> ")}`
      );
      return true;
    }
    if (visited.has(node)) return false;

    visited.add(node);
    inStack.add(node);
    path.push(node);

    for (const dep of graph[node] || []) {
      if (dfs(dep, path)) return true;
    }

    path.pop();
    inStack.delete(node);
    return false;
  }

  for (const node of Object.keys(graph)) {
    if (!visited.has(node)) {
      dfs(node, []);
    }
  }
}

function validateAnnexureTags(items, sections, result) {
  const annexureNames = itemLinkedAnnexureNames(sections);

  const itemsWithAnnexureTag = items.filter((i) => i.hasAnnexure);

  if (itemsWithAnnexureTag.length > 0 && annexureNames.length === 0) {
    result.addWarning(
      "Items have 'annexure' tag but no Annexure sections exist"
    );
  }

  if (annexureNames.length > 0 && itemsWithAnnexureTag.length === 0) {
    result.addWarning(
      "Annexure sections exist but no items have the 'annexure' tag"
    );
  }

  // Check annexure sections are not empty
  for (const section of sections.filter((s) =>
    s.name.startsWith("Annexure/")
  )) {
    const content = section.lines.filter(
      (l) => l.trim() !== "" && !l.trim().startsWith("<!--")
    );
    if (content.length === 0) {
      result.addWarning(`Annexure section '${section.name}' is empty`);
    }
  }
}

function validateLogs(section, result) {
  if (!section) return;

  const logLines = section.lines.filter(
    (l) => l.trim().startsWith("|") && !l.trim().startsWith("| Date") && !l.trim().startsWith("| ---")
  );

  let lastDate = null;
  for (const line of logLines) {
    const dateMatch = line.match(/\|\s*(\d{4}-\d{2}-\d{2} \d{2}:\d{2})\s*\|/);
    if (dateMatch) {
      const current = new Date(dateMatch[1].replace(" ", "T"));
      if (lastDate && current < lastDate) {
        result.addWarning("Log entries are not in chronological order");
        break;
      }
      lastDate = current;
    }
  }
}

// --- Auto-Fix ---

function fix(filePath) {
  if (!fs.existsSync(filePath)) {
    return { success: false, error: "File not found" };
  }

  const raw = fs.readFileSync(filePath, "utf-8");
  // Parse on LF; write back with the file's own line endings (CRLF on Windows checkouts)
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  let content = raw.replace(/\r\n/g, "\n");
  let lines = content.split("\n");
  const result = new LintResult();
  let modified = false;

  // Fix 0: blank line(s) inside the header block. The template's optional
  // [prev]/[next] line is easily left blank, which breaks header parsing
  // (the schema version is then read as the title).
  {
    let peopleCount = 0;
    while (peopleCount + 1 < lines.length && PERSON_LINE_RE.test(lines[peopleCount + 1].trim())) peopleCount++;
    const typeLine = lines.findIndex((l, i) => i < 4 + peopleCount && /^\[[^\]]+\]$/.test(l.trim()) && !/\[(prev|next):/.test(l));
    if (typeLine >= 0) {
      const start = typeLine + 1;
      let j = start;
      while (j < lines.length && j < start + 3 && lines[j].trim() === "") j++;
      if (j > start && j < lines.length && (/^\d+\.\d+\.\d+$/.test(lines[j].trim()) || /\[(prev|next): WI#\d+\]/.test(lines[j]))) {
        lines.splice(start, j - start);
        content = lines.join("\n");
        result.addFixed("Removed blank line(s) inside the header");
        modified = true;
      }
    }
  }

  // Fix 0b: a v1.1.0 file whose first line is still the v1.0.0 form #NNN
  {
    const h0 = parseHeader(lines);
    if (h0.id && h0.idForm === "#" && usesIdentityHeader(h0.schemaVersion)) {
      lines[h0.idLine] = `WI${h0.id}`;
      content = lines.join("\n");
      result.addFixed(`First line ${h0.id} -> WI${h0.id} (schema ${h0.schemaVersion})`);
      modified = true;
    }
  }

  // Parse current state
  const header = parseHeader(lines);
  const sections = parseSections(lines, header.endLine);
  const workitemsSection = sections.find((s) => s.name === "Workitems");

  if (!workitemsSection) {
    return { success: false, error: "No Workitems section found" };
  }

  const items = parseWorkitems(workitemsSection.lines);
  const depSection = sections.find((s) => s.name === "Dependency Table");
  const deps = depSection ? parseDependencyTable(depSection.lines) : [];
  const depItems = new Set(deps.map((d) => d.item));
  const annexureNames = itemLinkedAnnexureNames(sections);

  // Fix 1: Repair anchors (insert a missing one above its checkbox line)
  for (const item of items) {
    const expectedAnchor = `wi-${item.number.replace(/\./g, "-")}`;
    if (item.anchor === null) {
      const at = content.split(item.line).length - 1 === 1 ? content.indexOf(item.line) : -1;
      if (at >= 0) {
        content = content.slice(0, at) + `<a id="${expectedAnchor}"></a>\n` + content.slice(at);
        result.addFixed(`Added anchor for item ${item.number}: '${expectedAnchor}'`);
        modified = true;
      }
    } else if (item.anchor !== expectedAnchor) {
      const oldAnchor = `<a id="${item.anchor}"></a>`;
      const newAnchor = `<a id="${expectedAnchor}"></a>`;
      content = content.replace(oldAnchor, newAnchor);
      result.addFixed(`Anchor for item ${item.number}: '${item.anchor}' -> '${expectedAnchor}'`);
      modified = true;
    }
  }

  // Fix 2: Add missing 'dependent' tags
  for (const dep of deps) {
    const item = items.find((i) => i.number === dep.item);
    if (item && !item.hasDependent && item.metadata) {
      const oldMeta = item.metadata;
      const newMeta = oldMeta.replace(/`$/, "` | `dependent`");
      // Actually the metadata line ends differently, fix by appending before end
      const cleanOld = oldMeta.trim();
      const cleanNew = cleanOld + " | `dependent`";
      content = content.replace(cleanOld, cleanNew);
      result.addFixed(`Added 'dependent' tag to item ${item.number}`);
      modified = true;
    }
  }

  // Fix 3: Remove orphan 'dependent' tags (item has tag but not in table)
  for (const item of items) {
    if (item.hasDependent && !depItems.has(item.number)) {
      const oldMeta = item.metadata.trim();
      const newMeta = oldMeta.replace(/\s*\|\s*`dependent`/, "");
      if (newMeta !== oldMeta) {
        content = content.replace(oldMeta, newMeta);
        result.addFixed(`Removed orphan 'dependent' tag from item ${item.number}`);
        modified = true;
      }
    }
  }

  // Fix 4: Add missing 'annexure' tags (if annexure sections exist and no items have the tag)
  // This is harder to auto-fix — we don't know which item should get the tag
  // So we just flag it
  if (annexureNames.length > 0) {
    const hasAnnexureTags = items.some((i) => i.hasAnnexure);
    if (!hasAnnexureTags) {
      result.addWarning(
        "Annexure sections exist but no items have the 'annexure' tag — add manually"
      );
    }
  }

  // Fix 5: Fix dependency table anchor references
  if (depSection) {
    const sectionStart = depSection.startLine;
    const sectionEnd = depSection.endLine;

    for (let i = 0; i < lines.length; i++) {
      if (i < sectionStart || i > sectionEnd) continue;
      const line = lines[i];

      // Fix anchor refs in table: [N.N](#wi-N-N) format
      const refs = [...line.matchAll(/\[([\d.]+)\]\(#(wi-[\d-]+)\)/g)];
      for (const ref of refs) {
        const num = ref[1];
        const anchor = ref[2];
        const expectedAnchor = `wi-${num.replace(/\./g, "-")}`;
        if (anchor !== expectedAnchor) {
          const oldRef = `[${num}](#${anchor})`;
          const newRef = `[${num}](#${expectedAnchor})`;
          content = content.replace(oldRef, newRef);
          result.addFixed(`Fixed table ref for ${num}: '${anchor}' -> '${expectedAnchor}'`);
          modified = true;
        }
      }
    }
  }

  // Write back if modified
  if (modified) {
    fs.writeFileSync(filePath, eol === "\n" ? content : content.replace(/\n/g, eol));
  }

  return { success: true, modified, result };
}

// --- Main ---

function lint(filePath) {
  const result = new LintResult();

  if (!fs.existsSync(filePath)) {
    result.addError(`File not found: ${filePath}`);
    return result;
  }

  const content = fs.readFileSync(filePath, "utf-8").replace(/\r\n/g, "\n");
  const lines = content.split("\n");

  // Parse
  const header = parseHeader(lines);
  const sections = parseSections(lines, header.endLine);

  // Validate header
  validateHeader(header, result);

  // Validate section order
  validateSectionOrder(sections, result);

  // Validate workitems
  const workitemsSection = sections.find((s) => s.name === "Workitems");
  let items = [];
  if (workitemsSection) {
    items = parseWorkitems(workitemsSection.lines);
    validateWorkitems(items, result);
  }

  // Validate dependency table
  const depSection = sections.find((s) => s.name === "Dependency Table");
  if (depSection) {
    const deps = parseDependencyTable(depSection.lines);
    validateDependencyTable(deps, items, result);
  } else {
    // Check if any items have dependent tag without a table
    const itemsWithDep = items.filter((i) => i.hasDependent);
    if (itemsWithDep.length > 0) {
      result.addWarning(
        `${itemsWithDep.length} items have 'dependent' tag but no Dependency Table section exists`
      );
    }
  }

  // Validate annexure tags
  validateAnnexureTags(items, sections, result);

  // Validate logs
  const logsSection = sections.find((s) => s.name === "Logs");
  validateLogs(logsSection, result);

  return result;
}

// --- CLI ---

if (require.main === module) {
  const args = process.argv.slice(2);
  const filePath = args.find((a) => !a.startsWith("-"));
  const doFix = args.includes("--fix");

  if (!filePath) {
    console.log("Usage: node linter.js <path-to-wi-file> [--fix]");
    process.exit(1);
  }

  const absPath = path.resolve(filePath);
  const fileName = path.basename(absPath);

  if (doFix) {
    console.log(`Fixing ${fileName}...\n`);
    const fixResult = fix(absPath);
    if (!fixResult.success) {
      console.log(`Error: ${fixResult.error}`);
      process.exit(2);
    }
    if (fixResult.result) {
      console.log(fixResult.result.report());
    }
    if (fixResult.modified) {
      console.log("\nFile updated. Re-running lint...\n");
    }
  }

  console.log(`Linting ${fileName}...\n`);
  const result = lint(absPath);
  console.log(result.report());
  process.exit(result.exitCode);
}

module.exports = { lint, fix, parseHeader, parseSections, parseWorkitems, parseDependencyTable, parsePersonLine, usesIdentityHeader };
