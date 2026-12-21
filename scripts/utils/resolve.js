/**
 * WI number resolution — what "WI#NNN" means on the command line.
 *
 *   WI#NNN                  my personal number (falls back to the project number, with a note)
 *   --team WI#NNN           the project number (file names and file contents use these)
 *   --user <name> WI#NNN    that person's personal number
 *   --me WI#NNN             my personal number, explicitly (= --user <myself>)
 *
 * Personal numbers come from v1.1.0 person lines ("[sanan] [WI#007] - [role: owner]").
 * A file without person lines (v1.0.0, a solo project) uses the project number as
 * everyone's personal number, so solo projects behave exactly as before.
 *
 * Guard: when the plain form finds my personal WI#NNN and project WI#NNN and they
 * are different WIs, commands that change things refuse until --team or --me is
 * given; read commands show both.
 *
 * lookupWI() stays the project-number lookup (connect and internal callers use it);
 * the CLI resolves the typed number once, then works with the project number.
 */

const path = require("path");
const { lookupWI, listDateFolders, readWIStatus } = require("./wi-utils");
const fs = require("fs");

const numOf = (id) => {
  const m = String(id == null ? "" : id).trim().match(/^(?:WI)?#?(\d+)$/i);
  return m ? parseInt(m[1], 10) : null;
};
const projectNum = (st) => parseInt(String(st.id || "").replace(/^(WI)?#/i, ""), 10);

/** Every WI file with its project number and people. */
function allWIs(wiRoot) {
  const out = [];
  for (const folder of listDateFolders(wiRoot)) {
    for (const f of fs.readdirSync(folder)) {
      if (!f.endsWith(".md") || !/^\d+_/.test(f)) continue;
      const file = path.join(folder, f);
      const st = readWIStatus(file);
      if (st.error) continue;
      out.push({ file, number: projectNum(st), people: st.people || [], status: st });
    }
  }
  return out;
}

/** Files whose personal number for `user` is n (solo files: their project number). */
/**
 * Files whose personal number for `user` is n. A file without person lines
 * (v1.0.0) is solo: its project number is its owner's personal number — the
 * owner from the ledger's `created` row, or anyone when the ledger has none.
 */
function personalMatches(wiRoot, user, n) {
  const { readLedger } = require("./ledger");
  const ownerOf = new Map();
  for (const e of readLedger(wiRoot).events) {
    if (e.event === "created" && e.user) ownerOf.set(parseInt(String(e.wi).replace(/\D/g, ""), 10), e.user);
  }
  return allWIs(wiRoot)
    .filter((w) =>
      w.people.length
        ? w.people.some((p) => p.user === user && parseInt(p.number, 10) === n)
        : w.number === n && (!ownerOf.has(w.number) || ownerOf.get(w.number) === user)
    )
    .map((w) => w.file);
}

/** Files where `user` had personal number n but is no longer on the WI (from the ledger). */
function formerMatches(wiRoot, user, n) {
  const { formerProjectNumbers } = require("./ledger");
  return formerProjectNumbers(wiRoot, user, n).flatMap((p) => lookupWI(wiRoot, p));
}
const former = (wiRoot, user, n, label) => {
  const files = uniq(formerMatches(wiRoot, user, n));
  return files.length ? { files, note: `[${user}] ${label} is no longer on this WI (${files.map((f) => "project WI#" + projectIdOf(f)).join(", ")}).` } : null;
};

const uniq = (a) => [...new Set(a)];
const same = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

/**
 * Resolve a typed WI number.
 *   opts: { team, user, me, identity, write }
 *     identity: { username } or null (no stored identity → the project number)
 *     write: true for commands that change things
 * Returns { files, scope, number, note, ambiguous, error }
 *   scope: "team" | "personal" | "fallback"
 *   files: the matching WI files (usually one); ambiguous: { personal: [...], team: [...] }
 */
function resolveWI(wiRoot, id, opts = {}) {
  const n = numOf(id);
  if (n == null) return { files: [], error: `"${id}" is not a WI number.` };
  const label = `WI#${String(n).padStart(3, "0")}`;
  const me = opts.identity && opts.identity.username;

  if ((opts.team ? 1 : 0) + (opts.user ? 1 : 0) + (opts.me ? 1 : 0) > 1) {
    return { files: [], number: n, error: "Use only one of --team, --me and --user." };
  }

  const team = () => lookupWI(wiRoot, n);

  if (opts.team) return { files: team(), scope: "team", number: n };

  if (opts.user || opts.me) {
    const user = opts.user || me;
    if (!user) return { files: [], number: n, error: "--me needs a stored identity. " + require("./identity").SET_HINT };
    const files = uniq(personalMatches(wiRoot, user, n));
    if (files.length) return { files, scope: "personal", number: n, user };
    const was = former(wiRoot, user, n, label);
    if (was) return { files: was.files, scope: "personal", number: n, user, note: was.note };
    return { files: [], scope: "personal", number: n, user, error: `[${user}] has no ${label}.` };
  }

  // Plain WI#NNN: my personal number (only when an identity is stored)
  if (!me) return { files: team(), scope: "team", number: n };

  const personal = uniq(personalMatches(wiRoot, me, n));
  const project = team();
  if (!personal.length) {
    const was = former(wiRoot, me, n, label);
    if (was) return { files: was.files, scope: "personal", number: n, user: me, note: was.note };
    return {
      files: project,
      scope: "fallback",
      number: n,
      user: me,
      note: project.length ? `[${me}] has no personal ${label}; using project ${label}.` : null,
    };
  }
  if (!project.length || same(personal, project)) return { files: personal, scope: "personal", number: n, user: me };

  // Different WIs in the two scopes
  const ambiguous = { personal, team: project };
  if (opts.write) {
    return {
      files: [],
      scope: "personal",
      number: n,
      user: me,
      ambiguous,
      error: `${label} is ambiguous: your personal ${label} and project ${label} are different WIs. Add --me (yours) or --team (the project's).`,
    };
  }
  return { files: uniq([...personal, ...project]), scope: "personal", number: n, user: me, ambiguous };
}

/** The project number of a WI file ("042"), for handing on to commands. */
function projectIdOf(file) {
  return String(readWIStatus(file).id || "").replace(/^(WI)?#/i, "");
}

module.exports = { resolveWI, personalMatches, projectIdOf, numOf };
