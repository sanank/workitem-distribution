/**
 * /workitem --revise Handler v1.0.0
 *
 * Catch up with everything that changed in the project since the last revise,
 * including changes made outside the workitem flow (another agent, manual edits).
 *
 *   1. Rebase the project graph (same as --rebase).
 *   2. List commits and changed files since the last revise (read-only git on the project repo).
 *      Commits whose message has no WI#NNN are flagged as unattributed.
 *   3. List uncommitted changes in the project (excluding .workitems/).
 *   4. Doc impact: stale docs, dependencies without a doc.
 *   5. Record the new baseline (HEAD) in meta.json → revise: { sha, at }.
 *
 * The agent then reads the unattributed diffs and updates project knowledge
 * (see skill/workitem.md → Revise).
 *
 * Usage:
 *   node revise.js <project-root> <wi-root>
 */

const path = require("path");
const { execSync } = require("child_process");
const { rebase } = require("./rebase");
const { readMeta, writeMeta, formatDateTime } = require("../utils/wi-utils");

const MAX_LIST = 40;

function git(cmd, cwd) {
  try {
    return execSync(`git ${cmd}`, { cwd, encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"], windowsHide: true }).trim();
  } catch {
    return null;
  }
}

function printList(lines, indent = "  ") {
  lines.slice(0, MAX_LIST).forEach((l) => console.log(`${indent}${l}`));
  if (lines.length > MAX_LIST) console.log(`${indent}… ${lines.length - MAX_LIST} more`);
}

function revise(projectRoot, wiRoot) {
  console.log("Workitem Revise\n");

  // 1. Project graph
  console.log("=== Project graph ===\n");
  const rebaseResult = rebase(projectRoot, wiRoot);

  // 2–3. Changes since last revise
  console.log("\n=== Changes since last revise ===\n");
  const meta = readMeta(wiRoot) || {};
  const last = meta.revise || null;
  const head = git("rev-parse HEAD", projectRoot);
  const result = { graphChanged: !!(rebaseResult && rebaseResult.changed), commits: [], unattributed: [], files: [], uncommitted: [] };

  if (!head) {
    console.log("Not a git repository (or no commits) — skipping change history.");
  } else if (!last || !last.sha) {
    console.log("First revise — no baseline yet. Recent commits for context:");
    printList((git("log --oneline -10", projectRoot) || "").split("\n").filter(Boolean));
  } else if (git(`cat-file -t ${last.sha}`, projectRoot) !== "commit") {
    console.log(`Baseline ${last.sha.slice(0, 7)} no longer exists (history rewritten?). Showing recent commits:`);
    printList((git("log --oneline -10", projectRoot) || "").split("\n").filter(Boolean));
  } else if (last.sha === head) {
    console.log(`No new commits since ${head.slice(0, 7)} (${last.at}).`);
  } else {
    const range = `${last.sha}..${head}`;
    result.commits = (git(`log --format=%h%x09%s ${range}`, projectRoot) || "").split("\n").filter(Boolean);
    result.unattributed = result.commits.filter((c) => !/WI#\d+/i.test(c));
    result.files = (git(`diff --name-status ${range}`, projectRoot) || "")
      .split("\n")
      .filter(Boolean)
      .filter((l) => !/\s\.workitems\//.test(l));

    console.log(`Since ${last.sha.slice(0, 7)} (${last.at}): ${result.commits.length} commit(s), ${result.files.length} file(s) changed.\n`);
    printList(result.commits.map((c) => (/WI#\d+/i.test(c) ? `  ${c}` : `! ${c}`)));
    if (result.unattributed.length) {
      console.log(`\n${result.unattributed.length} commit(s) marked "!" reference no WI — made outside the workitem flow.`);
    }
    if (result.files.length) {
      console.log("\nFiles:");
      printList(result.files);
    }
  }

  if (head) {
    result.uncommitted = (git("status --short", projectRoot) || "")
      .split("\n")
      .filter(Boolean)
      .filter((l) => !/\.workitems\//.test(l));
    if (result.uncommitted.length) {
      console.log("\nUncommitted changes:");
      printList(result.uncommitted);
    }
  }

  // 4. Doc impact
  console.log("\n=== Knowledge base impact ===\n");
  try {
    const { listDocs, readDocMeta, readProjectDeps, staleness, toSlug, ensureDocRoot } = require("./doc");
    ensureDocRoot(wiRoot);
    const docs = listDocs(wiRoot);
    const docMeta = readDocMeta(wiRoot);
    const deps = readProjectDeps(wiRoot, projectRoot);
    const stale = docs
      .map((d) => ({ slug: d.slug, reasons: staleness(d, docMeta, deps) }))
      .filter((x) => x.reasons.length);
    const documented = new Set(docs.map((d) => d.meta.subject && d.meta.subject.name).filter(Boolean));
    const missing = Object.keys(deps).filter((n) => !documented.has(n) && !docs.some((d) => d.slug === toSlug(n)));

    if (stale.length) {
      console.log("Stale docs:");
      stale.forEach((s) => console.log(`  ${s.slug}: ${s.reasons.join("; ")}`));
      console.log(`  -> workitem --doc --revise stale`);
    } else {
      console.log(docs.length ? "No stale docs." : "No docs yet.");
    }
    if (missing.length) {
      console.log(`\nDependencies without a doc (${missing.length}): ${missing.join(", ")}`);
    }
    result.staleDocs = stale.map((s) => s.slug);
    result.undocumented = missing;
  } catch (e) {
    console.log(`Skipped — ${e.message}`);
  }

  // 5. New baseline
  if (head) {
    const fresh = readMeta(wiRoot) || meta;
    fresh.revise = { sha: head, at: formatDateTime() };
    writeMeta(wiRoot, fresh);
    console.log(`\nBaseline recorded: ${head.slice(0, 7)}`);
  }

  try {
    const { commitAuxFiles } = require("./commit");
    commitAuxFiles(wiRoot, "auto: revise");
  } catch {}

  return result;
}

if (require.main === module) {
  const [projectRoot, wiRoot] = process.argv.slice(2);
  if (!projectRoot || !wiRoot) {
    console.log("Usage: node revise.js <project-root> <wi-root>");
    process.exit(1);
  }
  revise(path.resolve(projectRoot), path.resolve(wiRoot));
}

module.exports = { revise };
