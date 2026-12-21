/**
 * workitem --upgrade [--dry-run] (WI#005): move every v1.0.0 WI to the v1.1.0
 * identity header.
 *
 *   1. Needs a stored username (it is who runs the upgrade, and starts the ledger).
 *   2. Syncs the ledger first (WI#002's backfill), so every WI has an owner.
 *   3. Upgrades each v1.0.0 file with utils/ledger.js upgradeToV110 (WI#004):
 *      `#NNN` → `WI#NNN`, the owner line from the ledger, version 1.1.0, plus a
 *      Logs row. Files that already have person lines are skipped.
 *   4. Lints every upgraded file; one that fails is put back as it was.
 *   5. Commits: the ledger sync on its own (append-only, never rolled back), then
 *      the upgraded files as one `.workitems/` commit — revert that one to roll back.
 *
 * --dry-run writes nothing (not even the ledger) and lists every change.
 */

const fs = require("fs");
const path = require("path");
const ledger = require("../utils/ledger");
const { readIdentity, SET_HINT } = require("../utils/identity");
const { listDateFolders, readWIStatus, appendLogRow, upsertStatusEntry } = require("../utils/wi-utils");

class UpgradeError extends Error {}

const pad = (n) => String(n).padStart(3, "0");

/** WI files that are still v1.0.0 (no person lines), in project-number order. */
function v100Files(wiRoot) {
  const out = [];
  for (const folder of listDateFolders(wiRoot)) {
    for (const f of fs.readdirSync(folder)) {
      if (!/^\d+_.*\.md$/.test(f)) continue;
      const file = path.join(folder, f);
      const st = readWIStatus(file);
      if (!st.error && !(st.people || []).length) out.push({ file, number: parseInt(f, 10), status: st });
    }
  }
  return out.sort((a, b) => a.number - b.number);
}

/** The owner each v1.0.0 file will get: the ledger's created row, else (dry run, before backfill) the username. */
function plannedOwner(events, number, username) {
  const row = events.find((e) => e.event === "created" && parseInt(String(e.wi).replace(/\D/g, ""), 10) === number);
  if (row && row.user && row.personal) return { user: row.user, personal: parseInt(String(row.personal).replace(/\D/g, ""), 10), fromLedger: true };
  return { user: username, personal: number, fromLedger: false };
}

/**
 * Upgrade one project's WIs. Returns
 *   { dryRun, ledger: { started, backfilled }, changes: [{ number, file, owner }], skipped, failed: [{ number, errors }], commit }
 */
function upgrade(wiRoot, { dryRun = false, identity } = {}) {
  const me = identity === undefined ? readIdentity() : identity;
  if (!me) throw new UpgradeError("No username is stored, so the upgrade cannot name the owner. " + SET_HINT + " Then run workitem --upgrade again.");

  const hadLedger = ledger.hasLedger(wiRoot);
  const before = ledger.readLedger(wiRoot).events;
  const todo = v100Files(wiRoot);
  const all = listDateFolders(wiRoot).flatMap((d) => fs.readdirSync(d).filter((f) => /^\d+_.*\.md$/.test(f)));
  const result = { dryRun, ledger: { started: !hadLedger, backfilled: 0 }, changes: [], skipped: all.length - todo.length, failed: [], commit: null };

  if (dryRun) {
    const have = new Set(before.filter((e) => e.event === "created").map((e) => parseInt(String(e.wi).replace(/\D/g, ""), 10)));
    result.ledger.backfilled = all.map((f) => parseInt(f, 10)).filter((n) => !have.has(n)).length;
    result.changes = todo.map((t) => ({ number: t.number, file: t.file, owner: plannedOwner(before, t.number, me.username) }));
    return result;
  }

  // 1. Ledger first: every WI gets its created row (owner)
  const sync = ledger.backfill(wiRoot, me);
  if (sync.skipped) throw new UpgradeError(`The ledger could not be synced (${sync.skipped}).`);
  ledger.rebuildCounter(wiRoot);
  result.ledger.backfilled = sync.added.length;
  if (sync.added.length || result.ledger.started) {
    try {
      result.ledgerCommit = require("./commit").commitPaths(wiRoot, [ledger.ledgerPath(wiRoot)], "auto: ledger backfill (before --upgrade)");
    } catch {}
  }

  // 2. Each v1.0.0 file; a file that fails lint afterwards is put back
  const { lint } = require("../lint/v1.0.0/linter");
  const written = [];
  for (const t of todo) {
    const original = fs.readFileSync(t.file);
    try {
      const up = ledger.upgradeToV110(wiRoot, t.file);
      if (!up.upgraded) continue;
      appendLogRow(t.file, `Upgraded to the v1.1.0 identity header by workitem --upgrade (owner ${up.owner.user} WI#${up.owner.number})`);
      const errors = lint(t.file).errors;
      if (errors.length) {
        fs.writeFileSync(t.file, original);
        result.failed.push({ number: t.number, file: t.file, errors: errors.map((e) => (typeof e === "string" ? e : e.message || String(e))) });
        continue;
      }
      try {
        upsertStatusEntry(wiRoot, t.file);
      } catch {}
      written.push(t.file);
      result.changes.push({ number: t.number, file: t.file, owner: { user: up.owner.user, personal: parseInt(up.owner.number, 10), fromLedger: true } });
    } catch (e) {
      fs.writeFileSync(t.file, original);
      result.failed.push({ number: t.number, file: t.file, errors: [e.message] });
    }
  }

  // 3. One commit of the upgraded files (status.json rides along) — revert it to roll back
  if (written.length) {
    try {
      result.commit = require("./commit").commitPaths(wiRoot, written, `upgrade: ${written.length} WI(s) to the v1.1.0 identity header`);
    } catch {}
  }
  return result;
}

/** Print an upgrade result for one project (label: monorepo project name or null). */
function report(r, label) {
  const head = label ? `[${label}] ` : "";
  if (r.ledger.started || r.ledger.backfilled) {
    console.log(`${head}Ledger: ${r.dryRun ? "would " : ""}${r.ledger.started ? "start ledger.jsonl and " : ""}backfill ${r.ledger.backfilled} WI(s)`);
  }
  if (!r.changes.length && !r.failed.length) {
    console.log(`${head}Nothing to upgrade: ${r.skipped} WI(s) already v1.1.0.`);
    return;
  }
  console.log(`${head}${r.dryRun ? "Dry run — would upgrade" : "Upgraded"} ${r.changes.length} WI(s) to v1.1.0${r.skipped ? ` (${r.skipped} already v1.1.0, skipped)` : ""}:`);
  for (const c of r.changes) {
    console.log(`  ${path.basename(c.file)}: #${pad(c.number)} → WI#${pad(c.number)}, owner [${c.owner.user}] WI#${pad(c.owner.personal)}, version 1.1.0`);
  }
  for (const f of r.failed) console.log(`  ${path.basename(f.file)}: NOT upgraded (put back) — ${f.errors.join("; ")}`);
  if (r.dryRun) console.log(`${head}Nothing was written. Run workitem --upgrade to apply.`);
  else if (r.commit && r.commit.committed) console.log(`${head}Committed as one .workitems/ commit — roll back with: git -C .workitems revert HEAD (the ledger has its own commit and stays)`);
}

module.exports = { upgrade, report, v100Files, UpgradeError };
