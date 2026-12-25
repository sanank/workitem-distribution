/**
 * Workitem Utilities v1.0.0
 *
 * Core operations for workitem management:
 *   - WI lookup by ID (glob-based)
 *   - WI status reading
 *   - WI listing with filters
 *   - number allocation (delegates to utils/ledger.js; meta.json counter is derived)
 *   - todos.json management
 *
 * Usage:
 *   node wi-utils.js <command> [args]
 *
 * Commands:
 *   lookup <wi-root> <id>                  — Find WI file by ID
 *   status <wi-file>                       — Read WI status
 *   list <wi-root> [--status <s>] [--type <t>]  — List WIs
 *   next-id <wi-root>                      — Get and increment counter
 *   add-todo <wi-root> <wi-id> <file> <fn> <desc>  — Add TODO entry
 *   remove-todo <wi-root> <wi-id> <file> <fn>      — Remove TODO entry
 *   get-todos <wi-root> <wi-id>            — Get TODOs for a WI
 */

const fs = require("fs");
const path = require("path");
const { parseHeader, parseWorkitems, parseSections } = require("../lint/v1.0.0/linter");

// --- Meta Management ---

function readMeta(wiRoot) {
  const metaPath = path.join(wiRoot, "meta.json");
  if (!fs.existsSync(metaPath)) {
    return null;
  }
  try {
    return JSON.parse(fs.readFileSync(metaPath, "utf-8"));
  } catch {
    return null;
  }
}

function writeMeta(wiRoot, meta) {
  const metaPath = path.join(wiRoot, "meta.json");
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2));
}

// Numbers come from the ledger (utils/ledger.js); meta.json's counter is derived.
function getNextId(wiRoot, identity = null) {
  if (!readMeta(wiRoot)) {
    throw new Error(`meta.json not found in ${wiRoot}. Run --init first.`);
  }
  return require("./ledger").allocate(wiRoot, identity).project;
}

function peekNextId(wiRoot) {
  if (!readMeta(wiRoot)) return null;
  return require("./ledger").peekProjectNumber(wiRoot);
}

// --- WI Lookup ---

function lookupWI(wiRoot, id) {
  // Normalize ID — strip "WI#" prefix if present
  const numId = String(id).replace(/^WI#/i, "").padStart(3, "0");
  const shortId = String(parseInt(numId, 10));

  // Glob through date folders
  const dateFolders = listDateFolders(wiRoot);
  const matches = [];

  for (const folder of dateFolders) {
    const files = fs.readdirSync(folder);
    for (const file of files) {
      if (!file.endsWith(".md")) continue;
      // Match NNN_ prefix
      const fileId = file.split("_")[0];
      if (fileId === numId || fileId === shortId || parseInt(fileId, 10) === parseInt(numId, 10)) {
        matches.push(path.join(folder, file));
      }
    }
  }

  return matches;
}

function listDateFolders(wiRoot) {
  if (!fs.existsSync(wiRoot)) return [];

  return fs
    .readdirSync(wiRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory() && /^\d{8}$/.test(d.name))
    .map((d) => path.join(wiRoot, d.name))
    .sort();
}

// --- WI Status ---

function readWIStatus(wiFilePath, options = {}) {
  if (!fs.existsSync(wiFilePath)) {
    return { error: "File not found" };
  }

  const content = fs.readFileSync(wiFilePath, "utf-8").replace(/\r\n/g, "\n");
  const lines = content.split("\n");

  const header = parseHeader(lines);
  const sections = parseSections(lines, header.endLine);
  const workitemsSection = sections.find((s) => s.name === "Workitems");

  let items = [];
  if (workitemsSection) {
    items = parseWorkitems(workitemsSection.lines);
  }

  const totalItems = items.length;
  const completedItems = items.filter((i) => i.completed).length;
  const workItems = items.filter((i) => i.kind === "work-item");
  const completedWorkItems = workItems.filter((i) => i.completed).length;

  // Check completion checks
  const completionSection = sections.find((s) => s.name === "Completion Checks");
  let completionChecks = { total: 0, done: 0 };
  let completionCheckItems = [];
  if (completionSection) {
    const checkLines = completionSection.lines.filter((l) =>
      l.trim().match(/^- \[([ x])\]/)
    );
    completionChecks.total = checkLines.length;
    completionChecks.done = checkLines.filter((l) => l.includes("[x]")).length;
    completionCheckItems = checkLines.map((l) => {
      const m = l.trim().match(/^- \[([ x])\]\s*(.+)$/);
      return m ? { completed: m[1] === "x", label: m[2] } : null;
    }).filter(Boolean);
  }

  // Check for completion note
  const completionNote = sections.find((s) => s.name === "Completion Note");
  const hasCompletionNote =
    completionNote &&
    completionNote.lines.some((l) => l.trim() !== "" && !l.trim().startsWith("<!--"));

  // Derive status
  let status = "unknown";
  if (totalItems === 0) {
    status = "drafting";
  } else if (completedItems === 0) {
    status = "ready";
  } else if (completedItems < totalItems) {
    status = "in-progress";
  } else if (completionChecks.done < completionChecks.total) {
    status = "validating";
  } else if (hasCompletionNote) {
    status = "complete";
  } else {
    status = "validating";
  }

  const result = {
    id: header.id,
    people: peopleFromHeader(header),
    title: header.title,
    type: header.type,
    datetime: header.datetime,
    schemaVersion: header.schemaVersion,
    status,
    progress: {
      items: { total: totalItems, completed: completedItems },
      workItems: { total: workItems.length, completed: completedWorkItems },
      completionChecks,
    },
    hasCompletionNote,
    filePath: wiFilePath,
  };

  if (options.verbose) {
    result.items = items;
    result.completionCheckItems = completionCheckItems;
  }

  return result;
}

/** The v1.1.0 person lines as plain data ([] for a v1.0.0 file). */
function peopleFromHeader(header) {
  return (header.people || []).map((p) => {
    const { role = null, since = null, ...rest } = p.meta || {};
    const person = { user: p.user, number: p.number, role, since };
    if (Object.keys(rest).length) person.meta = rest;
    return person;
  });
}

/**
 * How a WI is named in output: the project number, and for a v1.1.0 file the
 * owner's personal number too — "WI#123 · [sanan] WI#007". Works on a
 * readWIStatus result or a status.json entry.
 */
function formatWIRef(s) {
  const n = String((s && s.id) || "").replace(/^(WI)?#/, "");
  const owner = ((s && s.people) || []).find((p) => p.role === "owner");
  return owner && owner.number ? `WI#${n} · [${owner.user}] WI#${owner.number}` : `WI#${n}`;
}

// --- WI Listing ---

function listWIs(wiRoot, filters = {}) {
  const dateFolders = listDateFolders(wiRoot);
  const results = [];

  for (const folder of dateFolders) {
    const files = fs.readdirSync(folder).filter((f) => f.endsWith(".md"));
    for (const file of files) {
      const filePath = path.join(folder, file);
      const status = readWIStatus(filePath);

      if (filters.status && status.status !== filters.status) continue;
      if (filters.type && status.type !== filters.type) continue;
      if (filters.date) {
        const folderDate = path.basename(folder);
        if (folderDate !== filters.date) continue;
      }

      results.push(status);
    }
  }

  return results;
}

// --- TODO Management ---

function readTodos(wiRoot) {
  const todosPath = path.join(wiRoot, "todos.json");
  if (!fs.existsSync(todosPath)) return {};
  try {
    return JSON.parse(fs.readFileSync(todosPath, "utf-8"));
  } catch {
    return {};
  }
}

function writeTodos(wiRoot, todos) {
  const todosPath = path.join(wiRoot, "todos.json");
  fs.writeFileSync(todosPath, JSON.stringify(todos, null, 2));
}

function addTodo(wiRoot, wiId, file, fn, description) {
  const todos = readTodos(wiRoot);
  const key = `WI#${wiId}`;
  if (!todos[key]) todos[key] = [];

  // Avoid duplicates
  const exists = todos[key].some(
    (t) => t.file === file && t.fn === fn
  );
  if (!exists) {
    todos[key].push({ file, fn, description });
  }

  writeTodos(wiRoot, todos);
  return todos[key];
}

function removeTodo(wiRoot, wiId, file, fn) {
  const todos = readTodos(wiRoot);
  const key = `WI#${wiId}`;
  if (!todos[key]) return [];

  todos[key] = todos[key].filter(
    (t) => !(t.file === file && t.fn === fn)
  );

  if (todos[key].length === 0) {
    delete todos[key];
  }

  writeTodos(wiRoot, todos);
  return todos[key] || [];
}

function getTodos(wiRoot, wiId) {
  const todos = readTodos(wiRoot);
  const key = `WI#${wiId}`;
  return todos[key] || [];
}

// --- Group Management ---

function normalizeWIKey(id) {
  const num = String(id).replace(/^WI#/i, "");
  return `WI#${String(parseInt(num, 10)).padStart(3, "0")}`;
}

function readGroups(wiRoot) {
  const p = path.join(wiRoot, "group.json");
  if (!fs.existsSync(p)) return {};
  try {
    return JSON.parse(fs.readFileSync(p, "utf-8"));
  } catch {
    return {};
  }
}

function writeGroups(wiRoot, groups) {
  fs.writeFileSync(path.join(wiRoot, "group.json"), JSON.stringify(groups, null, 2));
}

function addToGroup(wiRoot, wiId, groupName) {
  const name = String(groupName).trim();
  if (!name) throw new Error("Group name cannot be empty");
  const key = normalizeWIKey(wiId);
  const groups = readGroups(wiRoot);
  if (!groups[name]) groups[name] = [];
  if (groups[name].includes(key)) {
    return { groups, added: false, name, key };
  }
  groups[name].push(key);
  writeGroups(wiRoot, groups);
  return { groups, added: true, name, key };
}

function removeFromGroup(wiRoot, wiId, groupName) {
  const name = String(groupName).trim();
  const key = normalizeWIKey(wiId);
  const groups = readGroups(wiRoot);
  if (!groups[name]) return { groups, removed: false };
  const before = groups[name].length;
  groups[name] = groups[name].filter((k) => k !== key);
  if (groups[name].length === 0) delete groups[name];
  const removed = groups[name] ? before > groups[name].length : before > 0;
  if (removed) writeGroups(wiRoot, groups);
  return { groups, removed };
}

function getWIsInGroup(wiRoot, groupName) {
  const groups = readGroups(wiRoot);
  return groups[String(groupName).trim()] || [];
}

function getGroupsForWI(wiRoot, wiId) {
  const key = normalizeWIKey(wiId);
  const groups = readGroups(wiRoot);
  return Object.entries(groups)
    .filter(([, ids]) => ids.includes(key))
    .map(([name]) => name);
}

function listGroups(wiRoot) {
  const groups = readGroups(wiRoot);
  return Object.keys(groups).sort();
}

// --- Status Index ---

function readStatusIndex(wiRoot) {
  const p = path.join(wiRoot, "status.json");
  if (!fs.existsSync(p)) return {};
  try {
    return JSON.parse(fs.readFileSync(p, "utf-8"));
  } catch {
    return {};
  }
}

function writeStatusIndex(wiRoot, index) {
  fs.writeFileSync(path.join(wiRoot, "status.json"), JSON.stringify(index, null, 2));
}

function statusEntryFromWI(wiFilePath) {
  const s = readWIStatus(wiFilePath);
  return {
    id: s.id,
    title: s.title,
    type: s.type,
    people: s.people || [],
    status: s.status,
    progress: s.progress,
    file: wiFilePath,
    updatedAt: new Date().toISOString(),
  };
}

/** Two status entries match when they differ at most in updatedAt. */
function sameEntry(a, b) {
  if (!a || !b) return false;
  const { updatedAt: _a, ...x } = a;
  const { updatedAt: _b, ...y } = b;
  return JSON.stringify(x) === JSON.stringify(y);
}

function upsertStatusEntry(wiRoot, wiFilePath) {
  const index = readStatusIndex(wiRoot);
  const entry = statusEntryFromWI(wiFilePath);
  if (!entry.id) return index;
  const key = normalizeWIKey(entry.id.replace(/^#/, ""));
  // keep updatedAt (and the file) unchanged when nothing else changed
  if (sameEntry(index[key], entry)) return index;
  index[key] = entry;
  writeStatusIndex(wiRoot, index);
  return index;
}

function removeStatusEntry(wiRoot, wiId) {
  const index = readStatusIndex(wiRoot);
  const key = normalizeWIKey(wiId);
  if (index[key]) {
    delete index[key];
    writeStatusIndex(wiRoot, index);
  }
  return index;
}

function refreshStatusIndex(wiRoot) {
  const before = readStatusIndex(wiRoot);
  const index = {};
  const dateFolders = listDateFolders(wiRoot);
  const liveKeys = new Set();

  for (const folder of dateFolders) {
    const files = fs.readdirSync(folder).filter((f) => f.endsWith(".md"));
    for (const file of files) {
      const filePath = path.join(folder, file);
      const entry = statusEntryFromWI(filePath);
      if (!entry.id) continue;
      const key = normalizeWIKey(entry.id.replace(/^#/, ""));
      index[key] = sameEntry(before[key], entry) ? before[key] : entry;
      liveKeys.add(key);
    }
  }
  writeStatusIndex(wiRoot, index);

  // Prune dead WI keys from group.json
  const groups = readGroups(wiRoot);
  let groupsDirty = false;
  for (const [name, ids] of Object.entries(groups)) {
    const kept = ids.filter((k) => liveKeys.has(normalizeWIKey(k)));
    if (kept.length !== ids.length) {
      if (kept.length === 0) delete groups[name];
      else groups[name] = kept;
      groupsDirty = true;
    }
  }
  if (groupsDirty) writeGroups(wiRoot, groups);

  return { index, groupsDirty, count: liveKeys.size };
}

// --- Restricted Branches ---

const DEFAULT_RESTRICTED_BRANCHES = ["main", "master"];

function readRestrictedBranches(wiRoot) {
  const meta = readMeta(wiRoot);
  if (!meta) return DEFAULT_RESTRICTED_BRANCHES.slice();
  if (Array.isArray(meta.restrictedBranches)) return meta.restrictedBranches.slice();
  return DEFAULT_RESTRICTED_BRANCHES.slice();
}

function resolveRestrictedBranches(existing, restrictAdd = [], unrestrictRemove = []) {
  const base = Array.isArray(existing) && existing.length ? existing.slice() : DEFAULT_RESTRICTED_BRANCHES.slice();
  const set = new Set(base);
  for (const b of restrictAdd) {
    const v = String(b).trim();
    if (v) set.add(v);
  }
  for (const b of unrestrictRemove) {
    set.delete(String(b).trim());
  }
  return Array.from(set);
}

// --- WI File Generation ---

function generateWIFileName(id, title) {
  const paddedId = String(id).padStart(3, "0");
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "_")
    .replace(/_+/g, "_")
    .substring(0, 50)
    .replace(/_$/, "");

  // Titles with no ASCII letters/digits (e.g. non-Latin scripts) would yield "NNN_.md"
  return `${paddedId}_${slug || "untitled"}.md`;
}

function ensureDateFolder(wiRoot) {
  const now = new Date();
  const dateStr =
    String(now.getFullYear()) +
    String(now.getMonth() + 1).padStart(2, "0") +
    String(now.getDate()).padStart(2, "0");

  const folderPath = path.join(wiRoot, dateStr);
  if (!fs.existsSync(folderPath)) {
    fs.mkdirSync(folderPath, { recursive: true });
  }

  return { folderPath, dateStr };
}

function formatDateTime() {
  const now = new Date();
  // Format as IST (UTC+5:30)
  const istOffset = 5.5 * 60 * 60 * 1000;
  const ist = new Date(now.getTime() + istOffset);

  const year = ist.getUTCFullYear();
  const month = String(ist.getUTCMonth() + 1).padStart(2, "0");
  const day = String(ist.getUTCDate()).padStart(2, "0");
  const hours = String(ist.getUTCHours()).padStart(2, "0");
  const minutes = String(ist.getUTCMinutes()).padStart(2, "0");

  return `${year}-${month}-${day} ${hours}:${minutes} IST`;
}

function formatDateTimeShort() {
  return formatDateTime().replace(/ IST$/, "");
}

function appendLogRow(wiFilePath, summary) {
  if (!fs.existsSync(wiFilePath)) return false;
  const content = fs.readFileSync(wiFilePath, "utf-8");
  const lines = content.split("\n");

  // Locate Logs section
  let logStart = -1;
  let logEnd = lines.length;
  for (let i = 0; i < lines.length; i++) {
    if (/^##\s+Logs\s*$/.test(lines[i])) {
      logStart = i;
    } else if (logStart !== -1 && /^##\s+/.test(lines[i])) {
      logEnd = i;
      break;
    }
  }
  if (logStart === -1) return false;

  // Find last table row inside Logs section (line starting with | and not |---|)
  let lastRow = -1;
  for (let i = logStart + 1; i < logEnd; i++) {
    const t = lines[i].trim();
    if (t.startsWith("|") && !/^\|\s*-+/.test(t)) {
      lastRow = i;
    }
  }

  const newRow = `| ${formatDateTimeShort()} | ${summary} |`;
  if (lastRow === -1) {
    // Section has no table — bail (caller should know)
    return false;
  }

  lines.splice(lastRow + 1, 0, newRow);
  fs.writeFileSync(wiFilePath, lines.join("\n"));
  return true;
}

// --- CLI ---

if (require.main === module) {
  const args = process.argv.slice(2);
  const command = args[0];

  switch (command) {
    case "lookup": {
      const wiRoot = args[1];
      const id = args[2];
      if (!wiRoot || !id) {
        console.log("Usage: wi-utils lookup <wi-root> <id>");
        process.exit(1);
      }
      const matches = lookupWI(path.resolve(wiRoot), id);
      if (matches.length === 0) {
        console.log(`WI#${id} not found.`);
        process.exit(1);
      }
      for (const m of matches) console.log(m);
      break;
    }

    case "status": {
      const wiFile = args[1];
      if (!wiFile) {
        console.log("Usage: wi-utils status <wi-file>");
        process.exit(1);
      }
      const status = readWIStatus(path.resolve(wiFile));
      console.log(JSON.stringify(status, null, 2));
      break;
    }

    case "list": {
      const wiRoot = args[1];
      const filters = {};
      for (let i = 2; i < args.length; i += 2) {
        if (args[i] === "--status") filters.status = args[i + 1];
        if (args[i] === "--type") filters.type = args[i + 1];
        if (args[i] === "--date") filters.date = args[i + 1];
      }
      if (!wiRoot) {
        console.log("Usage: wi-utils list <wi-root> [--status <s>] [--type <t>] [--date <d>]");
        process.exit(1);
      }
      const wis = listWIs(path.resolve(wiRoot), filters);
      if (wis.length === 0) {
        console.log("No workitems found.");
      } else {
        for (const wi of wis) {
          const pct = wi.progress.items.total > 0
            ? Math.round((wi.progress.items.completed / wi.progress.items.total) * 100)
            : 0;
          console.log(
            `${wi.id || "?"} | ${wi.status.padEnd(12)} | ${pct}% | ${wi.title || "Untitled"}`
          );
        }
      }
      break;
    }

    case "next-id": {
      const wiRoot = args[1];
      if (!wiRoot) {
        console.log("Usage: wi-utils next-id <wi-root>");
        process.exit(1);
      }
      const id = getNextId(path.resolve(wiRoot), require("./identity").currentUser());
      console.log(id);
      break;
    }

    case "add-todo": {
      const [, wiRoot, wiId, file, fn, ...descParts] = args;
      const desc = descParts.join(" ");
      if (!wiRoot || !wiId || !file || !fn || !desc) {
        console.log("Usage: wi-utils add-todo <wi-root> <wi-id> <file> <fn> <desc>");
        process.exit(1);
      }
      const todos = addTodo(path.resolve(wiRoot), wiId, file, fn, desc);
      console.log(JSON.stringify(todos, null, 2));
      break;
    }

    case "remove-todo": {
      const [, wiRoot, wiId, file, fn] = args;
      if (!wiRoot || !wiId || !file || !fn) {
        console.log("Usage: wi-utils remove-todo <wi-root> <wi-id> <file> <fn>");
        process.exit(1);
      }
      removeTodo(path.resolve(wiRoot), wiId, file, fn);
      console.log("Removed.");
      break;
    }

    case "get-todos": {
      const wiRoot = args[1];
      const wiId = args[2];
      if (!wiRoot || !wiId) {
        console.log("Usage: wi-utils get-todos <wi-root> <wi-id>");
        process.exit(1);
      }
      const todos = getTodos(path.resolve(wiRoot), wiId);
      console.log(JSON.stringify(todos, null, 2));
      break;
    }

    default:
      console.log("Commands: lookup, status, list, next-id, add-todo, remove-todo, get-todos");
      process.exit(1);
  }
}

/**
 * The closing question of a finished WI: were its architecture decisions recorded?
 * @returns {"done"|"open"|"missing"|null}  null: the WI still has open items, so it isn't closing
 */
function decisionsCheck(wiFilePath) {
  const st = readWIStatus(wiFilePath, { verbose: true });
  if (st.error || !st.progress.items.total || st.progress.items.completed < st.progress.items.total) return null;
  const check = (st.completionCheckItems || []).find((c) => /architecture decisions/i.test(c.label));
  return !check ? "missing" : check.completed ? "done" : "open";
}

module.exports = {
  decisionsCheck,
  formatWIRef,
  peopleFromHeader,
  readMeta,
  writeMeta,
  getNextId,
  peekNextId,
  lookupWI,
  listDateFolders,
  readWIStatus,
  listWIs,
  readTodos,
  writeTodos,
  addTodo,
  removeTodo,
  getTodos,
  generateWIFileName,
  ensureDateFolder,
  formatDateTime,
  formatDateTimeShort,
  appendLogRow,
  normalizeWIKey,
  readGroups,
  writeGroups,
  addToGroup,
  removeFromGroup,
  getWIsInGroup,
  getGroupsForWI,
  listGroups,
  readStatusIndex,
  writeStatusIndex,
  upsertStatusEntry,
  removeStatusEntry,
  refreshStatusIndex,
  readRestrictedBranches,
  resolveRestrictedBranches,
  DEFAULT_RESTRICTED_BRANCHES,
};
