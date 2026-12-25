/**
 * People on a WI (WI#004): who is on it, changed from the CLI.
 *
 *   --assign <user> WI#NNN          add as assignee
 *   --add-coworker <user> WI#NNN    add as co-worker
 *   --add-reviewer <user> WI#NNN    add as reviewer
 *   --unassign <user> WI#NNN        remove (any role except owner)
 *   --reassign <from> <to> WI#NNN   unassign + add in the same role, one step
 *
 * Each change: the ledger event (with who did it), the person line in the header
 * (order: owner, assignees, co-workers, reviewers), a Logs row, and one
 * `.workitems/` commit of the WI file and the ledger. A v1.0.0 WI is first
 * upgraded to the v1.1.0 header (utils/ledger.js upgradeToV110). The owner can
 * never be removed or changed. A person added gets their next personal number;
 * a person removed keeps theirs in the ledger, and it still finds the WI.
 */

const fs = require("fs");
const path = require("path");
const ledger = require("../utils/ledger");
const { currentUser, validUsername, requireNewUsername, SET_HINT } = require("../utils/identity");
const { lookupWI, readWIStatus, appendLogRow, upsertStatusEntry } = require("../utils/wi-utils");

const ADD = { assign: "assignee", "add-coworker": "co-worker", "add-reviewer": "reviewer" };
const EVENT = { assignee: "assigned", "co-worker": "co-worker-added", reviewer: "reviewer-added" };
const RANK = { owner: 0, assignee: 1, "co-worker": 2, reviewer: 3 };
const PERSON_LINE = /^\[([^\]]*)\]\s+\[[^\]]*\]\s+-\s+\[(.*)\]$/;
const pad = (n) => String(n).padStart(3, "0");

class PeopleError extends Error {}

function istDate() {
  return new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
}

/** Header person lines → [{ user, role, text }] (index 1..k of the file). */
function readPersonLines(lines) {
  const out = [];
  for (let i = 1; i < lines.length && PERSON_LINE.test(lines[i].trim()); i++) {
    const m = lines[i].trim().match(PERSON_LINE);
    const role = (m[2].match(/(?:^|\|)\s*role:\s*([\w-]+)/) || [])[1] || "";
    out.push({ user: m[1], role, text: lines[i].trim() });
  }
  return out;
}

function writePersonLines(file, people) {
  const raw = fs.readFileSync(file, "utf-8");
  const crlf = raw.includes("\r\n");
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  const old = readPersonLines(lines).length;
  // stable sort by role rank keeps the order people were added within a role
  const sorted = people.map((p, i) => ({ ...p, i })).sort((a, b) => (RANK[a.role] ?? 9) - (RANK[b.role] ?? 9) || a.i - b.i);
  lines.splice(1, old, ...sorted.map((p) => p.text));
  fs.writeFileSync(file, crlf ? lines.join("\r\n") : lines.join("\n"));
}

/** Every refusal, against the current people [{ user, role }]. Throws PeopleError. */
function check(action, opts, people, wi) {
  const find = (u) => people.find((p) => p.user === u);
  const mustBeRemovable = (u) => {
    const p = find(u);
    if (!p) throw new PeopleError(`${u} is not on ${wi}.`);
    if (p.role === "owner") throw new PeopleError(`${u} is the owner of ${wi}; the owner can never be removed or changed.`);
  };
  const mustBeNew = (u) => {
    if (find(u)) throw new PeopleError(`${u} is already on ${wi} (${find(u).role}). Use --reassign or --unassign.`);
  };
  if (ADD[action]) mustBeNew(opts.user);
  else if (action === "unassign") mustBeRemovable(opts.user);
  else if (action === "reassign") {
    mustBeRemovable(opts.from);
    mustBeNew(opts.to);
  } else throw new PeopleError(`Unknown people action: ${action}`);
}

/**
 * Change who is on a WI.
 *   action: assign | add-coworker | add-reviewer | unassign | reassign
 *   opts: { wiId (project number), user, from, to, identity? }
 * Returns { file, wi, summary, events, upgraded, commit }.
 */
function changePeople(wiRoot, action, opts) {
  const me = opts.identity || currentUser();
  if (!me) throw new PeopleError("No username is stored, so the change cannot say who made it. " + SET_HINT);
  if (!ledger.hasLedger(wiRoot)) throw new PeopleError("This project has no ledger yet. Run workitem --init to start it (it backfills the existing WIs).");

  const names = action === "reassign" ? [opts.from, opts.to] : [opts.user];
  for (const n of names) {
    if (!validUsername(n)) throw new PeopleError(`"${n || ""}" is not a valid username.`);
  }
  const matches = lookupWI(wiRoot, opts.wiId);
  if (!matches.length) throw new PeopleError(`WI#${pad(opts.wiId)} not found.`);
  if (matches.length > 1) throw new PeopleError(`WI#${pad(opts.wiId)} matches several files:\n  ${matches.join("\n  ")}`);
  const file = matches[0];
  const n = parseInt(String(readWIStatus(file).id).replace(/^(WI)?#/i, ""), 10);
  const wi = `WI#${pad(n)}`;

  // Refusals come before any write: check against the people as they are (a
  // v1.0.0 file's only person is the owner from the ledger)
  const headerPeople = readWIStatus(file).people || [];
  const before = headerPeople.length
    ? headerPeople.map((p) => ({ user: p.user, role: p.role }))
    : ledger.readLedger(wiRoot).events.filter((e) => e.event === "created" && parseInt(String(e.wi).replace(/\D/g, ""), 10) === n && e.user).map((e) => ({ user: e.user, role: "owner" }));
  check(action, opts, before, wi);
  const added = action === "reassign" ? opts.to : ADD[action] ? opts.user : null;
  if (added && !ledger.hasUser(wiRoot, added)) {
    try {
      requireNewUsername(added);
    } catch (e) {
      throw new PeopleError(e.message);
    }
  }

  // v1.0.0 → v1.1.0 first (owner from the ledger)
  const up = ledger.upgradeToV110(wiRoot, file);
  if (up.upgraded) appendLogRow(file, `Upgraded to the v1.1.0 identity header (owner ${up.owner.user} WI#${up.owner.number}) to add people`);

  const lines = fs.readFileSync(file, "utf-8").replace(/\r\n/g, "\n").split("\n");
  const people = readPersonLines(lines);
  const find = (u) => people.find((p) => p.user === u);
  const by = me.username;
  const events = [];

  const add = (user, role) => {
    if (find(user)) throw new PeopleError(`${user} is already on ${wi} (${find(user).role}). Use --reassign or --unassign.`);
    const personal = ledger.peekPersonalNumber(wiRoot, user);
    events.push(ledger.appendEvent(wiRoot, { event: EVENT[role], wi: n, user, personal, by }));
    people.push({ user, role, text: `[${user}] [WI#${pad(personal)}] - [role: ${role} | since: ${istDate()}]` });
    return personal;
  };
  const remove = (user) => {
    const p = find(user);
    if (!p) throw new PeopleError(`${user} is not on ${wi}.`);
    if (p.role === "owner") throw new PeopleError(`${user} is the owner of ${wi}; the owner can never be removed or changed.`);
    const personal = (p.text.match(/^\[[^\]]*\]\s+\[WI#(\d+)\]/) || [])[1];
    events.push(ledger.appendEvent(wiRoot, { event: "unassigned", wi: n, user, personal: personal ? Number(personal) : null, by }));
    people.splice(people.indexOf(p), 1);
    return p.role;
  };

  let summary;
  if (ADD[action]) {
    const role = ADD[action];
    const num = add(opts.user, role);
    summary = `${opts.user} added as ${role} (their WI#${pad(num)}) by ${by}`;
  } else if (action === "unassign") {
    const role = remove(opts.user);
    summary = `${opts.user} removed (${role}) by ${by}`;
  } else {
    const role = remove(opts.from);
    const num = add(opts.to, role);
    summary = `${role} reassigned from ${opts.from} to ${opts.to} (their WI#${pad(num)}) by ${by}`;
  }

  writePersonLines(file, people);
  appendLogRow(file, summary);
  try {
    upsertStatusEntry(wiRoot, file);
  } catch {}
  let commit = null;
  try {
    commit = require("./commit").commitPaths(wiRoot, [file, ledger.ledgerPath(wiRoot)], `${wi}: ${summary}`);
  } catch {}
  return { file, wi, summary, events, upgraded: up.upgraded, commit };
}

module.exports = { changePeople, PeopleError, readPersonLines };
