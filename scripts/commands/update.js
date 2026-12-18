/**
 * /workitem --update — install the newest released version from the distribution repo.
 *
 *   node cli.js --update                 install the newest vX.Y.Z (asks nothing; the skill asks first)
 *   node cli.js --update --check         installed vs newest and what is new; changes nothing
 *   node cli.js --update --to <X.Y.Z>    install that version (a downgrade is allowed and said so)
 *   node cli.js --update --rollback      put the previous install back (install.js --restore)
 *   node cli.js --update --source <url>  update from <url> (switches a local install to the repo)
 *
 * Where from: `source` in the installed release.json (written by install.js). A `local:`
 * source (npm run release on the maintainer's machine) is refused unless --source is given.
 *
 * How: `git ls-remote --tags <source>` lists the versions; the highest vX.Y.Z wins (not the
 * `latest` tag, which an old clone may hold stale). That tag is cloned (--depth 1) into a temp
 * folder, bundle.json must name the same version and every file must match its sha256, then
 * the bundle's own install.js installs it (staging + swap, previous install kept, connect
 * restarted). The temp folder is always removed. Git uses the user's own credentials.
 *
 * Writes only the installed skill folder and ~/.workitem/ (update-check.json, the installer's
 * staging and previous install) — never a project or its .workitems/.
 *
 * Env: WORKITEM_HOME (default ~/.workitem), WORKITEM_SKILL_DIR (the install to update).
 */

const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { spawnSync } = require("child_process");

/** The folder that holds cli.js: scripts/ in an install, the repo root in the source checkout. */
const RUNNING_ROOT = path.resolve(__dirname, "..");
const CACHE_FILE = "update-check.json";
const CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const TAG_RE = /^v(\d+)\.(\d+)\.(\d+)$/;

class UpdateError extends Error {}

const stateDir = () => process.env.WORKITEM_HOME || path.join(os.homedir(), ".workitem");
const readJson = (f) => {
  try {
    return JSON.parse(fs.readFileSync(f, "utf-8"));
  } catch {
    return null;
  }
};

/** True when running from the source repo (it has package.json and distribution/; a bundle has neither). */
function isSourceCheckout(root = RUNNING_ROOT) {
  return fs.existsSync(path.join(root, "package.json")) && fs.existsSync(path.join(root, "distribution"));
}

/** The installed skill folder this run updates. */
function skillDir(opts = {}) {
  if (opts.target) return path.resolve(opts.target);
  if (process.env.WORKITEM_SKILL_DIR) return path.resolve(process.env.WORKITEM_SKILL_DIR);
  if (!isSourceCheckout()) return path.dirname(RUNNING_ROOT);
  return path.join(os.homedir(), ".claude", "skills", "workitem");
}

/** release.json of the install that is running (null in the source checkout). */
function runningRelease() {
  return isSourceCheckout() ? null : readJson(path.join(path.dirname(RUNNING_ROOT), "release.json"));
}

/** Compare two X.Y.Z versions: <0, 0, >0. */
function compareVersions(a, b) {
  const pa = String(a).split(".").map(Number);
  const pb = String(b).split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  return 0;
}

/**
 * Parse `git ls-remote --tags` output.
 * Returns { versions: [{ version, commit }] highest first, latest: commit | null }.
 * Annotated tags list a peeled line (`refs/tags/vX^{}`) with the commit; that one wins.
 */
function parseTags(out) {
  const commits = new Map();
  for (const line of String(out).split(/\r?\n/)) {
    const m = /^([0-9a-f]{7,})\s+refs\/tags\/(.+?)(\^\{\})?$/.exec(line.trim());
    if (!m) continue;
    if (m[3] || !commits.has(m[2])) commits.set(m[2], m[1]);
  }
  const versions = [...commits]
    .filter(([tag]) => TAG_RE.test(tag))
    .map(([tag, commit]) => ({ version: tag.slice(1), commit }))
    .sort((a, b) => compareVersions(b.version, a.version));
  return { versions, latest: commits.get("latest") || null };
}

function runGit(args, { cwd, timeout = 60000 } = {}) {
  const r = spawnSync("git", args, {
    cwd,
    encoding: "utf-8",
    windowsHide: true,
    timeout,
    // Never wait on a credentials prompt: fail and say so instead
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" },
  });
  return { code: r.status, out: r.stdout || "", err: (r.stderr || "").trim(), error: r.error };
}

/** Turn a failed git call on the remote into a message a user can act on. */
function remoteError(source, r) {
  if (r.error && r.error.code === "ENOENT") return new UpdateError("git was not found — install Git (https://git-scm.com/) and try again.");
  if (r.error && r.error.code === "ETIMEDOUT") return new UpdateError(`Timed out reaching ${source} — check the network and try again.`);
  const first = r.err.split(/\r?\n/).find((l) => l.trim()) || `git exited with ${r.code}`;
  if (/Authentication failed|Permission denied|could not read Username|terminal prompts disabled|Repository not found|403/i.test(r.err)) {
    return new UpdateError(`Access to ${source} was refused (${first}). Check that you can clone it with git.`);
  }
  if (/resolve host|Failed to connect|unreachable|timed out|Connection refused|unable to access|Could not read from remote/i.test(r.err)) {
    return new UpdateError(`Cannot reach ${source} — offline? (${first})`);
  }
  return new UpdateError(`git could not read ${source}: ${first}`);
}

/** The published versions of `source`, highest first. Throws UpdateError when it cannot tell. */
function listVersions(source, { timeout } = {}) {
  const r = runGit(["ls-remote", "--tags", source], { timeout });
  if (r.code !== 0 || r.error) throw remoteError(source, r);
  const tags = parseTags(r.out);
  if (!tags.versions.length) throw new UpdateError(`${source} has no released versions (no vX.Y.Z tags).`);
  return tags;
}

/** Where to update from: --source, else release.json's source (never a local: one). */
function resolveSource(opts, release) {
  if (opts.source) return opts.source;
  if (isSourceCheckout() && !opts.target && !process.env.WORKITEM_SKILL_DIR) {
    throw new UpdateError("This is the source repo — use npm run release here, or --update --source <url> to update the installed skill from the distribution repo.");
  }
  if (!release) throw new UpdateError(`No release.json in ${skillDir(opts)} — install the tool from the distribution repo first (see its README).`);
  if (!release.source || String(release.source).startsWith("local:")) {
    throw new UpdateError("Installed from the source repo — use npm run release there, or --update --source <url> to switch this install to the distribution repo.");
  }
  return release.source;
}

const sha256 = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

/** Clone tag vX.Y.Z of `source` into a new temp folder and check it. Returns the folder; the caller removes it. */
function fetchBundle(source, version) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "workitem-update-"));
  const dir = path.join(tmp, "bundle");
  try {
    const r = runGit(["clone", "-q", "--depth", "1", "--branch", `v${version}`, "-c", "advice.detachedHead=false", source, dir]);
    if (r.code !== 0 || r.error) throw remoteError(source, r);
    const bundle = readJson(path.join(dir, "bundle.json"));
    if (!bundle || !Array.isArray(bundle.files)) throw new UpdateError(`v${version} has no usable bundle.json — not installed.`);
    if (bundle.version !== version) throw new UpdateError(`Tag v${version} holds a bundle for v${bundle.version} — not installed.`);
    const bad = bundle.files.filter((f) => !fs.existsSync(path.join(dir, f.path)) || sha256(path.join(dir, f.path)) !== f.sha256);
    if (bad.length) {
      throw new UpdateError(`v${version} failed the checksum check (${bad.length} file(s): ${bad.slice(0, 3).map((f) => f.path).join(", ")}) — not installed.`);
    }
    return { tmp, dir, bundle };
  } catch (e) {
    removeTemp(tmp);
    throw e;
  }
}

function removeTemp(tmp) {
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {}
}

/** Notes of the versions after `from` up to `to`, read from the fetched bundle's version.js. */
function notesBetween(bundleDir, from, to) {
  let versions = [];
  try {
    versions = require(path.join(bundleDir, "scripts", "commands", "version.js")).VERSIONS || [];
  } catch {}
  const lo = compareVersions(from, to) < 0 ? from : to;
  const hi = compareVersions(from, to) < 0 ? to : from;
  return versions.filter((v) => compareVersions(v.version, lo) > 0 && compareVersions(v.version, hi) <= 0);
}

// --- update-check cache (read by --version) ---

function readCache() {
  return readJson(path.join(stateDir(), CACHE_FILE));
}

function writeCache(source, tags) {
  try {
    fs.mkdirSync(stateDir(), { recursive: true });
    const latest = tags.latest && (tags.versions.find((v) => v.commit === tags.latest) || {}).version;
    const data = { checkedAt: new Date().toISOString(), source, newest: tags.versions[0].version, latest: latest || null };
    fs.writeFileSync(path.join(stateDir(), CACHE_FILE), JSON.stringify(data, null, 2) + "\n");
  } catch {}
}

/**
 * The newest published version for --version: from the cache when it is under 24 hours old and
 * for the same source, otherwise asked with a short timeout. Offline falls back to the cache, silently.
 * Returns { newest, checkedAt, fromCache } or null (no distribution source, or nothing known).
 */
function availableUpdate({ timeout = 3000, maxAgeMs = CACHE_MAX_AGE_MS } = {}) {
  const release = runningRelease() || readJson(path.join(skillDir(), "release.json"));
  if (!release || !release.source || String(release.source).startsWith("local:")) return null;
  const cache = readCache();
  const usable = cache && cache.source === release.source && cache.newest;
  if (usable && Date.now() - Date.parse(cache.checkedAt) < maxAgeMs) return { newest: cache.newest, checkedAt: cache.checkedAt, fromCache: true };
  try {
    const tags = listVersions(release.source, { timeout });
    writeCache(release.source, tags);
    return { newest: tags.versions[0].version, checkedAt: new Date().toISOString(), fromCache: false };
  } catch {
    return usable ? { newest: cache.newest, checkedAt: cache.checkedAt, fromCache: true } : null;
  }
}

// --- the command ---

function runInstaller(script, args) {
  const r = spawnSync(process.execPath, [script, ...args], { stdio: "inherit", windowsHide: true, env: process.env });
  if (r.error) throw new UpdateError(`Could not run ${script}: ${r.error.message}`);
  return r.status;
}

/**
 * Run --update. Returns a summary object (also used by tests); throws UpdateError on a refusal.
 * opts: { check, to, rollback, source, target, log }
 */
function update(opts = {}) {
  const log = opts.log || ((m) => console.log(m));
  const target = skillDir(opts);
  const release = readJson(path.join(target, "release.json"));

  if (opts.rollback) {
    const installer = path.join(target, "scripts", "install.js");
    if (!fs.existsSync(installer)) throw new UpdateError(`No installer in ${target} — nothing to roll back.`);
    const code = runInstaller(installer, ["--restore", "--target", target]);
    if (code !== 0) throw new UpdateError("Rollback failed (see above); the install was left as it was.");
    log("Start a new Claude Code session to load the restored version.");
    return { action: "rollback" };
  }

  const source = resolveSource(opts, release);
  const current = release && release.version;
  const tags = listVersions(source);
  writeCache(source, tags);
  const newest = tags.versions[0].version;

  let want = newest;
  if (opts.to) {
    want = String(opts.to).replace(/^v/, "");
    if (!tags.versions.some((v) => v.version === want)) {
      throw new UpdateError(`v${want} is not published at ${source}. Available: ${tags.versions.map((v) => `v${v.version}`).join(", ")}`);
    }
  }

  const switching = opts.source && release && release.source !== opts.source;
  log(`Installed: ${current ? `v${current}` : "unknown version"}${release && release.source ? ` (from ${release.source})` : ""}`);
  log(`Newest:    v${newest} at ${source}`);
  const latestAt = tags.latest && tags.versions.find((v) => v.commit === tags.latest);
  if (tags.latest && (!latestAt || latestAt.version !== newest)) {
    log(`Note: the latest tag points at ${latestAt ? `v${latestAt.version}` : "a commit without a version tag"}, not at v${newest} — a publish may not have been pushed fully.`);
  }

  if (current && compareVersions(want, current) === 0 && !switching) {
    log(`\nAlready on ${opts.to ? "" : "the latest version, "}v${current}.`);
    return { action: "none", current, newest };
  }

  const downgrade = current && compareVersions(want, current) < 0;
  // --check fetches only to show what is new; an install always fetches (and verifies)
  const fetched = !opts.check || (current && compareVersions(want, current) > 0) ? fetchBundle(source, want) : null;
  try {
    const notes = fetched && current && !downgrade ? notesBetween(fetched.dir, current, want) : [];
    if (opts.check) {
      if (downgrade) log(`\nv${want} is older than the installed v${current}; --update --to ${want} would downgrade.`);
      else log(`\nv${want} is available${notes.length ? ":" : "."}`);
      for (const v of notes) log(`  v${v.version}  ${v.notes}`);
      if (!downgrade) log(`\nRun /workitem --update${opts.to ? ` --to ${want}` : ""} to install it.`);
      return { action: "check", current, newest, notes };
    }

    log(`\n${downgrade ? `Downgrading v${current} → v${want}` : `Updating ${current ? `v${current}` : "the install"} → v${want}`}\n`);
    const code = runInstaller(path.join(fetched.dir, "install.js"), ["--source", source, "--target", target]);
    if (code !== 0) throw new UpdateError("The installer failed (see above); the previous install was left in place.");

    log(`\nv${current || "?"} → v${want}${downgrade ? " (downgrade)" : ""}`);
    if (!downgrade) for (const v of notes) log(`  v${v.version}  ${v.notes}`);
    log("Start a new Claude Code session so the new SKILL.md is loaded.");
    return { action: downgrade ? "downgrade" : "update", from: current, to: want, notes };
  } finally {
    if (fetched) removeTemp(fetched.tmp);
  }
}

module.exports = { update, availableUpdate, listVersions, parseTags, compareVersions, skillDir, runningRelease, isSourceCheckout, notesBetween, UpdateError, CACHE_FILE };
