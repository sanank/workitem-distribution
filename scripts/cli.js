#!/usr/bin/env node

/**
 * /workitem CLI — Entry Point
 *
 * Routes subcommands to their handlers.
 *
 * Usage:
 *   workitem --new [title]
 *   workitem --init [project-root] [--name <name>]
 *   workitem --version
 *   workitem --update [--check | --to <X.Y.Z> | --rollback] [--source <url>]
 *   workitem --project [name]
 *   workitem --commit <wi-id>
 *   workitem --rebase
 *   workitem --revise                          (catch up: graph + changes since last revise)
 *   workitem --doc [<name> [--kind <k>] [--title "<t>"]]
 *   workitem --doc --group <name> [--describe "<d>"] [<slug>...]
 *   workitem --doc --revise [<selector|slug>...] [--bump patch|minor|major]
 *   workitem --doc --diff <slug> [from] [to]
 *   workitem --connect [--port <n>] [--no-open] [--list] [--stop] [--foreground]
 *   workitem --connect --keep-alive <HH:MM-HH:MM|off> | --idle-stop <hours|0> | --hibernate-after <s>
 *   workitem --connect --lifetime-reset [key] | --reset-token
 *   workitem --connect --port80 <on|off> | --hosts <add|remove|status>
 *                                              (one shared web view for all projects)
 *   workitem --plan [<session>]                (planning sessions from the web view)
 *   workitem --plan --confirm <session>        (turn a session's drafts into WI(s), commit)
 *   workitem --plan --discard <session>
 *   workitem --feedback [--wi <id>] --rating <1-5> --comment "<text>"
 *   workitem --summary
 *   workitem --lint [wi-id | <file path>...] [--fix]
 *   workitem --work [WI#NNN] [--done]          (guard: allow project edits for one WI)
 *   workitem --unguard [minutes] --reason "<why>" | --end   (user only)
 *   workitem --test [wi-id]
 *   workitem --remote [key <host> --generate | setup <address> | test [host] | key [host]]
 *            (setup and key: [--generate | --key <path>] [--alias <name>]; setup: [--existing] [--trust <fingerprint>])
 *   workitem --tools [--install <name> | --uninstall <name> | --detect]
 *   workitem [WI#NNN]            (resume — only when it is the sole argument)
 *   workitem <free text...>      (asks: "Did you mean a new WI?")
 *   workitem <any command> --help | -h   (prints the command help, runs nothing)
 *   workitem
 */

const path = require("path");
const fs = require("fs");

// --- Resolve project and workitem roots ---

function findProjectRoot(startDir) {
  let dir = startDir || process.cwd();
  while (dir !== path.dirname(dir)) {
    // Check for common project markers
    if (
      fs.existsSync(path.join(dir, "package.json")) ||
      fs.existsSync(path.join(dir, "go.mod")) ||
      fs.existsSync(path.join(dir, "Cargo.toml")) ||
      fs.existsSync(path.join(dir, ".git"))
    ) {
      return dir;
    }
    dir = path.dirname(dir);
  }
  return startDir || process.cwd();
}

function findWIRoot(projectRoot) {
  const wiRoot = path.join(projectRoot, ".workitems");
  if (!fs.existsSync(wiRoot)) return null;

  // Check if single repo (meta.json at root) or monorepo (subdirs with meta.json)
  if (fs.existsSync(path.join(wiRoot, "meta.json"))) {
    return wiRoot; // Single repo
  }

  // Monorepo — return base, caller must select project
  return wiRoot;
}

/** An argument that names a file rather than a WI number. */
function looksLikePath(arg) {
  return /[\\/]/.test(arg) || /\.md$/i.test(arg);
}

// --- Monorepo: the selected project (.workitems/active-project.json, local, git-ignored) ---

const ACTIVE_PROJECT = "active-project.json";

function readActiveProject(wiRoot) {
  try {
    return JSON.parse(fs.readFileSync(path.join(wiRoot, ACTIVE_PROJECT), "utf-8")).name || null;
  } catch {
    return null;
  }
}

function writeActiveProject(wiRoot, name) {
  const gi = path.join(wiRoot, ".gitignore");
  const have = fs.existsSync(gi) ? fs.readFileSync(gi, "utf-8") : "";
  if (!have.split(/\r?\n/).includes(ACTIVE_PROJECT)) {
    fs.writeFileSync(gi, (have && !have.endsWith("\n") ? have + "\n" : have) + ACTIVE_PROJECT + "\n");
  }
  fs.writeFileSync(path.join(wiRoot, ACTIVE_PROJECT), JSON.stringify({ name, setAt: new Date().toISOString() }, null, 2) + "\n");
}

function isMonorepo(wiRoot) {
  if (!wiRoot) return false;
  // Monorepo if no meta.json at root but has subdirectories with meta.json
  if (fs.existsSync(path.join(wiRoot, "meta.json"))) return false;

  const entries = fs.readdirSync(wiRoot, { withFileTypes: true });
  return entries.some(
    (e) =>
      e.isDirectory() &&
      e.name !== ".git" &&
      fs.existsSync(path.join(wiRoot, e.name, "meta.json"))
  );
}

function listProjects(wiRoot) {
  return fs
    .readdirSync(wiRoot, { withFileTypes: true })
    .filter(
      (e) =>
        e.isDirectory() &&
        e.name !== ".git" &&
        fs.existsSync(path.join(wiRoot, e.name, "meta.json"))
    )
    .map((e) => e.name);
}

// --- Argument Parsing ---

/**
 * Normalize a user-supplied WI title: single line, trimmed, surrounding quotes removed.
 * Returns "" when nothing usable remains (caller treats that as "title missing").
 */
function normalizeTitle(raw) {
  return String(raw || "")
    .replace(/[\r\n]+/g, " ")
    .trim()
    .replace(/^(["'])(.*)\1$/, "$2")
    .replace(/\s+/g, " ")
    .trim();
}

// How a typed WI number is read (utils/resolve.js)
const SCOPE_FLAGS = ["--team", "--me", "--user"];
const WI_TOKEN = /^(WI#)?\d+$/i;
const PEOPLE_FLAGS = ["--assign", "--add-coworker", "--add-reviewer", "--unassign", "--reassign"];
// Commands that take a typed WI number, and commands whose own words must not be touched
const WI_COMMANDS = ["--work", "--commit", "--lint", "--status", "--test", "--group", ...PEOPLE_FLAGS];
const TEXT_COMMANDS = ["--new", "--next-id", "--doc"];
// Flags whose value is free text, so a value of "--help" is not a request for help
const TEXT_VALUE_FLAGS = ["--message", "--reason", "--comment", "--describe"];

/** Is --help or -h among a command's arguments (not as the value of a free-text flag)? */
function asksForHelp(args) {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (TEXT_VALUE_FLAGS.includes(arg)) i++;
    else if (arg === "--help" || arg === "-h") return true;
  }
  return false;
}

/** Store the scope flag at args[i] in flags; returns the index of the last argument used. */
function readScopeFlag(args, i, flags) {
  if (args[i] !== "--user") flags[args[i].slice(2)] = true;
  else if (i + 1 < args.length && !args[i + 1].startsWith("-")) flags.user = args[++i];
  else flags.userError = "Usage: --user <username> WI#NNN";
  return i;
}

/**
 * Take the scope flags out of the arguments of a command that takes a WI number, so
 * `--work --team WI#042` reads like `--work WI#042 --team`. Returns the other arguments.
 */
function takeScopeFlags(args, flags) {
  if (!args.some((a) => WI_COMMANDS.includes(a)) || args.some((a) => TEXT_COMMANDS.includes(a))) return args;
  const rest = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--message" && i + 1 < args.length) rest.push(args[i], args[++i]); // its value is free text
    else if (SCOPE_FLAGS.includes(args[i])) i = readScopeFlag(args, i, flags);
    else rest.push(args[i]);
  }
  return rest;
}

function parseArgs(argv) {
  let args = argv.slice(2);
  const parsed = { command: null, flags: {}, positional: [] };

  // Resume ONLY when the entire input is a single WI token: "WI#42" or "42" —
  // optionally with one number scope (--team | --me | --user <name>) before it.
  // Anything else that starts with a non-flag word is free text — nothing in it
  // (numbers, "--status", ...) is allowed to drive routing.
  const scopeLen = args[0] === "--team" || args[0] === "--me" ? 1 : args[0] === "--user" && args[1] && !args[1].startsWith("-") ? 2 : 0;
  if (scopeLen && args.length === scopeLen + 1 && WI_TOKEN.test(args[scopeLen])) {
    parsed.command = "resume";
    parsed.flags.wiId = args[scopeLen].replace(/^WI#/i, "");
    if (scopeLen === 2) parsed.flags.user = args[1];
    else parsed.flags[args[0].slice(2)] = true;
    return parsed;
  }
  if (args.length > 0 && !args[0].startsWith("-")) {
    if (args.length === 1 && /^(WI#)?\d+$/i.test(args[0])) {
      parsed.command = "resume";
      parsed.flags.wiId = args[0].replace(/^WI#/i, "");
    } else {
      parsed.command = "freetext";
      parsed.flags.text = args.join(" ").trim();
    }
    return parsed;
  }

  // Before anything else is read: asking about a command must never run it
  if (asksForHelp(args)) {
    parsed.command = "help";
    return parsed;
  }

  args = takeScopeFlags(args, parsed.flags);

  // `--doc` changes the meaning of `--revise` (revise docs, not the project)
  // and `--group` (doc group, not WI group), wherever it appears.
  const hasDoc = args.includes("--doc");
  const takePositionals = (i, into) => {
    while (i + 1 < args.length && !args[i + 1].startsWith("-")) into.push(args[++i]);
    return i;
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];

    if (arg === "--doc") {
      parsed.command = "doc";
      parsed.flags.docArgs = parsed.flags.docArgs || [];
      i = takePositionals(i, parsed.flags.docArgs);
    } else if (arg === "--revise") {
      if (hasDoc) {
        parsed.flags.revise = true;
        parsed.flags.docArgs = parsed.flags.docArgs || [];
        i = takePositionals(i, parsed.flags.docArgs);
      } else {
        parsed.command = "revise";
      }
    } else if (arg === "--group" && hasDoc) {
      parsed.flags.docGroup = "";
      if (i + 1 < args.length && !args[i + 1].startsWith("-")) parsed.flags.docGroup = args[++i];
      parsed.flags.docArgs = parsed.flags.docArgs || [];
      i = takePositionals(i, parsed.flags.docArgs);
    } else if (arg === "--diff" && hasDoc) {
      parsed.flags.diff = true;
      parsed.flags.docArgs = parsed.flags.docArgs || [];
      i = takePositionals(i, parsed.flags.docArgs);
    } else if (arg === "--describe") {
      if (i + 1 < args.length) parsed.flags.describe = args[++i];
    } else if (arg === "--kind") {
      if (i + 1 < args.length) parsed.flags.kind = args[++i];
    } else if (arg === "--title") {
      if (i + 1 < args.length) parsed.flags.title = normalizeTitle(args[++i]);
    } else if (arg === "--bump") {
      if (i + 1 < args.length) parsed.flags.bump = args[++i];
    } else if (arg === "--init") {
      parsed.command = "init";
      if (i + 1 < args.length && !args[i + 1].startsWith("-")) {
        parsed.flags.projectRoot = args[++i];
      }
    } else if (arg === "--plan") {
      parsed.command = "plan";
      if (i + 1 < args.length && !args[i + 1].startsWith("-")) parsed.flags.planId = args[++i];
    } else if (arg === "--confirm") {
      parsed.flags.confirm = true;
      if (i + 1 < args.length && !args[i + 1].startsWith("-")) parsed.flags.planId = args[++i];
    } else if (arg === "--discard") {
      parsed.flags.discard = true;
      if (i + 1 < args.length && !args[i + 1].startsWith("-")) parsed.flags.planId = args[++i];
    } else if (arg === "--name") {
      if (i + 1 < args.length) parsed.flags.name = args[++i];
    } else if (arg === "--connect") {
      parsed.command = "connect";
    } else if (arg === "--port") {
      if (i + 1 < args.length) parsed.flags.port = args[++i];
    } else if (arg === "--no-open") {
      parsed.flags.noOpen = true;
    } else if (arg === "--stop") {
      parsed.flags.stop = true;
    } else if (arg === "--foreground") {
      parsed.flags.foreground = true;
    } else if (arg === "--keep-alive" || arg === "--idle-stop" || arg === "--hibernate-after") {
      // connect lifetime settings; the value is validated by utils/connect-settings.js
      const key = { "--keep-alive": "keepAlive", "--idle-stop": "idleStopHours", "--hibernate-after": "hibernateSeconds" }[arg];
      parsed.flags.lifetimeSet = parsed.flags.lifetimeSet || {};
      parsed.flags.lifetimeSet[key] = i + 1 < args.length ? args[++i] : "";
    } else if (arg === "--lifetime-reset") {
      parsed.flags.lifetimeReset = i + 1 < args.length && !args[i + 1].startsWith("-") ? args[++i] : true;
    } else if (arg === "--port80" || arg === "--hosts") {
      // validated by commands/connect.js; a missing value prints the usage
      parsed.flags[arg.slice(2)] = i + 1 < args.length && !args[i + 1].startsWith("-") ? args[++i] : "";
    } else if (arg === "--reset-token") {
      parsed.flags.resetToken = true;
    } else if (arg === "--restrict") {
      if (i + 1 < args.length) {
        parsed.flags.restrict = args[++i].split(",").map((s) => s.trim()).filter(Boolean);
      }
    } else if (arg === "--unrestrict") {
      if (i + 1 < args.length) {
        parsed.flags.unrestrict = args[++i].split(",").map((s) => s.trim()).filter(Boolean);
      }
    } else if (arg === "--new") {
      parsed.command = "new";
      // Title = all following args up to the next flag (titles contain spaces)
      const words = [];
      while (i + 1 < args.length && !args[i + 1].startsWith("-")) {
        words.push(args[++i]);
      }
      const title = normalizeTitle(words.join(" "));
      if (title) parsed.flags.title = title;
    } else if (arg === "--version") {
      parsed.command = "version";
      if (args.includes("--list")) parsed.flags.list = true;
      if (args.includes("--current")) parsed.flags.current = true;
    } else if (arg === "--update") {
      parsed.command = "update";
    } else if (arg === "--check") {
      parsed.flags.check = true;
    } else if (arg === "--to") {
      if (i + 1 < args.length) parsed.flags.to = args[++i];
    } else if (arg === "--rollback") {
      parsed.flags.rollback = true;
    } else if (arg === "--source") {
      if (i + 1 < args.length) parsed.flags.source = args[++i];
    } else if (arg === "--project") {
      parsed.command = "project";
      if (i + 1 < args.length && !args[i + 1].startsWith("-")) {
        parsed.flags.name = args[++i];
      }
    } else if (arg === "--commit") {
      parsed.command = "commit";
      if (i + 1 < args.length && !args[i + 1].startsWith("-")) {
        parsed.flags.wiId = args[++i];
      }
    } else if (arg === "--message") {
      if (i + 1 < args.length) parsed.flags.message = args[++i];
    } else if (arg === "--group") {
      parsed.command = "group";
      // STRICT: exactly 2 positional args follow, neither may start with '-'
      const p1 = args[i + 1];
      const p2 = args[i + 2];
      if (!p1 || !p2 || p1.startsWith("-") || p2.startsWith("-")) {
        parsed.flags.groupError = "Usage: workitem --group <WI#NNN> <group-name>";
        // Consume any positional-looking args so they don't re-route the command
        if (p1 && !p1.startsWith("-")) i++;
        if (p2 && !p2.startsWith("-")) i++;
      } else {
        parsed.flags.wiId = p1.replace(/^WI#/i, "");
        parsed.flags.groupName = p2;
        i += 2;
      }
    } else if (arg === "--status") {
      parsed.command = "status";
      if (i + 1 < args.length && !args[i + 1].startsWith("-")) {
        parsed.flags.target = args[++i];
      }
    } else if (arg === "--work") {
      parsed.command = "work";
      if (i + 1 < args.length && !args[i + 1].startsWith("-")) parsed.flags.wiId = args[++i].replace(/^WI#/i, "");
    } else if (SCOPE_FLAGS.includes(arg)) {
      i = readScopeFlag(args, i, parsed.flags);
    } else if (arg === "--whoami") {
      parsed.command = "whoami";
    } else if (arg === "--set") {
      parsed.flags.set = i + 1 < args.length && !args[i + 1].startsWith("-") ? args[++i] : "";
    } else if (arg === "--remote") {
      parsed.command = "remote";
      parsed.flags.remoteArgs = [];
      i = takePositionals(i, parsed.flags.remoteArgs);
    } else if (arg === "--generate") {
      parsed.flags.generate = true;
    } else if (arg === "--existing") {
      parsed.flags.existing = true;
    } else if (arg === "--key" || arg === "--trust" || arg === "--alias") {
      // validated by commands/remote.js; a missing value prints the usage
      parsed.flags[arg.slice(2)] = i + 1 < args.length && !args[i + 1].startsWith("-") ? args[++i] : "";
    } else if (arg === "--login") {
      parsed.command = "login";
    } else if (arg === "--assign" || arg === "--add-coworker" || arg === "--add-reviewer" || arg === "--unassign") {
      parsed.command = "people";
      parsed.flags.peopleAction = arg.slice(2);
      if (i + 1 < args.length && !args[i + 1].startsWith("-")) parsed.flags.person = args[++i];
      if (i + 1 < args.length && !args[i + 1].startsWith("-")) parsed.flags.wiId = args[++i];
    } else if (arg === "--reassign") {
      parsed.command = "people";
      parsed.flags.peopleAction = "reassign";
      if (i + 1 < args.length && !args[i + 1].startsWith("-")) parsed.flags.from = args[++i];
      if (i + 1 < args.length && !args[i + 1].startsWith("-")) parsed.flags.to = args[++i];
      if (i + 1 < args.length && !args[i + 1].startsWith("-")) parsed.flags.wiId = args[++i];
    } else if (arg === "--upgrade") {
      parsed.command = "upgrade";
    } else if (arg === "--dry-run") {
      parsed.flags.dryRun = true;
    } else if (arg === "--next-id") {
      parsed.command = "next-id";
      const words = [];
      while (i + 1 < args.length && !args[i + 1].startsWith("-")) words.push(args[++i]);
      const title = normalizeTitle(words.join(" "));
      if (title) parsed.flags.title = title;
    } else if (arg === "--done") {
      parsed.flags.done = true;
    } else if (arg === "--unguard") {
      parsed.command = "unguard";
      if (i + 1 < args.length && !args[i + 1].startsWith("-")) parsed.flags.minutes = args[++i];
    } else if (arg === "--reason") {
      if (i + 1 < args.length) parsed.flags.reason = args[++i];
    } else if (arg === "--end") {
      parsed.flags.end = true;
    } else if (arg === "--refresh") {
      parsed.flags.refresh = true;
    } else if (arg === "--rebase") {
      parsed.command = "rebase";
    } else if (arg === "--feedback") {
      parsed.command = "feedback";
    } else if (arg === "--summary") {
      parsed.command = "summary";
    } else if (arg === "--lint") {
      parsed.command = "lint";
      // a path (has / or \, or ends in .md) is a file to lint and stays positional
      if (i + 1 < args.length && !args[i + 1].startsWith("-") && !looksLikePath(args[i + 1])) {
        parsed.flags.wiId = args[++i];
      }
    } else if (arg === "--fix") {
      parsed.flags.fix = true;
    } else if (arg === "--test") {
      parsed.command = "test";
      if (i + 1 < args.length && !args[i + 1].startsWith("-")) {
        parsed.flags.wiId = args[++i];
      }
    } else if (arg === "--tools") {
      parsed.command = "tools";
    } else if (arg === "--install") {
      parsed.flags.install = true;
      if (i + 1 < args.length && !args[i + 1].startsWith("-")) {
        parsed.flags.toolName = args[++i];
      }
    } else if (arg === "--uninstall") {
      parsed.flags.uninstall = true;
      if (i + 1 < args.length && !args[i + 1].startsWith("-")) {
        parsed.flags.toolName = args[++i];
      }
    } else if (arg === "--detect") {
      parsed.flags.detect = true;
    } else if (arg === "--list") {
      parsed.flags.list = true;
    } else if (arg === "--wi") {
      if (i + 1 < args.length) parsed.flags.wi = args[++i];
    } else if (arg === "--rating") {
      if (i + 1 < args.length) parsed.flags.rating = parseInt(args[++i], 10);
    } else if (arg === "--comment") {
      if (i + 1 < args.length) parsed.flags.comment = args[++i];
    } else if (!arg.startsWith("-")) {
      // In doc mode, positionals after a value flag (e.g. --describe "x" react) still belong to the doc command
      if (hasDoc) (parsed.flags.docArgs = parsed.flags.docArgs || []).push(arg);
      else parsed.positional.push(arg);
    }
  }

  // Default command
  if (!parsed.command) {
    parsed.command = "enter";
  }

  return parsed;
}

// --- Command Handlers ---

function handleInit(flags) {
  const { init } = require("./commands/init");
  const projectRoot = flags.projectRoot || process.cwd();
  init(projectRoot, {
    restrict: flags.restrict || [],
    unrestrict: flags.unrestrict || [],
    name: flags.name,
  });
}

function handleVersion(flags) {
  const { showVersion } = require("./commands/version");
  const mode = flags.current ? "current" : flags.list ? "list" : "full";
  showVersion(mode);
  if (mode === "full") hintV100(findWIRoot(findProjectRoot()));
}

/** "N WI(s) still use format v1.0.0 — run workitem --upgrade" (all projects of a monorepo). */
function hintV100(wiRoot) {
  if (!wiRoot || !fs.existsSync(wiRoot)) return;
  try {
    const { v100Files } = require("./commands/upgrade");
    const roots = isMonorepo(wiRoot) ? listProjects(wiRoot).map((p) => path.join(wiRoot, p)) : [wiRoot];
    const n = roots.reduce((sum, r) => sum + v100Files(r).length, 0);
    if (n) console.log(`\nThis project has ${n} WI(s) in format v1.0.0. Preview the move to v1.1.0 with: workitem --upgrade --dry-run`);
  } catch {}
}

function handleUpdate(flags) {
  const { update, UpdateError } = require("./commands/update");
  try {
    update({ check: flags.check, to: flags.to, rollback: flags.rollback, source: flags.source });
  } catch (e) {
    if (!(e instanceof UpdateError)) throw e;
    console.error(`Update: ${e.message}`);
    process.exit(1);
  }
}

function handleCommit(flags, wiRoot) {
  if (!flags.wiId) {
    console.log("Error: WI ID required. Usage: workitem --commit <wi-id> [--message <msg>]");
    process.exit(1);
  }
  const { commit } = require("./commands/commit");
  commit(wiRoot, flags.wiId, { message: flags.message });
}

function handleRebase(projectRoot, wiRoot) {
  const { rebase } = require("./commands/rebase");
  rebase(projectRoot, wiRoot);
}

function handleFeedback(flags, wiRoot) {
  const { addFeedback, listFeedback } = require("./commands/feedback");

  if (flags.list) {
    listFeedback(wiRoot, flags.wi);
  } else {
    if (!flags.rating || !flags.comment) {
      console.log("Error: --rating and --comment required.");
      console.log('Usage: workitem --feedback --rating <1-5> --comment "<text>" [--wi <id>]');
      process.exit(1);
    }
    addFeedback(wiRoot, {
      wiId: flags.wi,
      rating: flags.rating,
      comment: flags.comment,
    });
  }
}

function handleRevise(projectRoot, wiRoot) {
  const { revise } = require("./commands/revise");
  revise(projectRoot, wiRoot);
}

function handleDoc(flags, wiRoot, projectRoot) {
  const { doc } = require("./commands/doc");
  doc(wiRoot, projectRoot, flags);
}

function handleSummary(wiRoot) {
  const { summary } = require("./commands/summary");
  summary(wiRoot);
}

function handleLint(flags, wiRoot) {
  const { lint, fix } = require("./lint/v1.0.0/linter");
  const { lookupWI } = require("./utils/wi-utils");

  let files = [];

  if (flags.directFiles) {
    for (const f of flags.directFiles) {
      const abs = path.resolve(f);
      if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
        console.log(`File not found: ${f}`);
        process.exit(1);
      }
      files.push(abs);
    }
  } else if (flags.wiId) {
    const matches = lookupWI(wiRoot, flags.wiId);
    if (matches.length === 0) {
      console.log(`WI#${flags.wiId} not found.`);
      process.exit(1);
    }
    files = matches;
  } else {
    // Lint all WI files
    const dateFolders = fs
      .readdirSync(wiRoot, { withFileTypes: true })
      .filter((d) => d.isDirectory() && /^\d{8}$/.test(d.name));

    for (const folder of dateFolders) {
      const folderPath = path.join(wiRoot, folder.name);
      const mdFiles = fs
        .readdirSync(folderPath)
        .filter((f) => f.endsWith(".md"))
        .map((f) => path.join(folderPath, f));
      files.push(...mdFiles);
    }
  }

  if (files.length === 0) {
    console.log("No workitem files found.");
    process.exit(0);
  }

  let hasErrors = false;

  for (const filePath of files) {
    const fileName = path.basename(filePath);

    if (flags.fix) {
      console.log(`Fixing ${fileName}...`);
      const fixResult = fix(filePath);
      if (fixResult.result && (fixResult.result.fixed.length > 0 || fixResult.result.warnings.length > 0)) {
        console.log(fixResult.result.report());
        console.log();
      }
    }

    console.log(`Linting ${fileName}...`);
    const result = lint(filePath);
    console.log(result.report());
    console.log();

    if (result.exitCode === 2) hasErrors = true;
  }

  // Project-wide: the ledger against the files (only once the ledger exists)
  if (!flags.wiId && !flags.directFiles) {
    const { checkLedger } = require("./utils/ledger");
    const r = checkLedger(wiRoot);
    if (!r.skipped) {
      console.log("Checking ledger.jsonl against the WI files...");
      for (const m of r.errors) console.log(`[error]  ${m}`);
      for (const m of r.warnings) console.log(`[warn]   ${m}`);
      console.log(r.errors.length ? `\nLedger: ${r.errors.length} error(s)` : "\nLedger: consistent");
      if (r.errors.length) hasErrors = true;
    }
  }

  process.exit(hasErrors ? 2 : 0);
}

/** --assign / --add-coworker / --add-reviewer / --unassign <user> WI#NNN, --reassign <from> <to> WI#NNN */
function handlePeople(flags, wiRoot) {
  const a = flags.peopleAction;
  const usage = a === "reassign" ? "Usage: workitem --reassign <from> <to> WI#NNN" : `Usage: workitem --${a} <user> WI#NNN`;
  if (!flags.wiId || (a === "reassign" ? !flags.from || !flags.to : !flags.person)) {
    console.log(usage);
    process.exit(1);
  }
  const { changePeople, PeopleError } = require("./commands/people");
  try {
    const r = changePeople(wiRoot, a, { wiId: flags.wiId, user: flags.person, from: flags.from, to: flags.to });
    if (r.upgraded) console.log(`${r.wi} upgraded to the v1.1.0 identity header.`);
    console.log(`${r.wi}: ${r.summary}`);
    if (r.commit && r.commit.committed) console.log("Committed to the .workitems/ git (WI file + ledger).");
  } catch (e) {
    if (!(e instanceof PeopleError)) throw e;
    console.log(`Error: ${e.message}`);
    process.exit(1);
  }
}

/** --upgrade [--dry-run]: v1.0.0 WIs → the v1.1.0 identity header (every project of a monorepo). */
function handleUpgrade(flags, wiRoot) {
  const { upgrade, report, UpgradeError } = require("./commands/upgrade");
  const targets = isMonorepo(wiRoot) ? listProjects(wiRoot).map((p) => [p, path.join(wiRoot, p)]) : [[null, wiRoot]];
  let failed = false;
  for (const [label, root] of targets) {
    try {
      const r = upgrade(root, { dryRun: !!flags.dryRun });
      report(r, label);
      if (r.failed.length) failed = true;
    } catch (e) {
      if (!(e instanceof UpgradeError)) throw e;
      console.log(`${label ? `[${label}] ` : ""}Error: ${e.message}`);
      failed = true;
    }
  }
  if (failed) process.exitCode = 1;
}

/**
 * --next-id [title]: take the next WI number for a WI being drafted in the terminal.
 * Writes the ledger's `created` row (when the project has a ledger) and prints the
 * header lines to use. The number is spent even if the draft is abandoned.
 */
function handleNextId(flags, wiRoot) {
  const { allocate } = require("./utils/ledger");
  const { generateWIFileName } = require("./utils/wi-utils");
  const identity = require("./utils/identity");
  let a;
  try {
    a = allocate(wiRoot, identity.currentUser());
  } catch (e) {
    console.log(`Error: ${e.message}`);
    process.exit(1);
  }
  const pad = (n) => String(n).padStart(3, "0");
  if (a.v110) {
    console.log(`Allocated WI#${pad(a.project)} · [${a.user}] WI#${pad(a.personal)}  (ledger: created)`);
    console.log(`  Line 1:      WI#${pad(a.project)}`);
    console.log(`  Owner line:  [${a.user}] [WI#${pad(a.personal)}] - [role: owner]`);
    console.log("  Schema:      1.1.0  (templates/v1.1.0/workitem.md)");
  } else {
    console.log(`Allocated #${pad(a.project)}`);
    console.log(`  Line 1:      #${pad(a.project)}`);
    console.log("  Schema:      1.0.0  (templates/v1.0.0/workitem.md)");
    console.log(identity.currentUser() ? "  No ledger yet: run workitem --init to start it; later WIs are written as v1.1.0." : "  No username stored: " + identity.SET_HINT);
  }
  console.log(`  File:        ${flags.title ? generateWIFileName(a.project, flags.title) : `${pad(a.project)}_<slug>.md`}`);
}

function handleGroup(flags, wiRoot) {
  if (flags.groupError) {
    console.log(flags.groupError);
    process.exit(1);
  }
  if (!flags.wiId || !flags.groupName) {
    console.log("Usage: workitem --group <WI#NNN> <group-name>");
    process.exit(1);
  }
  const { group } = require("./commands/group");
  group(wiRoot, flags.wiId, flags.groupName);
}

/** --work WI#NNN (taking it up for implementation) / --work --done / --work (show) */
function handleWork(flags, wiRoot) {
  const guard = require("./utils/guard");
  const { lookupWI, readWIStatus, decisionsCheck } = require("./utils/wi-utils");
  const label = (a) => `WI#${String(a.id).padStart(3, "0")} ${a.title}`.trim();

  if (flags.done) {
    const prev = guard.clearActive(wiRoot);
    console.log(prev ? `Done with ${label(prev)} — project edits are guarded again.` : "No WI was active.");
    if (prev && ["missing", "open"].includes(decisionsCheck(path.join(wiRoot, prev.file || "")))) {
      const { findDoc, DECISIONS_SLUG } = require("./commands/doc");
      const command = findDoc(wiRoot, DECISIONS_SLUG) ? "--doc --revise" : "--doc";
      console.log(`Reminder: did this WI make or change an architecture decision? Record it in the KB: workitem ${command} ${DECISIONS_SLUG}`);
    }
    return;
  }
  if (!flags.wiId) {
    const a = guard.readActive(wiRoot);
    console.log(a ? `Active: ${label(a)} (since ${new Date(a.since).toLocaleString()}, ${a.by})` : "No WI is active. Take one up with: workitem --work WI#NNN");
    return;
  }
  const matches = lookupWI(wiRoot, flags.wiId);
  if (!matches.length) {
    console.log(`WI#${flags.wiId} not found.`);
    process.exit(1);
  }
  if (matches.length > 1) {
    console.log(`WI#${flags.wiId} matches several files:\n  ${matches.join("\n  ")}`);
    process.exit(1);
  }
  const st = readWIStatus(matches[0]);
  if (st.status === "complete") {
    console.log(`${st.id} is complete — reopen it or plan a new WI.`);
    process.exit(1);
  }
  const prev = guard.readActive(wiRoot);
  const a = guard.setActive(wiRoot, { id: String(st.id).replace("#", ""), title: st.title, file: matches[0] });
  if (prev && prev.id !== a.id) console.log(`Switched from ${label(prev)}.`);
  console.log(`Active: ${label(a)} — project edits allowed until: workitem --work --done`);
}

/** --unguard [minutes] --reason "<why>" / --unguard --end  (the user lifts the edit rule, logged) */
function handleUnguard(flags, wiRoot) {
  const guard = require("./utils/guard");
  if (flags.end) {
    const e = guard.endUnguard(wiRoot);
    console.log(e ? "Guard back on." : "No override was running.");
    return;
  }
  let entry;
  try {
    entry = guard.unguard(wiRoot, { minutes: flags.minutes, reason: flags.reason });
  } catch (e) {
    console.log(`Error: ${e.message}`);
    process.exit(1);
  }
  try {
    const { commitPaths } = require("./commands/commit");
    commitPaths(wiRoot, [require("path").join(wiRoot, guard.LOG)], `guard: unguard ${entry.minutes}m — ${entry.reason}`);
  } catch {}
  console.log(`Guard lifted for ${entry.minutes} min (until ${new Date(entry.until).toLocaleTimeString()}): ${entry.reason}`);
  console.log("Logged in .workitems/guard-log.jsonl. End early with: workitem --unguard --end");
}

function handleStatus(flags, wiRoot) {
  const { status } = require("./commands/status");
  status(wiRoot, flags);
}

function handleResume(flags, wiRoot) {
  const { lookupWI, readWIStatus } = require("./utils/wi-utils");

  const matches = lookupWI(wiRoot, flags.wiId);
  if (matches.length === 0) {
    console.log(`WI#${flags.wiId} not found.`);
    process.exit(1);
  }

  if (matches.length > 1) {
    console.log(`Multiple matches for WI#${flags.wiId}:`);
    matches.forEach((m, i) => {
      const status = readWIStatus(m);
      console.log(`  ${i + 1}. ${path.relative(wiRoot, m)} [${status.status}]`);
    });
    console.log("\nSpecify the exact file to resume.");
    process.exit(1);
  }

  const status = readWIStatus(matches[0]);
  console.log(`Resuming: ${require("./utils/wi-utils").formatWIRef(status)} — ${status.title}`);
  console.log(`Status: ${status.status}`);
  console.log(`Progress: ${status.progress.items.completed}/${status.progress.items.total} items`);
  console.log(`File: ${matches[0]}`);
}

function handleProject(flags, wiRoot) {
  if (!isMonorepo(wiRoot)) {
    console.log("Single repo detected — project selection not needed.");
    return;
  }

  const projects = listProjects(wiRoot);

  if (flags.name) {
    if (projects.includes(flags.name)) {
      writeActiveProject(wiRoot, flags.name);
      console.log(`Project set: ${flags.name}`);
      console.log(`WI root: ${path.join(wiRoot, flags.name)}`);
      console.log("Other commands use this project until you pick another (stored in .workitems/active-project.json).");
    } else {
      console.log(`Project '${flags.name}' not found.`);
      console.log(`Available: ${projects.join(", ")}`);
      process.exit(1);
    }
  } else {
    const current = readActiveProject(wiRoot);
    console.log(current && projects.includes(current) ? `Current project: ${current}` : "No project selected.");
    console.log("Available projects:");
    projects.forEach((p, i) => console.log(`  ${i + 1}. ${p}${p === current ? "  (current)" : ""}`));
    console.log("\nUse: workitem --project <name>");
  }
}

function handleTools(flags, wiRoot, projectRoot) {
  const {
    detectAllTools,
    loadCatalog,
    loadProjectTools,
    saveProjectTools,
    installToSystem,
    installToProject,
    uninstallFromProject,
    getProjectType,
    loadRegistry,
    saveRegistry,
    detectToolOnSystem,
  } = require("./tools/tools-manager");

  const projectType = getProjectType(wiRoot);

  if (flags.detect) {
    console.log("Detecting tools on system...\n");
    const results = detectAllTools(projectRoot, projectType);
    for (const [id, info] of Object.entries(results)) {
      const status = info.found ? `found (${info.location})` : "not found";
      console.log(`  ${info.name.padEnd(22)} ${status}`);
    }
    console.log("\nDetection complete.");
    return;
  }

  if (flags.install && flags.toolName) {
    const catalog = loadCatalog();
    const toolDef = catalog[flags.toolName];
    if (!toolDef) {
      console.log(`Unknown tool: ${flags.toolName}`);
      console.log(`Available: ${Object.keys(catalog).join(", ")}`);
      process.exit(1);
    }

    const detection = detectToolOnSystem(flags.toolName, toolDef, projectRoot);
    if (!detection.found) {
      console.log(`${toolDef.name} not found on system. Installing...`);
      const ok = installToSystem(flags.toolName, toolDef);
      if (!ok) {
        console.log("System install failed.");
        process.exit(2);
      }
      const registry = loadRegistry();
      registry.tools[flags.toolName] = {
        found: true,
        location: toolDef.install.method === "npm" ? "npm-global" : toolDef.install.method,
        lastChecked: new Date().toISOString(),
      };
      saveRegistry(registry);
    }

    installToProject(wiRoot, flags.toolName, toolDef);
    return;
  }

  if (flags.uninstall && flags.toolName) {
    uninstallFromProject(wiRoot, flags.toolName);
    return;
  }

  // Default: show interactive listing
  const catalog = loadCatalog();
  const detections = detectAllTools(projectRoot, projectType);
  const projectTools = loadProjectTools(wiRoot);

  const categories = {};
  let idx = 1;
  const allItems = [];

  for (const [toolId, info] of Object.entries(detections)) {
    if (!categories[info.category]) categories[info.category] = [];
    const isInstalled = !!projectTools.installed[toolId];
    categories[info.category].push({
      idx: idx++,
      id: toolId,
      name: info.name,
      onSystem: info.found,
      inProject: isInstalled,
    });
  }

  console.log(`\nTools for project [${projectType || "unknown"}]\n`);

  for (const [category, tools] of Object.entries(categories)) {
    const label = category.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
    console.log(`${label}:`);
    for (const tool of tools) {
      let status, action;
      if (tool.inProject) {
        status = "installed";
        action = "[uninstall]";
      } else if (tool.onSystem) {
        status = "available";
        action = "[install]";
      } else {
        status = "not on system";
        action = "[install to system + project]";
      }
      console.log(`  ${String(tool.idx).padStart(2)}. ${tool.name.padEnd(22)} ${status.padEnd(18)} ${action}`);
      allItems.push(tool);
    }
    console.log();
  }

  console.log("Use: workitem --tools --install <name> | --uninstall <name>");
}

function handleNew(flags, wiRoot) {
  const { peekNextId, generateWIFileName } = require("./utils/wi-utils");

  console.log("Entering planning mode for a new workitem...\n");
  const identity = require("./utils/identity");
  if (!identity.currentUser()) console.log("No username is stored yet (needed for personal WI numbers). " + identity.SET_HINT + "\n");

  if (flags.title) {
    console.log(`Title: ${flags.title}`);
    try {
      const nextId = peekNextId(wiRoot);
      console.log(`File (on draft): ${generateWIFileName(nextId, flags.title)}`);
    } catch {
      // Preview only — ignore if meta.json is unreadable
    }
  } else {
    console.log("Title: (not supplied)");
    console.log("\nInfer title from task description? (Yes/No)");
    console.log("  Yes -> Describe the task.   No -> Title:");
    return;
  }

  console.log("\nDescribe the task.");
}

function handleFreeText(flags) {
  console.log("Input is not a recognised command:\n");
  console.log(`  "${flags.text}"\n`);
  console.log("Did you mean a new WI? (Yes/No)");
  console.log("  Yes -> treated as the task description (same as: workitem --new)");
  console.log("  No  -> show subcommand help");
}

function handleEnter() {
  console.log("Workitem — no command given.\n");
  console.log("To plan a new workitem, use: workitem --new [title]\n");
  showHelp();
}

/** The command help: `--help` / `-h` with any command, and no arguments at all. */
function showHelp() {
  console.log("Subcommands:");
  console.log("  <any command> --help | -h       Print this help; the command does not run");
  console.log("  --new [title]                   Plan a new workitem (enters planning mode)");
  console.log("  --init [--restrict <csv>] [--unrestrict <csv>] [--name <name>]  Setup/repair .workitems/, assign project id");
  console.log("  --version                       Show tool version (and whether an update is published)");
  console.log("  --update [--check | --to <v> | --rollback] [--source <url>]  Update the installed tool from the distribution repo");
  console.log("  --project [name]                Select the project other commands use (monorepo; remembered)");
  console.log("  --commit <id> [--message <m>]   Commit WI to .workitems/ git");
  console.log("  --rebase                        Sync project graph with codebase");
  console.log("  --revise                        Catch up: graph + changes since last revise (incl. outside work)");
  console.log("  --doc [name] [--kind k]         List knowledge-base docs, or create one");
  console.log("  --doc --group <name> [slug...]  Define a doc group / tag docs [--describe \"...\"]");
  console.log("  --doc --revise [selector...]    Revise docs (no selector: show options)");
  console.log("  --doc --diff <slug> [from] [to] Compare doc drafts");
  console.log("  --connect [--port n] [--no-open] Open this project in the shared web view (all projects, one server)");
  console.log("  --connect --list | --stop       Server state, lifetime, registered projects / stop the shared server");
  console.log("  --connect --keep-alive <HH:MM-HH:MM|off>  Daily window in which the server never stops");
  console.log("  --connect --idle-stop <hours|0> Stop after this long idle outside the window (0 = never)");
  console.log("  --connect --hibernate-after <s> Release heavy parts after this many seconds with no page");
  console.log("  --connect --lifetime-reset [key] Drop your value(s) so the preset applies (keep-alive, idle-stop, hibernate-after)");
  console.log("  --connect --port80 <on|off>     Listen on port 80 so http://workitem.localhost/ needs no port (next server start)");
  console.log("  --connect --hosts <add|remove|status>  Optional hosts file entry, for browsers that can't resolve workitem.localhost");
  console.log("  --connect --reset-token         New connect token (open pages reload once)");
  console.log("  --plan [session]                List web planning sessions / show one");
  console.log("  --plan --confirm <session>      Create the WI(s) from a session's drafts and commit");
  console.log("  --plan --discard <session>      Delete a planning session and its drafts");
  console.log("  --feedback [--wi <id>] [--rating <1-5>] [--comment \"<c>\"]  Give feedback");
  console.log("  --summary                       Show project graph summary");
  console.log("  --status [id|group] [--refresh] List WI status / detail / group view");
  console.log("  --group <WI#NNN> <name>         Group a WI (strict 2 positional)");
  console.log("  --lint [id] [--fix]             Validate WI structure");
  console.log("  --lint <file path>              Validate one WI file (a path: has / or \\, or ends in .md)");
  console.log("  --test [id]                     Run tests for a WI");
  console.log("  --tools [--install <n> | --uninstall <n> | --detect]  Manage project tools");
  console.log("  --work WI#NNN                   Start implementing a WI (project edits allowed)");
  console.log("  --work                          Show the active WI");
  console.log("  --work --done                   Finish: project edits are guarded again");
  console.log("  --unguard [minutes] --reason \"<why>\"  Allow edits without a WI (user only; --unguard --end stops it)");
  console.log("  WI#NNN                          Resume a workitem (your personal number, see below)");
  console.log("  --whoami [--set <name>]         Show / set your username (stored per machine)");
  console.log("  --remote                        Git hosts set up on this machine, their keys and last test");
  console.log("  --remote key <host> --generate  Step 1: make a key for a git host and show it (--key <path>: use your own)");
  console.log("  --remote setup <address>        Step 2: connect to a repo and test it (makes a key too, if there is none)");
  console.log("  --remote setup <address> --existing  Use your own git access for this host instead of its key");
  console.log("  --remote setup|key ... --alias <name>  A second account on the same host, with its own key: git@<name>:me/repo.git");
  console.log("  --remote test [host] | key [host]  Test the connection / print the public key again");
  console.log("  --login                         Reserved for the portal; explains how identity is set");
  console.log("  --next-id [title]               Take the next WI number for a draft (writes the ledger row)");
  console.log("  --assign | --add-coworker | --add-reviewer | --unassign <user> WI#NNN   Change who is on a WI");
  console.log("  --reassign <from> <to> WI#NNN   Swap one person for another, same role");
  console.log("  --upgrade [--dry-run]           Move v1.0.0 WIs to the v1.1.0 identity header (dry run lists the changes)");
  console.log("");
  console.log("WI numbers: WI#NNN = your personal number (falls back to the project number);");
  console.log("  --team WI#NNN = the project number; --user <name> WI#NNN = that person's; --me WI#NNN = yours, explicitly.");
}

/** Is this name already used in the ledger of the project we are in? (An older name may have capitals.) */
function usernameInLedger(name) {
  const wiRoot = findWIRoot(findProjectRoot());
  if (!wiRoot) return false;
  const { hasUser } = require("./utils/ledger");
  return (isMonorepo(wiRoot) ? listProjects(wiRoot).map((p) => path.join(wiRoot, p)) : [wiRoot]).some((r) => hasUser(r, String(name || "").trim()));
}

/** --whoami: show the stored username; --whoami --set <name>: store it. A human at a terminal is asked once. */
function handleWhoami(flags) {
  const identity = require("./utils/identity");
  const store = (name) => {
    try {
      const d = identity.setIdentity(name, { known: usernameInLedger(name) });
      console.log(`Username set: ${d.username}  (${identity.identityPath()})`);
    } catch (e) {
      console.log(`Error: ${e.message}`);
      process.exitCode = 1;
    }
  };
  if (flags.set !== undefined) return store(flags.set);
  const d = identity.currentUser();
  if (d) {
    console.log(`You are: ${d.username}${d.userId ? ` (portal id ${d.userId})` : ""}  (${identity.identityPath()})`);
    return;
  }
  if (!process.stdin.isTTY) {
    console.log("No username is stored. " + identity.SET_HINT);
    return;
  }
  const rl = require("readline").createInterface({ input: process.stdin, output: process.stdout });
  rl.question("Your portal username (not your git name): ", (answer) => {
    rl.close();
    store(answer);
  });
}

/** --login is reserved for the portal (Chapter 5). */
function handleLogin() {
  console.log("--login is reserved for the workitem portal, which does not exist yet.");
  console.log("Until then your identity is the username stored on this machine:");
  console.log("  workitem --whoami                show it");
  console.log("  workitem --whoami --set <name>   set it (the username you will have on the portal)");
}

// Commands that take a typed WI number, and whether they change things
const WI_TARGETS = {
  resume: { key: "wiId", write: false },
  status: { key: "target", write: false },
  lint: { key: "wiId", write: false },
  test: { key: "wiId", write: false },
  work: { key: "wiId", write: true },
  commit: { key: "wiId", write: true },
  group: { key: "wiId", write: true },
  people: { key: "wiId", write: true },
};

/**
 * A WI number the command did not take although a scope flag was given
 * (`--team WI#042 --commit`): the order to use instead, or null.
 */
function orderHint(parsed) {
  const f = parsed.flags;
  const scope = f.team ? "--team" : f.me ? "--me" : f.user ? `--user ${f.user}` : null;
  const number = parsed.positional.find((a) => WI_TOKEN.test(a));
  if (!scope || !number || !WI_TARGETS[parsed.command]) return null;
  const people = f.peopleAction === "reassign" ? [f.from || "<from>", f.to || "<to>"] : [f.person || "<user>"];
  const command = parsed.command === "people" ? [`--${f.peopleAction}`, ...people] : [`--${parsed.command}`];
  return [...command, scope, number, ...(parsed.command === "group" ? ["<group-name>"] : [])].join(" ");
}

/**
 * Turn the typed WI number into the project number (utils/resolve.js) before the
 * command runs. Prints both numbers when they differ, the fallback note, or both
 * matches of an ambiguous number. Returns false when the command must not run.
 */
function resolveTarget(parsed, wiRoot) {
  const f = parsed.flags;
  if (f.userError) {
    console.log(f.userError);
    process.exit(1);
  }
  const { numOf, resolveWI, projectIdOf } = require("./utils/resolve");
  const t = WI_TARGETS[parsed.command];
  const typed = t && f[t.key];
  if (!typed || numOf(typed) == null) {
    // --status <group>, --work --done, --lint (all): nothing to resolve
    if (f.team || f.me || f.user) {
      const hint = orderHint(parsed);
      console.log(hint ? `The WI number goes after the command: workitem ${hint}` : "--team, --me and --user go with a WI number, e.g. --team WI#042.");
      process.exit(1);
    }
    return true;
  }
  const { readWIStatus, formatWIRef } = require("./utils/wi-utils");
  const identity = require("./utils/identity").currentUser();
  const write = t.write || (parsed.command === "lint" && !!f.fix);
  const r = resolveWI(wiRoot, typed, { team: f.team, me: f.me, user: f.user, identity, write });

  // "WI#042 · [ana] WI#009" — the resolved person's number, else the owner's
  const refOf = (file) => {
    const st = readWIStatus(file);
    const p = r.user && (st.people || []).find((x) => x.user === r.user);
    return p && p.number ? `WI#${String(st.id).replace(/^(WI)?#/, "")} · [${p.user}] WI#${p.number}` : formatWIRef(st);
  };
  const line = (file) => `${refOf(file)} — ${readWIStatus(file).title}`;

  if (r.error) {
    console.log(r.ambiguous ? r.error : `Error: ${r.error}`);
    if (r.ambiguous) {
      console.log(`  --me:   ${r.ambiguous.personal.map(line).join("; ")}`);
      console.log(`  --team: ${r.ambiguous.team.map(line).join("; ")}`);
    }
    process.exit(1);
  }
  if (r.note) console.log(r.note);

  if (r.ambiguous) {
    // a read command: show both
    console.log(`WI#${String(r.number).padStart(3, "0")} matches two WIs (add --me or --team to pick one):`);
    console.log(`  yours (--me):           ${r.ambiguous.personal.map(line).join("; ")}`);
    console.log(`  the project's (--team): ${r.ambiguous.team.map(line).join("; ")}`);
    if (parsed.command === "status") {
      const { status } = require("./commands/status");
      for (const file of r.files) {
        console.log("");
        status(wiRoot, { ...f, target: projectIdOf(file) });
      }
    }
    return false;
  }

  if (!r.files.length) {
    f[t.key] = String(r.number); // the command says "not found"
    return true;
  }
  if (r.files.length > 1) return true; // duplicate project numbers: the command lists them
  const pid = projectIdOf(r.files[0]);
  if (r.scope === "personal" && (parseInt(pid, 10) !== r.number || r.user !== (identity && identity.username))) {
    console.log(`Resolved: ${refOf(r.files[0])}`);
  }
  f[t.key] = pid;
  return true;
}

// --- Main ---

function main() {
  const parsed = parseArgs(process.argv);
  if (parsed.command === "help") return showHelp();
  const projectRoot = findProjectRoot();
  const wiRoot = findWIRoot(projectRoot);

  // Commands that don't need wiRoot
  if (parsed.command === "init") {
    handleInit(parsed.flags);
    const identity = require("./utils/identity");
    if (!identity.currentUser()) console.log("\nNo username is stored yet. " + identity.SET_HINT);
    return;
  }
  // connect serves every registered project; it resolves the project(s) itself
  if (parsed.command === "connect") {
    return require("./commands/connect").connect(projectRoot, wiRoot, parsed.flags);
  }
  if (parsed.command === "version") {
    return handleVersion(parsed.flags);
  }
  // identity is per machine, not per project
  if (parsed.command === "whoami") {
    return handleWhoami(parsed.flags);
  }
  if (parsed.command === "login") {
    return handleLogin();
  }
  // remote access is per machine too
  if (parsed.command === "remote") {
    parsed.flags.remoteArgs.push(...parsed.positional); // an address after the options
    return require("./commands/remote").remote(parsed.flags).then((code) => (process.exitCode = code));
  }
  // update works on the installed skill, not on a project
  if (parsed.command === "update") {
    return handleUpdate(parsed.flags);
  }
  // Lint can work on direct file paths without wiRoot
  if (parsed.command === "lint" && parsed.positional.length > 0 && !orderHint(parsed)) {
    parsed.flags.directFiles = parsed.positional;
    return handleLint(parsed.flags, wiRoot || process.cwd());
  }
  if (parsed.command === "enter" && !wiRoot) {
    console.log("No .workitems/ found. Run: workitem --init");
    return;
  }

  // Commands that need wiRoot
  if (!wiRoot) {
    console.log("Error: .workitems/ not found. Run: workitem --init");
    process.exit(1);
  }

  // --upgrade covers every project of a monorepo, like --init repair
  if (parsed.command === "upgrade") {
    return handleUpgrade(parsed.flags, wiRoot);
  }

  // Resolve project-specific wiRoot for monorepo
  let effectiveWiRoot = wiRoot;
  if (isMonorepo(wiRoot)) {
    // Check if a project flag was passed
    if (parsed.command === "project") {
      return handleProject(parsed.flags, wiRoot);
    }

    // For other commands, need to determine project
    const projects = listProjects(wiRoot);
    const selected = readActiveProject(wiRoot);
    if (projects.length === 1) {
      effectiveWiRoot = path.join(wiRoot, projects[0]);
    } else if (selected && projects.includes(selected)) {
      effectiveWiRoot = path.join(wiRoot, selected);
    } else if (selected) {
      console.log(`The selected project '${selected}' no longer exists. Pick another:`);
      projects.forEach((p, i) => console.log(`  ${i + 1}. ${p}`));
      console.log("\nUse: workitem --project <name>");
      process.exit(1);
    } else {
      console.log("Monorepo detected. Select a project first:");
      projects.forEach((p, i) => console.log(`  ${i + 1}. ${p}`));
      console.log("\nUse: workitem --project <name>");
      process.exit(1);
    }
  }

  if (!resolveTarget(parsed, effectiveWiRoot)) return;

  switch (parsed.command) {
    case "commit":
      return handleCommit(parsed.flags, effectiveWiRoot);
    case "rebase":
      return handleRebase(projectRoot, effectiveWiRoot);
    case "revise":
      return handleRevise(projectRoot, effectiveWiRoot);
    case "doc":
      return handleDoc(parsed.flags, effectiveWiRoot, projectRoot);
    case "plan":
      return require("./commands/plan").planCommand(projectRoot, effectiveWiRoot, parsed.flags);
    case "feedback":
      return handleFeedback(parsed.flags, effectiveWiRoot);
    case "summary":
      return handleSummary(effectiveWiRoot);
    case "lint":
      return handleLint(parsed.flags, effectiveWiRoot);
    case "resume":
      return handleResume(parsed.flags, effectiveWiRoot);
    case "project":
      return handleProject(parsed.flags, wiRoot);
    case "tools":
      return handleTools(parsed.flags, effectiveWiRoot, projectRoot);
    case "group":
      return handleGroup(parsed.flags, effectiveWiRoot);
    case "status":
      return handleStatus(parsed.flags, effectiveWiRoot);
    case "work":
      return handleWork(parsed.flags, effectiveWiRoot);
    case "unguard":
      return handleUnguard(parsed.flags, effectiveWiRoot);
    case "test":
      console.log("Test command — placeholder. To be implemented.");
      break;
    case "new":
      return handleNew(parsed.flags, effectiveWiRoot);
    case "next-id":
      return handleNextId(parsed.flags, effectiveWiRoot);
    case "people":
      return handlePeople(parsed.flags, effectiveWiRoot);
    case "freetext":
      return handleFreeText(parsed.flags);
    case "enter":
      return handleEnter();
    default:
      console.log(`Unknown command: ${parsed.command}`);
      handleEnter();
  }
}

// Run as a command; when required (tests), only export the parser.
if (require.main === module) main();

module.exports = { parseArgs };
