/**
 * /workitem --init Orchestrator v1.0.0
 *
 * Full init flow:
 *   1. Check existing state (repair mode if .workitems/ exists)
 *   2. Detect project structure (single / monorepo)
 *   3. Run project scanner per project
 *   4. Create folder structure and files
 *   5. Init git inside .workitems/
 *   6. Update project .gitignore
 *
 * Usage:
 *   node init.js <project-root>
 */

const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");
const { scan, detectMonorepo, buildProjectGraph, detectConventions } = require("../scanner/project-scanner");
const {
  refreshStatusIndex,
  resolveRestrictedBranches,
  DEFAULT_RESTRICTED_BRANCHES,
} = require("../utils/wi-utils");
const { commitAuxFiles } = require("./commit");
const { ensureProjectIdentity } = require("../utils/registry");

// --- Constants ---

const WORKITEMS_DIR = ".workitems";
const SCHEMA_VERSION = "1.1.0";

const REQUIRED_FILES = [
  "meta.json",
  "feedback.md",
  "project-graph.json",
  "conventions.json",
  "group.json",
  "status.json",
  "doc/meta.json",
];

// Permissions the skill needs to operate without prompting
const SKILL_PERMISSIONS = [
  // CLI and tool scripts
  "Bash(node cli.js *)",
  "Bash(node commands/*)",
  "Bash(node lint/*)",
  "Bash(node scanner/*)",
  "Bash(node utils/*)",
  "Bash(node tools/*)",
  "Bash(node -e *)",
  // Git read-only (project repo)
  "Bash(git status*)",
  "Bash(git diff*)",
  "Bash(git log*)",
  "Bash(git show*)",
  "Bash(git branch --list*)",
  "Bash(git remote -v*)",
  // Git write (.workitems/ internal repo only)
  "Bash(git -C *.workitems* init*)",
  "Bash(git -C *.workitems* add*)",
  "Bash(git -C *.workitems* commit*)",
  "Bash(git -C *.workitems* tag*)",
  // Filesystem
  "Bash(mkdir *)",
  "Bash(ls *)",
  // File operations
  "Read",
  "Write(.workitems/*)",
  "Edit(.workitems/*)",
  // Search
  "Glob",
  "Grep",
];

// --- Progress Logger ---

function log(msg, indent = 0) {
  const prefix = "  ".repeat(indent);
  console.log(`${prefix}${msg}`);
}

function logStep(step, total, msg) {
  console.log(`[${step}/${total}] ${msg}`);
}

// --- Repair Mode ---

function checkHealth(wiRoot) {
  const issues = [];
  const healthy = [];

  // Check each required file
  for (const file of REQUIRED_FILES) {
    const filePath = path.join(wiRoot, file);
    if (!fs.existsSync(filePath)) {
      issues.push({ type: "missing", file, path: filePath });
    } else {
      // Validate JSON files are parseable
      if (file.endsWith(".json")) {
        try {
          JSON.parse(fs.readFileSync(filePath, "utf-8"));
          healthy.push(file);
        } catch {
          issues.push({ type: "corrupted", file, path: filePath });
        }
      } else {
        healthy.push(file);
      }
    }
  }

  // Check internal git
  const gitDir = path.join(wiRoot, ".git");
  if (!fs.existsSync(gitDir)) {
    issues.push({ type: "missing", file: ".git", path: gitDir });
  } else {
    healthy.push(".git");
  }

  return { issues, healthy };
}

function repair(projectRoot, wiRoot, branchOpts = {}) {
  log("Repair mode — checking .workitems/ health...\n");

  const { issues, healthy } = checkHealth(wiRoot);
  const hasBranchOpts = (branchOpts.restrict || []).length > 0 || (branchOpts.unrestrict || []).length > 0;

  // Apply branch opts even if meta is healthy (merge into existing list)
  if (hasBranchOpts && !issues.some((i) => i.file === "meta.json")) {
    log("Applying --restrict / --unrestrict to existing meta.json...", 1);
    createMeta(wiRoot, branchOpts);
  }

  if (issues.length === 0) {
    log("All checks passed. .workitems/ is healthy.");
    log(`Healthy: ${healthy.join(", ")}`);
    log("Checking project id...", 1);
    const identity = assignIdentity(wiRoot, projectRoot, branchOpts.name);
    log("Checking the WI ledger...", 1);
    const ledger = syncLedger(wiRoot);
    // Still verify permissions even if files are healthy
    log("Verifying Claude Code permissions...", 1);
    configurePermissions(projectRoot);
    const idChanged = !!(identity && identity.changed.length);
    if (idChanged || ledger.changed) {
      try {
        commitAuxFiles(wiRoot, idChanged ? "auto: project id" : "auto: ledger backfill");
      } catch {}
    }
    return {
      repaired: hasBranchOpts || idChanged || ledger.changed,
      identity,
      ledger,
      message: hasBranchOpts || idChanged || ledger.changed ? "Updated" : "Already healthy",
    };
  }

  log(`Healthy: ${healthy.join(", ")}`);
  log(`Issues found: ${issues.length}\n`);

  const repaired = [];

  for (const issue of issues) {
    log(`Repairing: ${issue.file} (${issue.type})...`, 1);

    switch (issue.file) {
      case "meta.json":
        createMeta(wiRoot, branchOpts);
        repaired.push(issue.file);
        break;

      case "feedback.md":
        createFeedback(wiRoot);
        repaired.push(issue.file);
        break;

      case "project-graph.json":
        log("Rebuilding project graph...", 2);
        const graph = buildProjectGraph(projectRoot);
        fs.writeFileSync(
          path.join(wiRoot, "project-graph.json"),
          JSON.stringify(graph, null, 2)
        );
        repaired.push(issue.file);
        break;

      case "conventions.json":
        log("Re-detecting conventions...", 2);
        const conventions = detectConventions(projectRoot, {});
        fs.writeFileSync(
          path.join(wiRoot, "conventions.json"),
          JSON.stringify(conventions, null, 2)
        );
        repaired.push(issue.file);
        break;

      case "group.json":
        createGroup(wiRoot);
        repaired.push(issue.file);
        break;

      case "status.json":
        // Existing project may have WIs — rebuild rather than blank
        createStatus(wiRoot, { rebuild: true });
        repaired.push(issue.file);
        break;

      case "doc/meta.json":
        createDocRoot(wiRoot);
        repaired.push(issue.file);
        break;

      case ".git":
        initGit(wiRoot);
        repaired.push(issue.file);
        break;
    }
  }

  // Always (re)assign the project id — meta.json may have just been recreated
  log("Checking project id...", 1);
  const identity = assignIdentity(wiRoot, projectRoot, branchOpts.name);
  log("Checking the WI ledger...", 1);
  syncLedger(wiRoot);

  // Always re-check permissions during repair
  log("Verifying Claude Code permissions...", 1);
  configurePermissions(projectRoot);

  // Silent auto-commit if anything was changed
  try {
    commitAuxFiles(wiRoot, `auto: repair ${repaired.join(",")}`);
  } catch (e) {
    log(`Warning: repair auto-commit skipped — ${e.message}`, 2);
  }

  log(`\nRepaired: ${repaired.join(", ")}`);
  return { repaired: true, files: repaired, identity };
}

// --- Permissions Configuration ---

function configurePermissions(projectRoot) {
  const claudeDir = path.join(projectRoot, ".claude");
  const settingsPath = path.join(claudeDir, "settings.local.json");

  // Ensure .claude/ directory exists
  if (!fs.existsSync(claudeDir)) {
    fs.mkdirSync(claudeDir, { recursive: true });
  }

  // Load existing settings or start fresh
  let settings = {};
  if (fs.existsSync(settingsPath)) {
    try {
      settings = JSON.parse(fs.readFileSync(settingsPath, "utf-8"));
    } catch {
      log("Warning: existing settings.local.json was corrupted, recreating.", 2);
      settings = {};
    }
  }

  if (!settings.permissions) settings.permissions = {};
  if (!Array.isArray(settings.permissions.allow)) settings.permissions.allow = [];

  const existing = new Set(settings.permissions.allow);
  let added = 0;

  for (const perm of SKILL_PERMISSIONS) {
    if (!existing.has(perm)) {
      settings.permissions.allow.push(perm);
      existing.add(perm);
      added++;
    }
  }

  const hook = installGuardHook(settings);

  fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2));

  if (added > 0) {
    log(`Configured ${added} permissions in .claude/settings.local.json`, 2);
  } else {
    log("Permissions already configured in .claude/settings.local.json", 2);
  }
  log(
    {
      added: "Guard hook installed (no project edits without an active WI; project git read-only for agents)",
      updated: "Guard hook restored/updated to this tool's hooks/guard.js",
      ok: "Guard hook already installed",
    }[hook],
    2
  );
}

// --- Guard hook (PreToolUse) ---

const GUARD_MATCHER = "Write|Edit|MultiEdit|NotebookEdit|Bash|PowerShell";
/** The hook script of the tool that runs init (the installed skill when run from there). */
const GUARD_SCRIPT = path.resolve(__dirname, "..", "hooks", "guard.js").replace(/\\/g, "/");

/**
 * Add the workitem guard to settings.hooks.PreToolUse, keeping every other hook.
 * Our entry is recognised by its command ending in hooks/guard.js; a stale path
 * (tool moved/reinstalled) or a changed matcher is repaired.
 * Returns "added" | "updated" | "ok".
 */
function installGuardHook(settings) {
  const command = `node "${GUARD_SCRIPT}"`;
  if (!settings.hooks || typeof settings.hooks !== "object") settings.hooks = {};
  if (!Array.isArray(settings.hooks.PreToolUse)) settings.hooks.PreToolUse = [];
  const isOurs = (h) => h && typeof h.command === "string" && /hooks[\\/]+guard\.js"?\s*$/.test(h.command);

  let found = null;
  for (const entry of settings.hooks.PreToolUse) {
    const h = (entry.hooks || []).find(isOurs);
    if (h) {
      found = { entry, h };
      break;
    }
  }
  if (!found) {
    settings.hooks.PreToolUse.push({ matcher: GUARD_MATCHER, hooks: [{ type: "command", command, timeout: 10 }] });
    return "added";
  }
  if (found.h.command === command && found.entry.matcher === GUARD_MATCHER && found.h.type === "command") return "ok";
  // Our hook shares its entry with nothing else (we always add our own entry), so fixing it is safe
  found.entry.matcher = GUARD_MATCHER;
  Object.assign(found.h, { type: "command", command, timeout: found.h.timeout || 10 });
  return "updated";
}

// --- Project identity (global registry) ---

/**
 * Assign/fix the project id + name in meta.json and register the project in
 * the global workitem home. Never fatal: init still succeeds if the home dir
 * is not writable.
 */
function assignIdentity(wiRoot, projectRoot, name) {
  try {
    const r = ensureProjectIdentity(wiRoot, projectRoot, { name });
    for (const c of r.changed) log(c, 2);
    log(`Project: ${r.name}  (id: ${r.id})`, 2);
    return r;
  } catch (e) {
    log(`Warning: project id not assigned — ${e.message}`, 2);
    return null;
  }
}

// --- File Creators ---

function createMeta(wiRoot, branchOpts = {}) {
  const metaPath = path.join(wiRoot, "meta.json");

  // Preserve existing meta if repairing
  let existing = {};
  if (fs.existsSync(metaPath)) {
    try {
      existing = JSON.parse(fs.readFileSync(metaPath, "utf-8"));
    } catch {
      existing = {};
    }
  }

  // If repairing, try to detect counter from existing files
  let counter = existing.counter || 0;
  const dateFolders = fs.readdirSync(wiRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory() && /^\d{8}$/.test(d.name));

  for (const folder of dateFolders) {
    const files = fs.readdirSync(path.join(wiRoot, folder.name));
    for (const file of files) {
      if (file.endsWith(".md")) {
        const idMatch = file.match(/^(\d+)_/);
        if (idMatch) {
          const fileId = parseInt(idMatch[1], 10);
          counter = Math.max(counter, fileId);
        }
      }
    }
  }

  const restrictedBranches = resolveRestrictedBranches(
    existing.restrictedBranches,
    branchOpts.restrict || [],
    branchOpts.unrestrict || []
  );

  const meta = { ...existing, counter, restrictedBranches };
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2));
  log(`Created meta.json (counter: ${counter}, restricted: ${restrictedBranches.join(",") || "none"})`, 2);
}

/**
 * Start or catch up the WI ledger (utils/ledger.js): backfill a `created` row for
 * every WI without one, then derive meta.json's counter. Needs a stored username;
 * without one the ledger is not started and new WIs stay v1.0.0.
 */
function syncLedger(wiRoot) {
  const ledger = require("../utils/ledger");
  const existed = ledger.hasLedger(wiRoot);
  const r = ledger.backfill(wiRoot, require("../utils/identity").readIdentity());
  if (r.skipped) log(`Ledger: not started (${r.skipped}). Set it with: workitem --whoami --set <name>, then run --init again.`, 2);
  else if (r.added.length) log(`Ledger: backfilled ${r.added.length} WI(s) into ledger.jsonl`, 2);
  else log(existed ? "Ledger: up to date" : "Ledger: started (ledger.jsonl)", 2);
  const counter = ledger.rebuildCounter(wiRoot);
  const old = require("./upgrade").v100Files(wiRoot).length;
  if (old) log(`${old} WI(s) in format v1.0.0 — preview the move to v1.1.0 with: workitem --upgrade --dry-run`, 2);
  return { ...r, counter, changed: r.added.length > 0 || (!existed && ledger.hasLedger(wiRoot)) };
}

function createGroup(wiRoot) {
  const p = path.join(wiRoot, "group.json");
  if (!fs.existsSync(p)) {
    fs.writeFileSync(p, "{}");
    log("Created group.json", 2);
  }
}

function createStatus(wiRoot, { rebuild = false } = {}) {
  const p = path.join(wiRoot, "status.json");
  if (rebuild) {
    const { count } = refreshStatusIndex(wiRoot);
    log(`Rebuilt status.json (${count} WIs indexed)`, 2);
    return;
  }
  if (!fs.existsSync(p)) {
    fs.writeFileSync(p, "{}");
    log("Created status.json", 2);
  }
}

function createDocRoot(wiRoot) {
  const { ensureDocRoot } = require("./doc");
  ensureDocRoot(wiRoot);
  log("Created doc/ (knowledge base)", 2);
}

function createFeedback(wiRoot) {
  const feedbackPath = path.join(wiRoot, "feedback.md");
  fs.writeFileSync(feedbackPath, "# Feedback\n\n");
  log("Created feedback.md", 2);
}

function createTodos(wiRoot) {
  const todosPath = path.join(wiRoot, "todos.json");
  if (!fs.existsSync(todosPath)) {
    fs.writeFileSync(todosPath, "{}");
    log("Created todos.json", 2);
  }
}

function initGit(wiRoot) {
  try {
    execSync("git init", { cwd: wiRoot, stdio: "pipe", windowsHide: true });
    log("Initialized git in .workitems/", 2);
  } catch (e) {
    log(`Warning: git init failed — ${e.message}`, 2);
  }
}

function updateGitignore(projectRoot) {
  const gitignorePath = path.join(projectRoot, ".gitignore");
  const entry = ".workitems";

  if (fs.existsSync(gitignorePath)) {
    const content = fs.readFileSync(gitignorePath, "utf-8");
    if (content.includes(entry)) {
      log(".workitems already in .gitignore", 2);
      return;
    }
    fs.appendFileSync(gitignorePath, `\n# Workitem tracking\n${entry}\n`);
  } else {
    fs.writeFileSync(gitignorePath, `# Workitem tracking\n${entry}\n`);
  }
  log("Added .workitems to .gitignore", 2);
}

// --- Init Single Project ---

function initSingleProject(projectRoot, wiRoot, branchOpts = {}) {
  const totalSteps = 8;
  let step = 0;

  // Step 1: Create .workitems/ directory
  step++;
  logStep(step, totalSteps, "Creating .workitems/ directory...");
  if (!fs.existsSync(wiRoot)) {
    fs.mkdirSync(wiRoot, { recursive: true });
  }

  // Step 2: Detect project and build graph
  step++;
  logStep(step, totalSteps, "Scanning project and building graph...");
  const graph = buildProjectGraph(projectRoot);
  fs.writeFileSync(
    path.join(wiRoot, "project-graph.json"),
    JSON.stringify(graph, null, 2)
  );

  // Step 3: Detect conventions
  step++;
  logStep(step, totalSteps, "Detecting coding conventions...");
  const conventions = detectConventions(projectRoot, graph.project);
  fs.writeFileSync(
    path.join(wiRoot, "conventions.json"),
    JSON.stringify(conventions, null, 2)
  );

  // Step 4: Create meta.json + aux maps
  step++;
  logStep(step, totalSteps, "Creating meta files...");
  createMeta(wiRoot, branchOpts);
  const identity = assignIdentity(wiRoot, projectRoot, branchOpts.name);
  createFeedback(wiRoot);
  createTodos(wiRoot);
  createGroup(wiRoot);
  createStatus(wiRoot);
  createDocRoot(wiRoot);
  syncLedger(wiRoot);

  // Step 5: Init git
  step++;
  logStep(step, totalSteps, "Initializing .workitems/ git repository...");
  initGit(wiRoot);

  // Step 6: Update .gitignore
  step++;
  logStep(step, totalSteps, "Updating project .gitignore...");
  updateGitignore(projectRoot);

  // Step 7: Configure Claude Code permissions and the guard hook
  step++;
  logStep(step, totalSteps, "Configuring Claude Code permissions...");
  configurePermissions(projectRoot);

  // Step 8: Summary
  step++;
  logStep(step, totalSteps, "Init complete!\n");

  console.log("  Summary:");
  console.log(`    Project:    ${identity ? identity.name : graph.project.name}`);
  if (identity) console.log(`    Project ID: ${identity.id}`);
  console.log(`    Type:       ${graph.project.type}`);
  console.log(`    Language:   ${graph.project.language}`);
  console.log(`    Framework:  ${graph.project.framework}`);
  console.log(`    Modules:    ${graph.modules.length}`);
  console.log(`    Testing:    ${graph.testing.frameworks.map((f) => f.name).join(", ") || "none detected"}`);
  console.log(`\n  Files created in ${WORKITEMS_DIR}/:`);
  console.log("    meta.json, feedback.md, todos.json, group.json, status.json, project-graph.json, conventions.json, doc/");
  console.log(`\n  Permissions configured in .claude/settings.local.json`);

  // Silent baseline auto-commit
  try {
    commitAuxFiles(wiRoot, "auto: init workitem tracking");
  } catch (e) {
    log(`Warning: baseline auto-commit skipped — ${e.message}`, 2);
  }

  return { graph, conventions };
}

// --- Init Monorepo ---

function initMonorepo(projectRoot, monorepoInfo, branchOpts = {}) {
  const wiRootBase = path.join(projectRoot, WORKITEMS_DIR);

  log("Monorepo detected. Scanning for projects...\n");

  // Find sub-projects
  const projects = findSubProjects(projectRoot, monorepoInfo);

  if (projects.length === 0) {
    log("No sub-projects found. Falling back to single-project init.");
    return initSingleProject(projectRoot, wiRootBase, branchOpts);
  }

  log(`Found ${projects.length} projects: ${projects.map((p) => p.name).join(", ")}\n`);

  // Create base .workitems/
  if (!fs.existsSync(wiRootBase)) {
    fs.mkdirSync(wiRootBase, { recursive: true });
  }

  const results = {};

  for (const project of projects) {
    console.log(`\n${"=".repeat(50)}`);
    console.log(`Initializing: ${project.name}`);
    console.log("=".repeat(50));

    const projectWiRoot = path.join(wiRootBase, project.name);
    results[project.name] = initSingleProject(project.path, projectWiRoot, {
      ...branchOpts,
      name: monorepoName(branchOpts.name, project.name),
    });
  }

  // Init git at .workitems/ root level
  log("\nInitializing git for .workitems/...");
  initGit(wiRootBase);

  // Update .gitignore
  log("Updating project .gitignore...");
  updateGitignore(projectRoot);

  log("\nMonorepo init complete!");
  return results;
}

function findSubProjects(projectRoot, monorepoInfo) {
  const projects = [];

  const searchDirs = ["packages", "apps", "services", "libs"];
  for (const dir of searchDirs) {
    const dirPath = path.join(projectRoot, dir);
    if (!fs.existsSync(dirPath)) continue;

    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const subPath = path.join(dirPath, entry.name);

      // Check if it's a project (has package.json, go.mod, etc.)
      const isProject =
        fs.existsSync(path.join(subPath, "package.json")) ||
        fs.existsSync(path.join(subPath, "go.mod")) ||
        fs.existsSync(path.join(subPath, "Cargo.toml")) ||
        fs.existsSync(path.join(subPath, "pyproject.toml"));

      if (isProject) {
        projects.push({ name: entry.name, path: subPath });
      }
    }
  }

  return projects;
}

/**
 * Monorepo names come as "<project>=<name>[,<project>=<name>]".
 * Returns the name for `projectName`, or undefined (keep existing / default).
 */
function monorepoName(spec, projectName) {
  if (!spec) return undefined;
  for (const part of String(spec).split(",")) {
    const [k, ...rest] = part.split("=");
    if (rest.length && k.trim() === projectName) return rest.join("=").trim();
  }
  return undefined;
}

/** Existing monorepo layout: no meta.json at .workitems/ root, sub-folders that have one. */
function monorepoWiProjects(wiRoot) {
  if (fs.existsSync(path.join(wiRoot, "meta.json"))) return null;
  const subs = fs
    .readdirSync(wiRoot, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name !== ".git" && fs.existsSync(path.join(wiRoot, e.name, "meta.json")))
    .map((e) => e.name);
  return subs.length ? subs : null;
}

// --- Main ---

function init(projectRoot, branchOpts = {}) {
  const absRoot = path.resolve(projectRoot);
  const wiRoot = path.join(absRoot, WORKITEMS_DIR);

  console.log(`Workitem Init v${SCHEMA_VERSION}`);
  console.log(`Project: ${absRoot}\n`);

  // Check if .workitems/ already exists
  if (fs.existsSync(wiRoot)) {
    // Monorepo: repair each project's own folder (never create a root meta.json,
    // which would turn the layout into a single repo)
    const subs = monorepoWiProjects(wiRoot);
    if (subs) {
      const monorepo = detectMonorepo(absRoot);
      const located = monorepo ? findSubProjects(absRoot, monorepo) : [];
      const results = {};
      for (const name of subs) {
        const found = located.find((p) => p.name === name);
        console.log(`\n--- ${name} ---`);
        results[name] = repair(found ? found.path : absRoot, path.join(wiRoot, name), {
          ...branchOpts,
          name: monorepoName(branchOpts.name, name),
        });
      }
      return results;
    }
    if (branchOpts.name && String(branchOpts.name).includes("=")) {
      log("Note: '<project>=<name>' applies to monorepos; using the whole value as this project's name.");
    }
    return repair(absRoot, wiRoot, branchOpts);
  }

  // Check for monorepo
  const monorepo = detectMonorepo(absRoot);
  if (monorepo) {
    return initMonorepo(absRoot, monorepo, branchOpts);
  }

  // Single project
  return initSingleProject(absRoot, wiRoot, branchOpts);
}

// --- CLI ---

if (require.main === module) {
  const args = process.argv.slice(2);

  if (args.includes("--help")) {
    console.log("Usage: node init.js [project-root] [--restrict <csv>] [--unrestrict <csv>] [--name <name>]");
    console.log("\nInitializes .workitems/ for workitem tracking.");
    console.log("If .workitems/ exists, runs in repair mode.");
    console.log("\n  --restrict <csv>    Branches to skip during auto-link (extends defaults)");
    console.log("  --unrestrict <csv>  Branches to allow auto-link on (removes from defaults)");
    console.log("  --name <name>       Project name (monorepo: <project>=<name>[,...]); the project id never changes");
    process.exit(0);
  }

  const branchOpts = { restrict: [], unrestrict: [] };
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--restrict" && i + 1 < args.length) {
      branchOpts.restrict = args[++i].split(",").map((s) => s.trim()).filter(Boolean);
    } else if (a === "--unrestrict" && i + 1 < args.length) {
      branchOpts.unrestrict = args[++i].split(",").map((s) => s.trim()).filter(Boolean);
    } else if (a === "--name" && i + 1 < args.length) {
      branchOpts.name = args[++i];
    } else if (!a.startsWith("-")) {
      positional.push(a);
    }
  }
  const projectRoot = positional[0] || process.cwd();

  init(projectRoot, branchOpts);
}

module.exports = { init, repair, checkHealth, installGuardHook, GUARD_SCRIPT };
