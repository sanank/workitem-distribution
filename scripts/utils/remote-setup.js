/**
 * The remote setup, one step per call. The CLI (commands/remote.js) and the web
 * view use the same steps; nothing is kept in memory between them.
 *
 * createKey({ host, key, alias }) only makes a key ready: no repo address, no connection.
 *
 * setupStep({ address, key, trust, alias }) answers with a state:
 *   connected       done: { mode, links }
 *   choose-key      git has no access yet; call again with key "generate" or a path
 *   confirm-server  an unknown host: { fingerprints }; call again with `trust`
 *   add-key         the host doesn't know the key: { publicKey, addKeyUrl, addKeyWhere }
 *   failed          { reason, nextStep, detail }, and { sshAddress } when an
 *                   HTTPS address without access has an SSH form. A repo the key can't
 *                   reach has { suggest }: { type: "use", host, address } another key for
 *                   the host, { type: "alias", address } a new one for another account,
 *                   { type: "existing", host, address } the user's own access, if it works
 */

const { parseAddress, parseHost, checkAlias, withHost, hostInfo, toSshAddress } = require("./remote-hosts");
const ssh = require("./remote-ssh");
const { checkAccess, testRemote, failure } = require("./remote-test");
const { linkRegistered } = require("./remote-link");
const { currentUser } = require("./identity");

const GENERATE = "generate";
const EXISTING = "existing"; // the user's own git access, chosen on purpose

const badInput = (e) => ({ state: "failed", reason: "bad-address", nextStep: e.message, detail: "" });

/** A RemoteError as a "failed" answer; anything else is a bug and is thrown on. */
async function failedWith(e, address) {
  if (!(e instanceof ssh.RemoteError)) throw e;
  const f = await failure(e.reason, { address, detail: e.detail, keyPath: e.keyPath });
  return failed(address, { ...f, detail: [e.message, f.detail].filter(Boolean).join("\n") });
}

/** An alias stands for one host; it can't be moved to another one. */
function requireAliasFor(alias, host) {
  checkAlias(alias);
  const e = ssh.readRemotes().hosts[alias];
  if (e && e.host !== host) throw new Error(`The alias "${alias}" already stands for ${e.host || alias}. Choose another one.`);
}

/**
 * Make a key ready for a host, before any repo is involved: generate it (or take the
 * one that is there), or note the user's own key. Writes the config entry.
 * @returns {Promise<{state: "key-ready", host: string, realHost: string, created: boolean} | {state: "failed"}>}
 */
async function createKey({ host: text, key, alias = null }) {
  let host;
  try {
    host = ssh.realHost(parseHost(text));
    if (alias) requireAliasFor(alias, host);
    else if (parseHost(text) !== host) alias = parseHost(text); // the name typed is an alias
  } catch (e) {
    return badInput(e);
  }
  try {
    const name = alias || host;
    const { entry, publicKey, created } = await prepareKey(host, alias, key);
    const before = ssh.readRemotes().hosts[name];
    // the same key again: what we know about its connection still holds
    if (!before || before.keyPath !== entry.keyPath || before.mode !== entry.mode) await ssh.saveHost(name, { ...entry, pending: true, lastTest: undefined });
    return { state: "key-ready", host: name, realHost: host, created, ...keyPage(host, null, publicKey) };
  } catch (e) {
    return failedWith(e, null);
  }
}

async function prepareKey(host, alias, key) {
  const user = currentUser();
  const generated = key === GENERATE;
  const k = generated ? await ssh.generateKey(host, user && user.username, alias) : await ssh.checkOwnKey(key);
  const entry = { mode: generated ? "generated" : "own", keyPath: k.keyPath, ...(alias ? { host } : {}), ...(k.passphrase ? { passphrase: true } : {}) };
  return { entry, publicKey: k.publicKey, created: !!k.created };
}

async function setupStep({ address: text, key = null, trust = [], alias = null }) {
  let address = null;
  let host = null; // the real one; address.host may be an alias
  try {
    address = parseAddress(text);
    if (address.protocol === "https" && ((key && key !== EXISTING) || alias)) {
      const other = toSshAddress(address);
      if (!other) return failed(address, { reason: "https-key", nextStep: "A key works only with an SSH address. Copy the SSH address of the repo from the host.", detail: "" });
      address = parseAddress(other);
    }
    host = ssh.realHost(address.host);
    if (alias) {
      requireAliasFor(alias, host);
      address = withHost(address, alias);
    }
  } catch (e) {
    return badInput(e);
  }
  try {
    if (key === EXISTING) return await withOwnAccess(address, host);
    return key ? await withKey(address, host, key, trust) : await withoutKey(address, host, trust);
  } catch (e) {
    return failedWith(e, address);
  }
}

const failed = (address, f) => ({ state: "failed", host: address && address.host, address: address && address.address, reason: f.reason, nextStep: f.nextStep, detail: f.detail, ...(f.suggest ? { suggest: f.suggest } : {}) });

/** `--existing`: leave the key for this host. Changes nothing when the user's own access doesn't work. */
async function withOwnAccess(address, host) {
  if (address.host !== host) {
    return failed(address, { reason: "bad-address", nextStep: `"${address.host}" is an alias, which always uses its own key. Use the address with ${host}.`, detail: "" });
  }
  const own = await checkAccess(address);
  return own.ok ? connected(address, { mode: "existing" }) : failed(address, own);
}

/**
 * No key was named: go on with the one set up for this host, or see if the user's own
 * access works. A key once set up stays: other repos on the host rely on it.
 */
async function withoutKey(address, host, trust) {
  const stored = ssh.readRemotes().hosts[address.host];
  const entry = address.protocol === "ssh" && ssh.usesOurConfig(stored) ? stored : null;
  const alias = address.host !== host;
  if (entry) {
    const r = await withKey(address, host, entry.mode === "generated" ? GENERATE : entry.keyPath, trust);
    if (r.reason === "repo-not-found" && !alias && (await checkAccess(address)).ok) {
      r.suggest.push({ type: "existing", host, address: address.address });
    }
    return r;
  }
  const chooseKey = { state: "choose-key", host: address.host, address: address.address, name: hostInfo(host).name };
  if (alias) return chooseKey;
  const own = await checkAccess(address);
  if (own.ok) return connected(address, { mode: "existing" });
  if (["no-git", "unreachable", "repo-not-found"].includes(own.reason)) return failed(address, own);
  if (address.protocol === "https") return { ...failed(address, own), sshAddress: toSshAddress(address) };
  return chooseKey;
}

async function withKey(address, host, key, trust) {
  const server = await ssh.trustServer(withHost(address, host), trust);
  if (!server.ok) return { state: "confirm-server", host, address: address.address, fingerprints: server.confirm };

  const { entry, publicKey } = await prepareKey(host, address.host === host ? null : address.host, key);
  const before = ssh.readRemotes().hosts[address.host];
  // this key already works for another repo: a repo it can't reach changes nothing about that
  const inUse = !!before && before.keyPath === entry.keyPath && !!before.address && !before.pending;
  if (!inUse) await ssh.saveHost(address.host, { ...entry, address: address.address, pending: true });

  const test = await testRemote(address);
  if (test.ok) return connected(address, entry);
  if (!inUse || before.address === address.address) await ssh.saveHost(address.host, { lastTest: lastTest(test) });
  if (test.reason === "repo-not-found") {
    test.suggest = otherAccounts(address, host);
  }
  if (test.reason !== "key-unknown" || !publicKey) return failed(address, test);
  return { state: "add-key", host: address.host, address: address.address, ...keyPage(host, address, publicKey) };
}

/** The repo may belong to another account: the other keys for this host, and an alias for a new one. */
function otherAccounts(address, host) {
  const others = Object.entries(ssh.readRemotes().hosts)
    .filter(([name, e]) => name !== address.host && (name === host || e.host === host) && ssh.usesOurConfig(e))
    .map(([name]) => ({ type: "use", host: name, address: withHost(address, name).address }));
  return [...others, { type: "alias", address: withHost(address, host).address }];
}

function keyPage(host, address, publicKey) {
  const info = hostInfo(host);
  return { name: info.name, publicKey, addKeyUrl: info.addKeyUrl(address), addKeyWhere: info.addKeyWhere };
}

const lastTest = (r) => ({ ok: r.ok, ...(r.ok ? {} : { reason: r.reason }), at: new Date().toISOString() });

async function connected(address, entry) {
  // HTTPS works next to an SSH key on the same host: that key stays set up
  const keep = address.protocol === "https" && ssh.usesOurConfig(ssh.readRemotes().hosts[address.host]);
  if (!keep) await ssh.saveHost(address.host, { ...entry, address: address.address, pending: undefined, lastTest: lastTest({ ok: true }) });
  const realHost = ssh.realHost(address.host);
  return { state: "connected", host: address.host, realHost, address: address.address, name: hostInfo(realHost).name, mode: entry.mode, links: await linkRegistered() };
}

/** Test a host that was set up before. Throws when it wasn't. */
async function testHost(host) {
  const entry = ssh.readRemotes().hosts[host];
  if (!entry) throw new Error(`${host} is not set up. Run: workitem --remote setup <address>`);
  if (!entry.address) {
    return { host, ok: false, reason: "no-address", nextStep: `There is a key, but no repo to test it with. Run: workitem --remote setup <address of a repo${entry.host ? `, with ${host} as its host` : ""}>`, detail: "", links: [] };
  }
  const address = parseAddress(entry.address);
  const r = ssh.usesOurConfig(entry) ? await testRemote(address) : await checkAccess(address);
  await ssh.saveHost(host, { lastTest: lastTest(r), ...(r.ok ? { pending: undefined } : {}) });
  return { host, ...r, links: r.ok ? await linkRegistered() : [] };
}

/** All hosts, for a list: nothing is tested, and only public keys are included. */
function listHosts() {
  return Object.entries(ssh.readRemotes().hosts).map(([host, e]) => {
    const page = keyPage(e.host || host, e.address ? parseAddress(e.address) : null, e.keyPath ? ssh.readPublicKey(e.keyPath) : null);
    return { host, aliasFor: e.host || null, mode: e.mode, address: e.address || null, keyPath: e.keyPath || null, lastTest: e.lastTest || null, ...page };
  });
}

module.exports = { createKey, setupStep, connected, EXISTING, testHost, listHosts, GENERATE };
