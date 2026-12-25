/**
 * The WI ledger — .workitems/ledger.jsonl (.workitems/<project>/ledger.jsonl in a monorepo).
 *
 * One JSON object per line, append-only, never edited. It records every WI's
 * numbers and every change of who is on it:
 *
 *   {"event":"created","wi":"WI#019","user":"sanan","userId":"","personal":"WI#019","by":"sanan","at":"2026-12-21T15:02:00+05:30"}
 *
 * Events: created, assigned, co-worker-added, reviewer-added, unassigned.
 * (reserved / released — offline blocks — come with WI#018.)
 *
 * Numbers come from it: the next project number is the highest seen (ledger,
 * files on disk, the meta.json counter) + 1; the next personal number is the
 * user's highest personal number + 1. Nothing is ever reused. meta.json's
 * counter is derived — written after each allocation for display only.
 *
 * The ledger exists once a project has been backfilled (`--init` repair with a
 * stored username). Before that, allocation works as before (counter only) and
 * new WIs are written as v1.1.0 only when a username is stored and the ledger exists.
 */

const fs = require("fs");
const path = require("path");
const { readMeta, writeMeta, listDateFolders, readWIStatus } = require("./wi-utils");

const LEDGER = "ledger.jsonl";
const EVENTS = ["created", "assigned", "co-worker-added", "reviewer-added", "unassigned"];
const ROLE_OF = { created: "owner", assigned: "assignee", "co-worker-added": "co-worker", "reviewer-added": "reviewer" };

const ledgerPath = (wiRoot) => path.join(wiRoot, LEDGER);
const hasLedger = (wiRoot) => fs.existsSync(ledgerPath(wiRoot));
const pad = (n) => String(n).padStart(3, "0");
const wiRef = (n) => `WI#${pad(n)}`;
const numOf = (ref) => {
  const m = String(ref == null ? "" : ref).match(/^(?:WI)?#?(\d+)$/i);
  return m ? parseInt(m[1], 10) : null;
};

/** ISO time with the IST offset, the way WI headers and logs count time. */
function istIso(date = new Date()) {
  const t = new Date(date.getTime() + 330 * 60000).toISOString().slice(0, 19);
  return `${t}+05:30`;
}

/** Read the ledger. Returns { events: [{...row, line}], problems: [{line, message}] }. */
function readLedger(wiRoot) {
  const events = [];
  const problems = [];
  if (!hasLedger(wiRoot)) return { events, problems };
  const lines = fs.readFileSync(ledgerPath(wiRoot), "utf-8").split(/\r?\n/);
  lines.forEach((text, i) => {
    if (!text.trim()) return;
    let row;
    try {
      row = JSON.parse(text);
    } catch {
      problems.push({ line: i + 1, message: "not valid JSON" });
      return;
    }
    if (!row || !EVENTS.includes(row.event)) problems.push({ line: i + 1, message: `unknown event '${row && row.event}'` });
    else if (numOf(row.wi) == null) problems.push({ line: i + 1, message: `bad wi '${row.wi}'` });
    else events.push({ ...row, line: i + 1 });
  });
  return { events, problems };
}

/** Append one event (fills userId and at). Creates the file when missing. */
function appendEvent(wiRoot, row) {
  if (!EVENTS.includes(row.event)) throw new Error(`Unknown ledger event: ${row.event}`);
  const full = { event: row.event, wi: wiRef(numOf(row.wi)), user: row.user == null ? null : row.user, userId: row.userId || "", personal: row.personal ? wiRef(numOf(row.personal)) : null, by: row.by == null ? null : row.by, at: row.at || istIso() };
  fs.appendFileSync(ledgerPath(wiRoot), JSON.stringify(full) + "\n");
  return full;
}

/** Current people per WI = replay of its events in order. Map "WI#019" → [{ user, number, role }]. */
function replay(events) {
  const wis = new Map();
  for (const e of events) {
    const key = wiRef(numOf(e.wi));
    if (!wis.has(key)) wis.set(key, []);
    const people = wis.get(key);
    if (e.event === "unassigned") {
      const i = people.findIndex((p) => p.user === e.user && p.role !== "owner");
      if (i >= 0) people.splice(i, 1);
    } else if (e.user) {
      people.push({ user: e.user, number: numOf(e.personal), role: ROLE_OF[e.event] });
    }
  }
  return wis;
}

/** Project numbers of the WI files on disk. */
function diskNumbers(wiRoot) {
  const out = [];
  for (const folder of listDateFolders(wiRoot)) {
    for (const f of fs.readdirSync(folder)) {
      const m = f.match(/^(\d+)_.*\.md$/);
      if (m) out.push({ number: parseInt(m[1], 10), file: path.join(folder, f) });
    }
  }
  return out;
}

/** The next project number, without taking it. */
function peekProjectNumber(wiRoot) {
  const { events } = readLedger(wiRoot);
  const meta = readMeta(wiRoot) || {};
  const seen = [meta.counter || 0, ...events.map((e) => numOf(e.wi)), ...diskNumbers(wiRoot).map((d) => d.number)];
  return Math.max(0, ...seen) + 1;
}

/** The user's next personal number in this project, without taking it. */
function peekPersonalNumber(wiRoot, user) {
  const { events } = readLedger(wiRoot);
  const mine = events.filter((e) => e.user === user && e.personal).map((e) => numOf(e.personal));
  return Math.max(0, ...mine) + 1;
}

/**
 * Take the next project number (and the creator's personal number).
 *   identity: { username, userId? } or null
 * With a ledger: appends the `created` row — the number is spent even if the
 * draft is abandoned. Without one: counter only, as before. meta.counter is
 * written either way (derived, for display).
 * Returns { project, personal, user, v110 } — v110: write the WI as v1.1.0.
 */
function allocate(wiRoot, identity) {
  const meta = readMeta(wiRoot);
  if (!meta) throw new Error(`meta.json not found in ${wiRoot}`);
  const project = peekProjectNumber(wiRoot);
  const user = (identity && identity.username) || null;
  let personal = null;
  if (hasLedger(wiRoot)) {
    personal = user ? peekPersonalNumber(wiRoot, user) : null;
    appendEvent(wiRoot, { event: "created", wi: project, user, userId: identity && identity.userId, personal, by: user });
  }
  writeMeta(wiRoot, { ...meta, counter: project });
  return { project, personal, user, v110: !!(user && personal) };
}

/** "2026-11-17 18:12 IST" → "2026-11-17T18:12:00+05:30" (null when it does not parse). */
function headerTimeToIso(dt) {
  const m = String(dt || "").match(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}) IST$/);
  return m ? `${m[1]}T${m[2]}:00+05:30` : null;
}

/**
 * Write a `created` row for every WI file without one, in project-number order.
 * Owner: the file's v1.1.0 owner line, else the stored username with personal =
 * project number (solo). Without a stored username nothing is written and the
 * ledger is not created.
 * Returns { added: [numbers], skipped: reason|null }.
 */
function backfill(wiRoot, identity) {
  const user = (identity && identity.username) || null;
  const { events } = readLedger(wiRoot);
  const have = new Set(events.filter((e) => e.event === "created").map((e) => numOf(e.wi)));
  const todo = diskNumbers(wiRoot)
    .filter((d) => !have.has(d.number))
    .sort((a, b) => a.number - b.number)
    .map((d) => ({ ...d, st: readWIStatus(d.file) }));
  // The username is required even when every file names its owner: it is who runs
  // the backfill, and a ledger is only started by a known user.
  if (!user) return { added: [], skipped: "no username stored" };

  const added = [];
  for (const d of todo) {
    if (have.has(d.number)) continue; // duplicate file numbers: one row
    const owner = (d.st.people || []).find((p) => p.role === "owner");
    const at = headerTimeToIso(d.st.datetime) || istIso();
    if (owner) {
      appendEvent(wiRoot, { event: "created", wi: d.number, user: owner.user, personal: numOf(owner.number), by: user, at });
      for (const p of d.st.people.filter((x) => x.role !== "owner")) {
        const ev = { assignee: "assigned", "co-worker": "co-worker-added", reviewer: "reviewer-added" }[p.role];
        if (ev) appendEvent(wiRoot, { event: ev, wi: d.number, user: p.user, personal: numOf(p.number), by: user, at: p.since ? `${p.since}T00:00:00+05:30` : at });
      }
    } else {
      appendEvent(wiRoot, { event: "created", wi: d.number, user, personal: d.number, by: user, at });
    }
    have.add(d.number);
    added.push(d.number);
  }
  if (!hasLedger(wiRoot)) fs.writeFileSync(ledgerPath(wiRoot), ""); // nothing to add: an empty, ready ledger
  return { added, skipped: null };
}

/** meta.counter derived from the ledger and the files — never lowered, so a spent number is never handed out again. */
function rebuildCounter(wiRoot) {
  const meta = readMeta(wiRoot) || {};
  const { events } = readLedger(wiRoot);
  const counter = Math.max(meta.counter || 0, ...events.map((e) => numOf(e.wi)), ...diskNumbers(wiRoot).map((d) => d.number));
  if (counter !== meta.counter) writeMeta(wiRoot, { ...meta, counter });
  return counter;
}

/**
 * Project-wide checks (`--lint` with no id). Only when the ledger exists.
 *   - every WI file has a `created` row
 *   - a v1.1.0 header's people match the ledger's replay (user, number, role)
 *   - no duplicate project numbers (files or created rows) or personal numbers per user
 * Returns { errors: [], warnings: [] }.
 */
function checkLedger(wiRoot) {
  const errors = [];
  const warnings = [];
  if (!hasLedger(wiRoot)) return { errors, warnings, skipped: true };
  const { events, problems } = readLedger(wiRoot);
  for (const p of problems) errors.push(`ledger.jsonl line ${p.line}: ${p.message}`);

  const created = events.filter((e) => e.event === "created");
  const createdCount = new Map();
  for (const e of created) createdCount.set(numOf(e.wi), (createdCount.get(numOf(e.wi)) || 0) + 1);
  for (const [n, c] of createdCount) if (c > 1) errors.push(`${wiRef(n)} has ${c} 'created' rows in the ledger`);

  const disk = diskNumbers(wiRoot);
  const diskCount = new Map();
  for (const d of disk) diskCount.set(d.number, (diskCount.get(d.number) || 0) + 1);
  for (const [n, c] of diskCount) if (c > 1) errors.push(`${wiRef(n)}: ${c} WI files share this project number`);

  // personal numbers: unique per user
  const personalSeen = new Map();
  for (const e of events) {
    if (!e.user || !e.personal || e.event === "unassigned") continue;
    const k = `${e.user} ${numOf(e.personal)}`;
    const prev = personalSeen.get(k);
    if (prev && prev !== numOf(e.wi)) errors.push(`[${e.user}] ${wiRef(numOf(e.personal))} is given to both ${wiRef(prev)} and ${wiRef(numOf(e.wi))}`);
    else personalSeen.set(k, numOf(e.wi));
  }

  const people = replay(events);
  for (const d of disk) {
    const name = path.basename(d.file);
    if (!createdCount.has(d.number)) {
      errors.push(`${name}: no 'created' row in ledger.jsonl (run workitem --init to backfill)`);
      continue;
    }
    const st = readWIStatus(d.file);
    const header = st.people || [];
    if (!header.length) continue; // v1.0.0: no people in the header to compare
    const want = people.get(wiRef(d.number)) || [];
    const key = (p) => `${p.role}:${p.user}:${numOf(p.number)}`;
    const a = header.map(key).sort();
    const b = want.map(key).sort();
    if (a.join("|") !== b.join("|")) {
      errors.push(`${name}: header people (${a.join(", ") || "none"}) differ from the ledger (${b.join(", ") || "none"})`);
    }
  }
  for (const n of createdCount.keys()) {
    if (!diskCount.has(n)) warnings.push(`${wiRef(n)}: 'created' in the ledger but no WI file (number spent, never reused)`);
  }
  return { errors, warnings };
}

module.exports = {
  LEDGER,
  EVENTS,
  ledgerPath,
  hasLedger,
  readLedger,
  appendEvent,
  replay,
  allocate,
  peekProjectNumber,
  peekPersonalNumber,
  backfill,
  rebuildCounter,
  checkLedger,
  headerTimeToIso,
  istIso,
};

// --- Writing a new WI's header ---

const PERSON_LINE = /^\[[^\]]*\]\s+\[[^\]]*\]\s+-\s+\[.*\]$/;
const VERSION_LINE = /^\d+\.\d+\.\d+$/;

/**
 * Put an allocation into a drafted WI's header lines (in place; returns lines).
 * v110 → line 1 `WI#NNN`, one owner line `[user] [WI#ppp] - [role: owner]`, version 1.1.0.
 * else → line 1 `#NNN`, no person lines, version 1.0.0 (as before WI#002).
 * Works on drafts written from either template.
 */
function applyNumbers(lines, alloc) {
  let end = lines.findIndex((l) => !l.trim());
  if (end < 0) end = lines.length;
  let i = 1;
  while (i < end && PERSON_LINE.test(lines[i].trim())) i++;
  const owner = alloc.v110 ? [`[${alloc.user}] [${wiRef(alloc.personal)}] - [role: owner]`] : [];
  lines.splice(1, i - 1, ...owner);
  lines[0] = alloc.v110 ? wiRef(alloc.project) : `#${pad(alloc.project)}`;
  end += owner.length - (i - 1);
  for (let j = 1; j < end; j++) {
    if (VERSION_LINE.test(lines[j].trim())) {
      lines[j] = alloc.v110 ? "1.1.0" : "1.0.0";
      break;
    }
  }
  return lines;
}

/** Whether new WIs in this project are written as v1.1.0 (a username is stored and the ledger exists). */
function writesV110(wiRoot, identity) {
  return !!(identity && identity.username && hasLedger(wiRoot));
}

module.exports.applyNumbers = applyNumbers;
module.exports.writesV110 = writesV110;

/**
 * Upgrade one v1.0.0 WI file to the v1.1.0 identity header in place: line 1
 * `WI#NNN`, the owner line from the ledger's `created` row, version 1.1.0.
 * Shared by the people commands (WI#004) and the bulk --upgrade (WI#005).
 * Returns { upgraded: bool, owner } — false when the file already has person lines.
 * Throws when the ledger has no `created` row with an owner for it.
 */
function upgradeToV110(wiRoot, file) {
  const st = readWIStatus(file);
  if ((st.people || []).length) return { upgraded: false, owner: st.people.find((p) => p.role === "owner") || null };
  const n = parseInt(String(st.id || "").replace(/^(WI)?#/i, ""), 10);
  const created = readLedger(wiRoot).events.find((e) => e.event === "created" && numOf(e.wi) === n);
  if (!created || !created.user || !created.personal) {
    throw new Error(`${wiRef(n)} has no owner in ledger.jsonl — run workitem --init (with a stored username) to backfill it.`);
  }
  const raw = fs.readFileSync(file, "utf-8");
  const crlf = raw.includes("\r\n");
  const lines = applyNumbers(raw.replace(/\r\n/g, "\n").split("\n"), { v110: true, project: n, personal: numOf(created.personal), user: created.user });
  fs.writeFileSync(file, crlf ? lines.join("\r\n") : lines.join("\n"));
  return { upgraded: true, owner: { user: created.user, number: pad(numOf(created.personal)), role: "owner" } };
}

/** Former people: ledger rows giving `user` personal number n on a WI they are no longer on. Returns project numbers. */
function formerProjectNumbers(wiRoot, user, n) {
  const { events } = readLedger(wiRoot);
  const nums = events.filter((e) => e.user === user && e.event !== "unassigned" && numOf(e.personal) === n).map((e) => numOf(e.wi));
  return [...new Set(nums)];
}

module.exports.upgradeToV110 = upgradeToV110;
module.exports.formerProjectNumbers = formerProjectNumbers;

/** Is this username in the project's ledger, as someone on a WI or as the author of a change? */
function hasUser(wiRoot, name) {
  return readLedger(wiRoot).events.some((e) => e.user === name || e.by === name);
}
module.exports.hasUser = hasUser;
