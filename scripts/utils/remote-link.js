/**
 * Make a `.workitems` git use Workitem's SSH config, through core.sshCommand in
 * its local git config. Only `.workitems` gits are ever written, never the code
 * repo around them, and only a value we wrote ourselves is replaced or removed.
 */

const fs = require("fs");
const path = require("path");
const { parseAddress } = require("./remote-hosts");
const { listRegisteredProjects } = require("./registry");
const { readRemotes, usesOurConfig, sshCommand, configPath } = require("./remote-ssh");
const { run, gitEnv } = require("./remote-run");

/** The `.workitems` folder with its own `.git` for a WI root (in a monorepo that is the parent), or null. */
function workitemsGit(wiRoot) {
  let dir = path.resolve(wiRoot);
  if (path.basename(dir) !== ".workitems" && path.basename(path.dirname(dir)) === ".workitems") dir = path.dirname(dir);
  return path.basename(dir) === ".workitems" && fs.existsSync(path.join(dir, ".git")) ? dir : null;
}

const git = (dir, ...args) => run("git", ["-C", dir, ...args], { env: gitEnv() });

async function sshHosts(dir) {
  const r = await git(dir, "config", "--local", "--get-regexp", "^remote\\..*\\.url$");
  const hosts = [];
  for (const line of r.stdout.split(/\r?\n/).filter(Boolean)) {
    try {
      const a = parseAddress(line.slice(line.indexOf(" ") + 1));
      if (a.protocol === "ssh") hosts.push(a.host);
    } catch {} // a local folder or another protocol
  }
  return hosts;
}

const isOurs = (value) => value.includes(configPath().replace(/\\/g, "/"));

/**
 * Bring one `.workitems` git in line with remotes.json.
 * @returns {Promise<{dir: string|null, state: "linked"|"unlinked"|"unchanged"|"own-command"|"failed"}>}
 */
async function linkClone(wiRoot) {
  const dir = workitemsGit(wiRoot);
  if (!dir) return { dir: null, state: "unchanged" };
  const { hosts } = readRemotes();
  const wanted = (await sshHosts(dir)).some((h) => usesOurConfig(hosts[h]));
  const current = (await git(dir, "config", "--local", "--get", "core.sshCommand")).stdout.trim();
  if (wanted) {
    if (current === sshCommand()) return { dir, state: "unchanged" };
    if (current && !isOurs(current)) return { dir, state: "own-command" };
    const r = await git(dir, "config", "--local", "core.sshCommand", sshCommand());
    return { dir, state: r.code === 0 ? "linked" : "failed" };
  }
  if (!current || !isOurs(current)) return { dir, state: "unchanged" };
  const r = await git(dir, "config", "--local", "--unset", "core.sshCommand");
  return { dir, state: r.code === 0 ? "unlinked" : "failed" };
}

/** linkClone for every registered project; returns only the gits where there is something to say. */
async function linkRegistered() {
  const dirs = new Set(listRegisteredProjects().map((p) => workitemsGit(p.wiRoot)).filter(Boolean));
  const out = [];
  for (const dir of dirs) {
    const r = await linkClone(dir);
    if (r.state !== "unchanged") out.push(r);
  }
  return out;
}

/** Options for `git <options> clone <address>`: Workitem's config, or nothing when the user's own access is used. */
function cloneOptions(address) {
  const a = typeof address === "string" ? parseAddress(address) : address;
  return a.protocol === "ssh" && usesOurConfig(readRemotes().hosts[a.host]) ? ["-c", `core.sshCommand=${sshCommand()}`] : [];
}

module.exports = { linkClone, linkRegistered, cloneOptions };
