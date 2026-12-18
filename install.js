#!/usr/bin/env node
/**
 * Workitem installer — ships at the root of every bundle (and as scripts/install.js).
 *
 *   node install.js [--dry-run] [--source <url|local:path>] [--target <dir>]
 *   node install.js --restore            put the previous install back
 *   node install.js --uninstall          remove the installed skill and the previous install
 *
 * Installs the files listed in bundle.json (and nothing else — never .git/ or the
 * distribution README) into ~/.claude/skills/workitem/:
 *   1. checks every file against its sha256 in bundle.json
 *   2. copies them into ~/.workitem/install-staging/ and writes release.json
 *   3. stops a connect server running from the installed skill
 *   4. moves the current install to ~/.workitem/previous-install/ (one version back,
 *      outside ~/.claude/skills/ so Claude Code never loads a second skill) and moves
 *      the staging folder into place; on Windows a busy folder is retried, then copied over
 *   5. starts the connect server again from the new files
 *
 * Node built-ins only. Env: WORKITEM_HOME (default ~/.workitem),
 * WORKITEM_SKILL_DIR (default ~/.claude/skills/workitem).
 */

const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { execFileSync } = require("child_process");

const BUSY = new Set(["EBUSY", "EPERM", "EACCES", "ENOTEMPTY"]);
const MIN_NODE = 18;

/** The tool needs Node 18+; say so before anything is touched. */
function checkNode(version = process.versions.node) {
  const major = parseInt(String(version).split(".")[0], 10);
  if (!(major >= MIN_NODE)) throw new Error(`Node.js ${MIN_NODE} or newer is needed (found v${version}). Install it from https://nodejs.org/ and run the installer again.`);
}

function parseArgs(argv) {
  const a = { dryRun: false, restore: false, uninstall: false, source: null, target: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--dry-run") a.dryRun = true;
    else if (argv[i] === "--restore") a.restore = true;
    else if (argv[i] === "--uninstall") a.uninstall = true;
    else if (argv[i] === "--source") a.source = argv[++i];
    else if (argv[i] === "--target") a.target = argv[++i];
    else if (argv[i] === "--help" || argv[i] === "-h") a.help = true;
    else throw new Error(`Unknown option: ${argv[i]}`);
  }
  return a;
}

const stateDir = () => process.env.WORKITEM_HOME || path.join(os.homedir(), ".workitem");
const defaultTarget = () => process.env.WORKITEM_SKILL_DIR || path.join(os.homedir(), ".claude", "skills", "workitem");

/** The bundle root: this folder (root install.js) or its parent (scripts/install.js). */
function bundleRoot() {
  for (const d of [__dirname, path.dirname(__dirname)]) if (fs.existsSync(path.join(d, "bundle.json"))) return d;
  throw new Error(`No bundle.json next to ${__filename} — run install.js from a Workitem bundle.`);
}

const sha256 = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const readJson = (f) => {
  try {
    return JSON.parse(fs.readFileSync(f, "utf-8"));
  } catch {
    return null;
  }
};

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** Run fn, retrying briefly while Windows reports the folder busy (antivirus, an open handle). */
function retry(fn, tries = 10) {
  for (let i = 1; ; i++) {
    try {
      return fn();
    } catch (e) {
      if (i >= tries || !BUSY.has(e.code)) throw e;
      sleepSync(150 * i);
    }
  }
}

const rmrf = (p) => retry(() => fs.rmSync(p, { recursive: true, force: true }));

function walk(dir, base = dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(full, base));
    else out.push(path.relative(base, full).split(path.sep).join("/"));
  }
  return out;
}

/** Copy every file of `from` over `to`, then remove files in `to` that `from` does not have (best effort). */
function copyOver(from, to) {
  const files = walk(from);
  for (const f of files) {
    const dest = path.join(to, f);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    retry(() => fs.copyFileSync(path.join(from, f), dest));
  }
  const keep = new Set(files);
  for (const f of walk(to)) {
    if (keep.has(f)) continue;
    try {
      fs.rmSync(path.join(to, f), { force: true });
    } catch {}
  }
}

/**
 * Put `staging` in place of `target`, keeping the old target as `previous`.
 * Returns "swapped" (folder renames) or "copied" (fallback when the folder stays busy).
 * Never leaves a half-installed skill: if the new folder cannot be put in place, the old one goes back.
 */
function swap(staging, target, previous) {
  rmrf(previous);
  let moved = false;
  if (fs.existsSync(target)) {
    try {
      retry(() => fs.renameSync(target, previous));
      moved = true;
    } catch {
      // The installed folder stays busy (or is on another drive): keep a copy, then copy over it.
      fs.cpSync(target, previous, { recursive: true });
      copyOver(staging, target);
      rmrf(staging);
      return "copied";
    }
  }
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    retry(() => fs.renameSync(staging, target));
    return "swapped";
  } catch (e) {
    try {
      fs.cpSync(staging, target, { recursive: true });
      rmrf(staging);
      return "copied";
    } catch (e2) {
      rmrf(target);
      if (moved) retry(() => fs.renameSync(previous, target));
      throw new Error(`Could not put the new version in place (${e2.message}); the previous install was left as it was.`);
    }
  }
}

function defaultSource(root) {
  if (fs.existsSync(path.join(root, ".git"))) {
    try {
      const url = execFileSync("git", ["-C", root, "remote", "get-url", "origin"], { encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"], windowsHide: true }).trim();
      if (url) return url;
    } catch {}
  }
  return `local:${root}`;
}

/** Stop / start the connect server around the swap, using the util that ships in the bundle. */
function connectControl(root) {
  try {
    return require(path.join(root, "scripts", "utils", "connect-control.js"));
  } catch {
    return null;
  }
}

async function install(opts) {
  const root = bundleRoot();
  const bundle = readJson(path.join(root, "bundle.json"));
  if (!bundle || !Array.isArray(bundle.files)) throw new Error("bundle.json is missing or has no file list.");
  const target = path.resolve(opts.target || defaultTarget());
  const state = stateDir();
  const staging = path.join(state, "install-staging");
  const previous = path.join(state, "previous-install");
  const source = opts.source || defaultSource(root);
  const current = readJson(path.join(target, "release.json"));

  // 1. Check the bundle
  const bad = bundle.files.filter((f) => !fs.existsSync(path.join(root, f.path)) || sha256(path.join(root, f.path)) !== f.sha256);
  if (bad.length) {
    throw new Error(`The bundle is damaged — ${bad.length} file(s) are missing or changed: ${bad.slice(0, 5).map((f) => f.path).join(", ")}` +
      "\nIf it is a git clone on Windows, check that core.autocrlf did not rewrite it (the repo's .gitattributes turns that off).");
  }

  console.log(`Workitem v${bundle.version} → ${target}`);
  console.log(`  source:    ${source}`);
  console.log(`  installed: ${current ? `v${current.version}` : fs.existsSync(target) ? "unknown version" : "nothing yet"}`);

  // What changes
  const installed = new Set(walk(target));
  const added = [], changed = [];
  for (const f of bundle.files) {
    const dest = path.join(target, f.path);
    if (!installed.has(f.path)) added.push(f.path);
    else if (sha256(dest) !== f.sha256) changed.push(f.path);
    installed.delete(f.path);
  }
  for (const meta of ["bundle.json", "release.json"]) installed.delete(meta);
  const removed = [...installed];
  console.log(`  files:     ${bundle.files.length} (${added.length} new, ${changed.length} changed, ${removed.length} removed)`);

  const cc = connectControl(root);
  if (opts.dryRun) {
    for (const [tag, list] of [["new", added], ["changed", changed], ["removed", removed]]) for (const f of list) console.log(`    ${tag.padEnd(7)} ${f}`);
    if (cc) await cc.stopServing(path.join(target, "scripts"), { dryRun: true, log: (m) => console.log(`  ${m}`) });
    console.log("\n[dry run] Nothing was written.");
    return { dryRun: true, version: bundle.version, added, changed, removed };
  }

  // 2. Stage
  rmrf(staging);
  for (const f of bundle.files) {
    const dest = path.join(staging, f.path);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(root, f.path), dest);
  }
  fs.copyFileSync(path.join(root, "bundle.json"), path.join(staging, "bundle.json"));
  const release = { version: bundle.version, commit: bundle.commit, builtAt: bundle.builtAt, installedAt: new Date().toISOString(), source };
  fs.writeFileSync(path.join(staging, "release.json"), JSON.stringify(release, null, 2) + "\n");

  // 3-5. Stop connect, swap, start connect
  const log = (m) => console.log(`  ${m}`);
  const stop = cc ? await cc.stopServing(path.join(target, "scripts"), { log }) : { none: true };
  const how = swap(staging, target, previous);
  let restarted = null;
  if (stop.stopped) {
    const scc = connectControl(target) || cc;
    restarted = await scc.startServing(path.join(target, "scripts"), stop.stopped.port, { log });
  }

  console.log(`\nInstalled Workitem v${bundle.version} (${bundle.files.length} files${how === "copied" ? ", copied over a busy folder" : ""}).`);
  if (current || fs.existsSync(previous)) {
    console.log(`Previous install${current ? ` (v${current.version})` : ""} kept in ${previous}`);
    console.log(`  To go back: node "${path.join(target, "scripts", "install.js")}" --restore`);
  }
  console.log(`Connect server: ${stop.stopped ? (restarted ? "restarted" : "stopped, could not restart") : "not restarted (none running from this install)"}`);
  console.log("Open a new Claude Code session to use /workitem.");
  return { version: bundle.version, how, previous: current ? current.version : null, restarted: !!restarted, release };
}

async function restore(opts) {
  const target = path.resolve(opts.target || defaultTarget());
  const state = stateDir();
  const previous = path.join(state, "previous-install");
  if (!fs.existsSync(previous)) throw new Error(`Nothing to restore: ${previous} does not exist.`);
  const from = readJson(path.join(target, "release.json"));
  const to = readJson(path.join(previous, "release.json"));
  console.log(`Restoring ${to ? `v${to.version}` : "the previous install"} over ${from ? `v${from.version}` : "the current install"} in ${target}`);
  if (opts.dryRun) return console.log("[dry run] Nothing was written.");
  const cc = connectControl(target);
  const log = (m) => console.log(`  ${m}`);
  const stop = cc ? await cc.stopServing(path.join(target, "scripts"), { log }) : { none: true };
  const tmp = path.join(state, "restore-staging");
  rmrf(tmp);
  retry(() => fs.renameSync(previous, tmp));
  swap(tmp, target, previous);
  if (stop.stopped) await (connectControl(target) || cc).startServing(path.join(target, "scripts"), stop.stopped.port, { log });
  console.log(`Restored. The version it replaced is now in ${previous} (run --restore again to switch back).`);
}

/**
 * Remove the installed skill and the previous install. Never touches the rest of
 * ~/.workitem/ (project registry, planning sessions) or any project's .workitems/.
 */
async function uninstall(opts) {
  const target = path.resolve(opts.target || defaultTarget());
  const state = stateDir();
  const previous = path.join(state, "previous-install");
  const current = readJson(path.join(target, "release.json"));
  const gone = [target, previous, path.join(state, "install-staging"), path.join(state, "restore-staging")].filter((p) => fs.existsSync(p));
  console.log(`Uninstalling Workitem${current ? ` v${current.version}` : ""}`);
  if (!gone.length) return console.log(`Nothing to remove: ${target} does not exist.`);
  for (const p of gone) console.log(`  remove  ${p}`);
  console.log(`  keep    ${state} (project registry, planning sessions) and every project's .workitems/`);
  if (opts.dryRun) return console.log("\n[dry run] Nothing was removed.");
  const cc = connectControl(target);
  if (cc) await cc.stopServing(path.join(target, "scripts"), { log: (m) => console.log(`  ${m}`) });
  for (const p of gone) rmrf(p);
  console.log("\nUninstalled. Open a new Claude Code session; /workitem is no longer available.");
}

if (require.main === module) {
  let opts;
  try {
    checkNode();
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    process.exit(2);
  }
  if (opts.help) {
    const header = fs.readFileSync(__filename, "utf-8").replace(/\r/g, "").split("*/")[0];
    console.log(header.split("\n").slice(2).map((l) => l.replace(/^ \* ?/, "")).join("\n"));
    process.exit(0);
  }
  (opts.uninstall ? uninstall(opts) : opts.restore ? restore(opts) : install(opts)).catch((e) => {
    console.error(`\n${opts.uninstall ? "Uninstall" : opts.restore ? "Restore" : "Install"} failed: ${e.message}`);
    process.exit(1);
  });
}

module.exports = { install, restore, uninstall, swap, parseArgs, checkNode };
