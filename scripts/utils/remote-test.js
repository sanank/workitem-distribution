/**
 * Does git reach a remote? Both checks run `git ls-remote` with a time limit
 * and without questions, and turn a failure into a reason code and a next step.
 *
 *   checkAccess  with the user's own git and SSH setup, unchanged
 *   testRemote   with Workitem's SSH config (remote-ssh.js)
 *
 * Both return { ok: true } or { ok: false, reason, nextStep, detail }.
 */

const fs = require("fs");
const { hostInfo } = require("./remote-hosts");
const { readRemotes, realHost, sshCommand } = require("./remote-ssh");
const { run, gitEnv, gitOwnTool, TIMEOUT } = require("./remote-run");

/** With the user's own setup. ssh is only told not to ask questions. */
async function checkAccess(address, { timeout = TIMEOUT } = {}) {
  const env = gitEnv();
  if (address.protocol === "ssh") {
    const command = env.GIT_SSH_COMMAND || (await run("git", ["config", "--get", "core.sshCommand"], { env })).stdout.trim() || (env.GIT_SSH ? "" : "ssh");
    // PuTTY's tools have other options, so they are left alone
    if (command && !/plink|putty/i.test(command)) env.GIT_SSH_COMMAND = `${command} -o BatchMode=yes`;
  }
  return result(await run("git", ["ls-remote", "--", address.address], { env, timeout }), address, null);
}

/** With Workitem's config. An empty repo answers without branches and counts as connected. */
async function testRemote(address, { timeout = TIMEOUT } = {}) {
  const entry = readRemotes().hosts[address.host] || null;
  if (entry && entry.keyPath && !fs.existsSync(entry.keyPath)) return failure("key-missing", { address, entry, detail: `${entry.keyPath} does not exist.` });
  const env = gitEnv();
  delete env.GIT_SSH_COMMAND; // it would win over core.sshCommand
  return result(await run("git", ["-c", `core.sshCommand=${sshCommand()}`, "ls-remote", "--", address.address], { env, timeout }), address, entry);
}

async function result(r, address, entry) {
  if (r.code === 0) return { ok: true };
  const reason = r.missing ? "no-git" : r.timedOut ? "unreachable" : reasonFor(r.stderr, address, entry);
  return failure(reason, { address, entry, detail: r.timedOut ? "No answer in time." : r.stderr });
}

/** git's and ssh's messages → a reason code. "Could not read from remote repository" ends almost all of them, so it is no clue. */
function reasonFor(stderr, address, entry) {
  const has = (re) => re.test(stderr);
  if (has(/cannot run ssh|ssh: (?:command )?not found|ssh: No such file/i)) return "no-ssh";
  if (has(/REMOTE HOST IDENTIFICATION HAS CHANGED/)) return "server-key-changed";
  if (has(/Host key verification failed|host key is known for/i)) return "server-key-unknown";
  if (has(/UNPROTECTED PRIVATE KEY|bad permissions/i)) return "key-permissions";
  if (has(/Identity file .* not accessible/i)) return "key-missing";
  if (has(/key has expired/i)) return "key-expired";
  if (has(/Could not resolve host|Connection (?:timed out|refused|reset|closed)|timed out|unreachable|No route to host|connect to host|Failed to connect/i)) return "unreachable";
  if (has(/Repository not found|TF40\d+|does not appear to be a git repository|repository .* (?:not found|does not exist)|project you were looking for/i)) return "repo-not-found";
  if (address.protocol === "https") return has(/Authentication failed|could not read (?:Username|Password)|prompts disabled|\b40[13]\b/i) ? "https-no-access" : "unknown";
  if (has(/Permission denied|publickey|public key authentication failed/i)) return entry && entry.passphrase ? "key-passphrase" : "key-unknown";
  return "unknown";
}

async function failure(reason, { address = null, entry = null, detail = "", keyPath = null } = {}) {
  return { ok: false, reason, nextStep: await nextStep(reason, { address, entry, keyPath }), detail: redact(detail) };
}

/** What the user can do about it. */
async function nextStep(reason, { address, entry, keyPath }) {
  const host = address ? address.host : "the host"; // as in the address: maybe an alias
  const real = address ? realHost(address.host) : host;
  const info = address ? hostInfo(real) : null;
  const key = keyPath || (entry && entry.keyPath) || "<key>";
  const again = `workitem --remote setup ${address ? address.address : "<address>"}`;
  switch (reason) {
    case "key-unknown":
      return `${info.name} doesn't know this key. Add the public key (workitem --remote key ${host}) at ${addKeyPlace(address)}, then run: workitem --remote test ${host}`;
    case "key-expired":
      return `The key has expired on ${info.name}. Add it again, or extend it, at ${addKeyPlace(address)}, then run: workitem --remote test ${host}`;
    case "ssh-too-old":
      return "The network is fine. Install the latest Git (it brings its own SSH programs), then try again.";
    case "repo-not-found":
      return "The key may be fine. Check the address, and ask the repo's owner for access.";
    case "key-passphrase": {
      const own = await gitOwnTool("ssh");
      const agent = own ? `git uses its own ssh (${own}), which can't see the agent service of Windows: start ssh-agent in Git Bash and run ssh-add there.` : `Add it with: ssh-add "${key}"`;
      return `The key has a passphrase, so it has to be in ssh-agent. ${agent} Or let Workitem generate a key: ${again} --generate`;
    }
    case "server-key-unknown":
      return `The server's key isn't stored yet. Run: ${again}`;
    case "server-key-changed":
      return `Stop here: ${real} may have changed its key, or something is answering in its place. Compare the fingerprint below with ${info && info.fingerprintsUrl ? info.fingerprintsUrl : "the one the host's administrator gives you"} before going on.${info && !info.known ? ` If it is right, run: ${again} --trust <fingerprint>` : ""}`;
    case "key-missing":
      return `Give the path of your key again (${again} --key <path>), or use --generate.`;
    case "key-permissions":
      return `Only you may be able to read the key. Fix it with: ${process.platform === "win32" ? `icacls "${key}" /inheritance:r /grant:r "%USERNAME%:F"` : `chmod 600 "${key}"`}`;
    case "key-invalid":
      return "Use the path of an SSH private key in OpenSSH format, or --generate.";
    case "unreachable":
      if (address && !real.includes(".")) return `"${real}" is not a host that can be found. If it is meant as an alias, create it: workitem --remote key <host> --generate --alias ${real}`;
      return `Check the network, VPN or firewall: ${real} must be reachable on ${address && address.protocol === "https" ? `port ${address.port || 443}` : `the SSH port (${(address && address.port) || 22})`}.`;
    case "https-no-access":
      return "Sign in to the host with git first, or use the SSH address of the repo.";
    case "no-git":
      return "Install Git (https://git-scm.com), then run this again.";
    case "no-ssh":
      return "Install OpenSSH (it comes with Git), then run this again.";
    default:
      return "See git's message below.";
  }
}

/** Where a public key is added: the page if we know it, and the way to it. */
function addKeyPlace(address) {
  const info = hostInfo(realHost(address.host));
  const url = info.addKeyUrl(address);
  return url ? `${url} (${info.addKeyWhere})` : info.addKeyWhere;
}

/** No user name, password or token of an address in a message. */
function redact(text) {
  return String(text || "").replace(/(https?:\/\/)[^/@\s]+@/gi, "$1").trim();
}

module.exports = { checkAccess, testRemote, failure, reasonFor, addKeyPlace, redact };
