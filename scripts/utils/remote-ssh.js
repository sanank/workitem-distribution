/**
 * Workitem's own SSH setup, apart from the user's ~/.ssh:
 *
 *   ~/.workitem/                (WORKITEM_HOME moves it)
 *   ├── remotes.json            { hosts: { "<name>": { mode, address, keyPath, host?, pending?, passphrase?, updatedAt, lastTest } } }
 *   └── .ssh/
 *       ├── config              written from remotes.json, never edited by hand
 *       ├── known_hosts
 *       └── github, github.pub  one generated pair per host, and one per alias (github-work)
 *
 * <name> is the host, or an alias the user chose; then `host` is the real one.
 * An alias is for a second account on a host: git@work:me/repo.git.
 *
 * mode: "existing" (the user's own access works; nothing of ours is used),
 * "generated" or "own" (the user's key, referenced by its path, never copied).
 * pending: the key was set up but has not connected yet.
 * No function here returns, prints or copies a private key.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { home, ensureHome } = require("./registry");
const { hostInfo } = require("./remote-hosts");
const { run, findSshTool, gitOwnTool, system32 } = require("./remote-run");

const sshDir = () => path.join(home(), ".ssh");
const configPath = () => path.join(sshDir(), "config");
const knownHostsPath = () => path.join(sshDir(), "known_hosts");
const remotesPath = () => path.join(home(), "remotes.json");
const slashes = (p) => path.resolve(p).replace(/\\/g, "/");

/** An error with a reason code; remote-test.js has the next step for each. */
class RemoteError extends Error {
  constructor(reason, message, extra = {}) {
    super(message);
    this.reason = reason;
    Object.assign(this, extra);
  }
}

function writeAtomic(file, text, mode) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text, mode ? { mode } : {});
  fs.renameSync(tmp, file);
}

// --- Permissions ---

/** Only this user may read the file or folder. Throws when that can't be set or doesn't hold. */
async function restrict(target) {
  const isDir = fs.statSync(target).isDirectory();
  const fail = (detail) => {
    throw new RemoteError("key-permissions", `Could not restrict ${target} to your user account.`, { detail, keyPath: target });
  };
  if (process.platform !== "win32") {
    const mode = isDir ? 0o700 : 0o600;
    fs.chmodSync(target, mode);
    if ((fs.statSync(target).mode & 0o777) !== mode) fail("The file system does not keep file permissions.");
    return;
  }
  const who = await run(system32("whoami.exe"), ["/user", "/fo", "csv", "/nh"]);
  const sid = (who.stdout.match(/S-1-[\d-]+/) || [])[0];
  if (!sid) fail(who.stderr);
  const icacls = system32("icacls.exe");
  const reset = await run(icacls, [target, "/reset", "/q"]);
  const grant = await run(icacls, [target, "/inheritance:r", "/grant:r", `*${sid}:${isDir ? "(OI)(CI)F" : "F"}`, "/q"]);
  if (reset.code !== 0 || grant.code !== 0) fail(grant.stderr || grant.stdout || reset.stderr);
  const users = await allowedUsers(target);
  // SDDL writes the built-in administrator account as LA
  if (!users.length || users.some((u) => u !== sid && !(u === "LA" && sid.endsWith("-500")))) fail(`Still allowed: ${users.join(", ") || "unknown"}`);
}

/** Windows: who has an "allow" entry on the file (SIDs or SDDL short names). */
async function allowedUsers(target) {
  const tmp = path.join(os.tmpdir(), `wi-acl-${crypto.randomBytes(6).toString("hex")}`);
  try {
    const r = await run(system32("icacls.exe"), [target, "/save", tmp, "/q"]);
    if (r.code !== 0) return [];
    return [...fs.readFileSync(tmp, "utf16le").matchAll(/\(A;[^;)]*;[^;)]*;[^;)]*;[^;)]*;([^;)]+)/g)].map((m) => m[1]);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

async function ensureSshDir() {
  ensureHome();
  if (!fs.existsSync(sshDir())) {
    fs.mkdirSync(sshDir(), { mode: 0o700 });
    await restrict(sshDir());
  }
  return sshDir();
}

// --- Keys ---

async function keygen(args) {
  const tool = await findSshTool("ssh-keygen");
  if (!tool) throw new RemoteError("no-ssh", "ssh-keygen was not found.");
  return run(tool, args);
}

/** The public key of a private key file, or null with the reason ssh-keygen gives. */
async function derivePublicKey(keyPath) {
  const r = await keygen(["-y", "-P", "", "-f", keyPath]);
  return { publicKey: r.code === 0 ? r.stdout.trim() : null, error: r.stderr };
}

/**
 * The generated key for a host, or for an alias of it: an existing pair is reused and never overwritten.
 * No passphrase, so a sync in the background never has to ask.
 * @returns {Promise<{keyPath: string, publicKey: string, created: boolean}>}
 */
async function generateKey(host, username, alias = null) {
  const info = hostInfo(host);
  await ensureSshDir();
  const keyPath = path.join(sshDir(), alias ? `${info.id}-${alias}` : info.id);
  const pub = keyPath + ".pub";
  if (fs.existsSync(keyPath)) {
    await restrict(keyPath);
    if (!fs.existsSync(pub)) {
      const { publicKey, error } = await derivePublicKey(keyPath);
      if (!publicKey) throw new RemoteError("key-invalid", `${keyPath} can't be read as a private key.`, { detail: error, keyPath });
      fs.writeFileSync(pub, publicKey + "\n");
    }
    return { keyPath, publicKey: fs.readFileSync(pub, "utf-8").trim(), created: false };
  }
  // who and which machine: this is how the key is recognised on the host when a laptop is lost
  const comment = `workitem ${username || "user"}@${os.hostname().replace(/[^A-Za-z0-9._-]+/g, "-")}`;
  const r = await keygen(["-q", "-t", info.keyType, "-b", String(info.keyBits), "-C", comment, "-N", "", "-f", keyPath]);
  try {
    if (r.code !== 0) throw new RemoteError("key-invalid", "ssh-keygen could not create the key.", { detail: r.stderr || r.stdout });
    await restrict(keyPath);
  } catch (e) {
    for (const f of [keyPath, pub]) fs.rmSync(f, { force: true });
    throw e;
  }
  return { keyPath, publicKey: fs.readFileSync(pub, "utf-8").trim(), created: true };
}

/**
 * Check the user's own key. The file stays where it is.
 * @returns {Promise<{keyPath: string, publicKey: string|null, passphrase: boolean}>}
 */
async function checkOwnKey(input) {
  let p = String(input || "").trim();
  if (!p) throw new RemoteError("key-missing", "No key path given.");
  if (/["\x00-\x1f]/.test(p)) throw new RemoteError("key-invalid", "The key's path can't contain quotes or control characters.");
  if (/^~(?=$|[\\/])/.test(p)) p = path.join(os.homedir(), p.slice(1));
  p = path.resolve(p);
  if (p.endsWith(".pub")) p = p.slice(0, -4);
  if (!fs.existsSync(p) || !fs.statSync(p).isFile()) throw new RemoteError("key-missing", `There is no private key at ${p}.`, { keyPath: p });

  let head;
  try {
    const fd = fs.openSync(p, "r");
    const buf = Buffer.alloc(64);
    fs.readSync(fd, buf, 0, 64, 0);
    fs.closeSync(fd);
    head = buf.toString("latin1");
  } catch (e) {
    throw new RemoteError("key-permissions", `${p} can't be read.`, { detail: e.message, keyPath: p });
  }
  if (head.startsWith("PuTTY-User-Key-File")) {
    throw new RemoteError("key-invalid", `${p} is a PuTTY key. Export it in OpenSSH format with PuTTYgen first (Conversions > Export OpenSSH key).`, { keyPath: p });
  }
  if (!/^-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/.test(head)) throw new RemoteError("key-invalid", `${p} is not an SSH private key.`, { keyPath: p });

  const { publicKey, error } = await derivePublicKey(p);
  if (/UNPROTECTED|bad permissions/i.test(error)) throw new RemoteError("key-permissions", `${p} can be read by others, so ssh refuses it.`, { detail: error, keyPath: p });
  const passphrase = !publicKey && /passphrase/i.test(error);
  if (!publicKey && !passphrase) throw new RemoteError("key-invalid", `${p} can't be read as a private key.`, { detail: error, keyPath: p });
  return { keyPath: p, publicKey: publicKey || readPublicKey(p), passphrase };
}

/** The .pub file next to a private key, or null. Only a public key is ever returned. */
function readPublicKey(keyPath) {
  try {
    const text = fs.readFileSync(keyPath + ".pub", "utf-8").trim();
    return /^(?:ssh-|ecdsa-|sk-)\S+ [A-Za-z0-9+/=]+(?: [^\r\n]*)?$/.test(text) ? text : null;
  } catch {
    return null;
  }
}

// --- remotes.json and the config ---

function readRemotes() {
  try {
    const r = JSON.parse(fs.readFileSync(remotesPath(), "utf-8"));
    return { ...r, hosts: r.hosts || {} };
  } catch {
    return { hosts: {} };
  }
}

/** The real host behind a name in an address (the name itself, unless it is one of our aliases). */
function realHost(name) {
  const e = readRemotes().hosts[name];
  return (e && e.host) || name;
}

/** A host whose connection uses a key from our config. */
const usesOurConfig = (entry) => !!entry && (entry.mode === "generated" || entry.mode === "own");

/** Store one host or alias (merged into its entry; others are untouched) and write the config again. */
async function saveHost(host, entry) {
  await ensureSshDir();
  const all = readRemotes();
  all.hosts[host] = { ...all.hosts[host], ...entry, updatedAt: new Date().toISOString() };
  if (entry.mode && !entry.passphrase) delete all.hosts[host].passphrase;
  if (entry.mode === "existing") delete all.hosts[host].keyPath;
  writeAtomic(remotesPath(), JSON.stringify(all, null, 2) + "\n");
  writeAtomic(configPath(), configText(all.hosts), 0o600);
  return all.hosts[host];
}

function configText(hosts) {
  const quote = (p) => `"${slashes(p).replace(/%/g, "%%")}"`; // ssh reads % as the start of a token
  const lines = ["# Written by workitem (--remote setup) from remotes.json. Changes here are overwritten."];
  for (const [host, e] of Object.entries(hosts)) {
    if (!usesOurConfig(e)) continue;
    lines.push(
      "",
      `Host ${host}`,
      ...(e.host ? [`  HostName ${e.host}`] : []),
      `  IdentityFile ${quote(e.keyPath)}`,
      "  IdentitiesOnly yes",
      `  UserKnownHostsFile ${quote(knownHostsPath())}`,
      "  StrictHostKeyChecking yes",
      "  BatchMode yes"
    );
  }
  return lines.join("\n") + "\n";
}

/** The value for core.sshCommand. git runs it through a shell, so the path is quoted for one. */
function sshCommand() {
  const quote = (p) => `"${p.replace(/([\\$`"])/g, "\\$1")}"`;
  const program = process.env.WORKITEM_SSH ? quote(slashes(process.env.WORKITEM_SSH)) : "ssh"; // WORKITEM_SSH: tests only
  return `${program} -F ${quote(slashes(configPath()))}`;
}

// --- The server's own key ---

function fingerprintOf(blob) {
  return "SHA256:" + crypto.createHash("sha256").update(Buffer.from(blob, "base64")).digest("base64").replace(/=+$/, "");
}

function parseKnownHosts(text) {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim().match(/^([^#\s]\S*) (\S+) ([A-Za-z0-9+/=]+)/))
    .filter(Boolean)
    .map((m) => ({ name: m[1], type: m[2], fingerprint: fingerprintOf(m[3]), line: m[0] }));
}

/** The name ssh looks up in known_hosts. */
const knownHostsName = (a) => (a.port && a.port !== 22 ? `[${a.host}]:${a.port}` : a.host);

const storedServerKeys = (address) => {
  const text = fs.existsSync(knownHostsPath()) ? fs.readFileSync(knownHostsPath(), "utf-8") : "";
  return parseKnownHosts(text).filter((k) => k.name === knownHostsName(address));
};

/**
 * The ssh-keyscan programs to try. Git's own comes first: it matches the ssh that git
 * uses, and the one in Windows (OpenSSH 9.5) can't finish a handshake with GitHub.
 */
async function keyscanTools() {
  if (process.env.WORKITEM_SSH_KEYSCAN) return process.env.WORKITEM_SSH_KEYSCAN.split(path.delimiter); // tests only
  return [...new Set([await gitOwnTool("ssh-keyscan"), await findSshTool("ssh-keyscan")].filter(Boolean))];
}

/** Ask the server for its keys. */
async function scanServer(address) {
  const tools = await keyscanTools();
  if (!tools.length) throw new RemoteError("no-ssh", "ssh-keyscan was not found.");
  let errors = "";
  for (const tool of tools) {
    const r = await run(tool, ["-T", "10", "-p", String(address.port || 22), address.host]);
    const keys = parseKnownHosts(r.stdout).map((k) => ({ ...k, name: knownHostsName(address), line: k.line.replace(/^\S+/, knownHostsName(address)) }));
    if (keys.length) return keys;
    errors += r.stderr + "\n";
  }
  const detail = [...new Set(errors.split(/\r?\n/).filter((l) => l.trim()))].join("\n"); // it repeats itself for every key type
  // a banner or a failed negotiation: the server is there
  if (/SSH-2\.0|choose_kex|no matching/i.test(errors)) throw new RemoteError("ssh-too-old", `${address.host} answered, but the SSH programs here can't agree with it on a connection.`, { detail });
  throw new RemoteError("unreachable", `${address.host} did not answer over SSH.`, { detail });
}

/**
 * Decide whether the server is the one it claims to be, and store its key.
 *   GitHub, Azure DevOps: only a key with a published fingerprint is accepted.
 *   Other hosts: a key stored earlier, or one whose fingerprint is in `trust`.
 * @param {string|string[]} [trust]  fingerprints the user confirmed
 * @returns {Promise<{ok: true} | {ok: false, confirm: Array<{type: string, fingerprint: string}>}>}
 */
async function trustServer(address, trust = []) {
  const info = hostInfo(address.host);
  const offered = await scanServer(address);
  const accept = (fingerprints) => offered.filter((k) => fingerprints.includes(k.fingerprint));
  if (info.fingerprints.length) {
    const good = accept(info.fingerprints);
    if (!good.length) {
      throw new RemoteError("server-key-changed", `${address.host} presented a key that ${info.name} has not published.`, { detail: offered.map((k) => `${k.type} ${k.fingerprint}`).join("\n") });
    }
    await storeServerKeys(address, good);
    return { ok: true };
  }
  const confirmed = accept([].concat(trust));
  if (confirmed.length) {
    await storeServerKeys(address, confirmed);
    return { ok: true };
  }
  const stored = storedServerKeys(address).map((k) => k.fingerprint);
  if (stored.length && accept(stored).length) return { ok: true };
  if (stored.length) {
    throw new RemoteError("server-key-changed", `${address.host} presented a different key than before.`, { detail: offered.map((k) => `${k.type} ${k.fingerprint}`).join("\n") });
  }
  return { ok: false, confirm: offered.map(({ type, fingerprint }) => ({ type, fingerprint })) };
}

async function storeServerKeys(address, keys) {
  await ensureSshDir();
  const text = fs.existsSync(knownHostsPath()) ? fs.readFileSync(knownHostsPath(), "utf-8") : "";
  const name = knownHostsName(address);
  const others = text.split(/\r?\n/).filter((l) => l.trim() && l.trim().split(/\s+/)[0] !== name);
  writeAtomic(knownHostsPath(), [...others, ...keys.map((k) => k.line)].join("\n") + "\n", 0o600);
}

module.exports = {
  RemoteError,
  sshDir,
  configPath,
  knownHostsPath,
  remotesPath,
  restrict,
  allowedUsers,
  generateKey,
  checkOwnKey,
  readPublicKey,
  readRemotes,
  saveHost,
  usesOurConfig,
  realHost,
  configText,
  sshCommand,
  fingerprintOf,
  scanServer,
  trustServer,
};
