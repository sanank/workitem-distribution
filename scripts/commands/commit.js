/**
 * /workitem --commit Handler v1.0.0
 *
 * Commits workitem changes to the .workitems/ internal git repo.
 *
 * Flow:
 *   1. Run --lint on the WI (abort on errors)
 *   2. Show git status in .workitems/
 *   3. Stage relevant files
 *   4. Commit with descriptive message
 *
 * Usage:
 *   node commit.js <wi-root> <wi-id>
 *
 * Note: This commits to .workitems/ git ONLY, never the project git.
 */

const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");
const { lint } = require("../lint/v1.0.0/linter");
const { lookupWI, readWIStatus, upsertStatusEntry } = require("../utils/wi-utils");

// --- Helpers ---

function gitCmd(cmd, cwd) {
  try {
    // stderr piped: git's "LF will be replaced by CRLF" notices are noise for callers
    return execSync(`git ${cmd}`, { cwd, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"], windowsHide: true }).trim();
  } catch (e) {
    return e.stdout ? e.stdout.trim() : "";
  }
}

function log(msg) {
  console.log(msg);
}

// Aux files that may auto-commit silently (no WI markdown here)
const AUX_FILES = [
  "meta.json",
  "ledger.jsonl",
  "todos.json",
  "group.json",
  "status.json",
  "feedback.md",
  "conventions.json",
  "project-graph.json",
  "doc",
];

function findGitRoot(startDir) {
  let dir = startDir;
  while (!fs.existsSync(path.join(dir, ".git"))) {
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
  return dir;
}

/**
 * Silent auto-commit of aux files inside .workitems/.
 * No-op if nothing changed. Warn-and-skip if .git missing.
 */
function commitAuxFiles(wiRoot, message) {
  const gitRoot = findGitRoot(wiRoot);
  if (!gitRoot) {
    console.log(`Warning: no .git found for ${wiRoot} — skipping auto-commit.`);
    return { committed: false, reason: "no-git" };
  }

  // Stage only aux files that exist and have changed
  let staged = 0;
  for (const f of AUX_FILES) {
    const abs = path.join(wiRoot, f);
    if (!fs.existsSync(abs)) continue;
    const rel = path.relative(gitRoot, abs).replace(/\\/g, "/");
    const statusLine = gitCmd(`status --short "${rel}"`, gitRoot);
    if (statusLine) {
      gitCmd(`add "${rel}"`, gitRoot);
      staged++;
    }
  }

  if (staged === 0) {
    return { committed: false, reason: "no-changes" };
  }

  // Confirm there's something staged after add (in case files were already committed)
  const cachedDiff = gitCmd("diff --cached --name-only", gitRoot);
  if (!cachedDiff) {
    return { committed: false, reason: "no-cached-diff" };
  }

  try {
    execSync(`git commit -m "${String(message).replace(/"/g, '\\"')}"`, {
      cwd: gitRoot,
      encoding: "utf-8",
      stdio: "pipe",
      windowsHide: true,
    });
    return { committed: true, files: staged };
  } catch (e) {
    const out = e.stdout || e.stderr || e.message;
    if (out.includes("nothing to commit")) {
      return { committed: false, reason: "nothing-to-commit" };
    }
    console.log(`Warning: auto-commit failed — ${out}`);
    return { committed: false, reason: "error", error: out };
  }
}

/**
 * Stage and commit specific files inside .workitems/ (plus changed aux files).
 * Never exits the process — for callers like the connect server.
 * Returns { committed, reason?, hash? }.
 */
function commitPaths(wiRoot, absPaths, message) {
  const gitRoot = findGitRoot(wiRoot);
  if (!gitRoot) return { committed: false, reason: "no-git" };
  for (const p of absPaths) {
    if (!fs.existsSync(p)) continue;
    gitCmd(`add "${path.relative(gitRoot, p).replace(/\\/g, "/")}"`, gitRoot);
  }
  for (const f of AUX_FILES) {
    const abs = path.join(wiRoot, f);
    if (!fs.existsSync(abs)) continue;
    const rel = path.relative(gitRoot, abs).replace(/\\/g, "/");
    if (gitCmd(`status --short "${rel}"`, gitRoot)) gitCmd(`add "${rel}"`, gitRoot);
  }
  if (!gitCmd("diff --cached --name-only", gitRoot)) return { committed: false, reason: "no-changes" };
  try {
    execSync(`git commit -m "${String(message).replace(/"/g, '\\"')}"`, { cwd: gitRoot, encoding: "utf-8", stdio: "pipe", windowsHide: true });
    return { committed: true, hash: gitCmd("rev-parse --short HEAD", gitRoot) };
  } catch (e) {
    return { committed: false, reason: "error", error: String(e.stdout || e.stderr || e.message) };
  }
}

// --- Commit Flow ---

function commit(wiRoot, wiId, options = {}) {
  log(`Committing WI#${wiId}...\n`);

  // Step 1: Lookup the WI file
  const matches = lookupWI(wiRoot, wiId);
  if (matches.length === 0) {
    log(`Error: WI#${wiId} not found.`);
    process.exit(2);
  }

  if (matches.length > 1) {
    log(`Multiple matches found for WI#${wiId}:`);
    matches.forEach((m, i) => log(`  ${i + 1}. ${path.relative(wiRoot, m)}`));
    log("\nPlease specify the exact file.");
    process.exit(2);
  }

  const wiFile = matches[0];
  const relPath = path.relative(wiRoot, wiFile);

  // Step 2: Run lint
  log("Running lint...");
  const lintResult = lint(wiFile);

  if (lintResult.errors.length > 0) {
    log("\nLint failed — cannot commit:\n");
    log(lintResult.report());
    process.exit(2);
  }

  if (lintResult.warnings.length > 0 || lintResult.fixed.length > 0) {
    log(lintResult.report());
    log("");
  } else {
    log("  Lint passed.\n");
  }

  // Refresh this WI's status entry first, so status.json goes into the same commit
  try {
    upsertStatusEntry(wiRoot, wiFile);
  } catch {}

  // Step 3: Check git status
  log("Git status in .workitems/:");

  // Find the git root for .workitems (could be wiRoot itself or parent in monorepo)
  let gitRoot = wiRoot;
  while (!fs.existsSync(path.join(gitRoot, ".git"))) {
    const parent = path.dirname(gitRoot);
    if (parent === gitRoot) {
      log("\nError: No git repo found in .workitems/. Run --init first.");
      process.exit(2);
    }
    gitRoot = parent;
  }

  const status = gitCmd("status --short", gitRoot);
  if (!status) {
    log("  No changes to commit.");
    process.exit(0);
  }

  log(status.split("\n").map((l) => `  ${l}`).join("\n"));
  log("");

  // Step 4: Read WI status for commit message
  const wiStatus = readWIStatus(wiFile);

  // Step 5: Stage the WI file and supporting files
  log("Staging files...");

  // Stage the WI file
  const wiRelToGit = path.relative(gitRoot, wiFile).replace(/\\/g, "/");
  gitCmd(`add "${wiRelToGit}"`, gitRoot);

  // Stage supporting files if changed
  const supportingFiles = ["meta.json", "ledger.jsonl", "todos.json", "feedback.md", "group.json", "status.json"];
  for (const sf of supportingFiles) {
    // Check in wiRoot and gitRoot
    for (const root of [wiRoot, gitRoot]) {
      const sfPath = path.join(root, sf);
      if (fs.existsSync(sfPath)) {
        const sfRel = path.relative(gitRoot, sfPath).replace(/\\/g, "/");
        const sfStatus = gitCmd(`status --short "${sfRel}"`, gitRoot);
        if (sfStatus) {
          gitCmd(`add "${sfRel}"`, gitRoot);
        }
      }
    }
  }

  // Step 6: Commit
  const id = `WI#${String(wiStatus.id || wiId).replace(/^(WI)?#/, "")}`;
  const title = wiStatus.title || "Untitled";
  const statusLabel = wiStatus.status || "unknown";
  const progress = wiStatus.progress?.items
    ? `${wiStatus.progress.items.completed}/${wiStatus.progress.items.total}`
    : "";

  let commitMsg;
  if (options.message !== undefined) {
    if (!String(options.message).trim()) {
      log("Error: --message cannot be empty.");
      process.exit(1);
    }
    commitMsg = String(options.message);
  } else {
    commitMsg = `${id}: ${title} [${statusLabel}]${progress ? ` (${progress})` : ""}`;
  }

  log(`\nCommitting: ${commitMsg}`);

  try {
    execSync(`git commit -m "${commitMsg.replace(/"/g, '\\"')}"`, {
      cwd: gitRoot,
      encoding: "utf-8",
      stdio: "pipe",
      windowsHide: true,
    });
    log("\nCommit successful.");
  } catch (e) {
    const output = e.stdout || e.stderr || e.message;
    if (output.includes("nothing to commit")) {
      log("\nNothing to commit — all changes already committed.");
    } else {
      log(`\nCommit failed: ${output}`);
      process.exit(2);
    }
  }

  // Show final status
  const finalStatus = gitCmd("log --oneline -1", gitRoot);
  log(`  Latest: ${finalStatus}`);
}

// --- CLI ---

if (require.main === module) {
  const args = process.argv.slice(2);
  let wiRoot;
  let wiId;
  let message;
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--message" && i + 1 < args.length) {
      message = args[++i];
    } else if (!args[i].startsWith("-")) {
      positional.push(args[i]);
    }
  }
  wiRoot = positional[0];
  wiId = positional[1];

  if (!wiRoot || !wiId) {
    console.log("Usage: node commit.js <wi-root> <wi-id> [--message <msg>]");
    console.log("\nCommits a workitem to the .workitems/ internal git repo.");
    process.exit(1);
  }

  commit(path.resolve(wiRoot), wiId, { message });
}

module.exports = { commit, commitAuxFiles, commitPaths };
