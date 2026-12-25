/**
 * connect — git hosts of this machine (the Remotes page, WI#040).
 *
 * The same steps as `workitem --remote` (utils/remote-setup.js): one step per request,
 * nothing kept in memory between them. The routes belong to the machine, not to a project.
 * An answer never holds anything of a private key, only its path and the public key.
 */

const { createKey, setupStep, testHost, listHosts } = require("../../utils/remote-setup");

const bad = (message, status = 400) => Object.assign(new Error(message), { status });

/** A text field of a request: trimmed, one line, or undefined when it is empty and may be. */
function field(body, name, { required = false, max = 1000 } = {}) {
  const v = body && body[name];
  if (v === undefined || v === null || v === "") {
    if (required) throw bad(`"${name}" is missing.`);
    return undefined;
  }
  if (typeof v !== "string" || v.length > max || /[\r\n\0]/.test(v)) throw bad(`"${name}" is not valid.`);
  const text = v.trim();
  if (!text && required) throw bad(`"${name}" is missing.`);
  return text || undefined;
}

let running = false;

/** One setup at a time: two would write the same key files and config. */
async function alone(work) {
  if (running) throw bad("Another setup is running. Wait until it is done, then try again.", 409);
  running = true;
  try {
    return await work();
  } finally {
    running = false;
  }
}

const list = () => ({ hosts: listHosts() });

async function key(body) {
  const opts = { host: field(body, "host", { required: true }), key: field(body, "key", { required: true }), alias: field(body, "alias") };
  return alone(() => createKey(opts));
}

async function setup(body) {
  const trust = (body && body.trust) || [];
  if (!Array.isArray(trust) || trust.length > 20 || trust.some((t) => typeof t !== "string")) throw bad('"trust" must be a list of fingerprints.');
  const opts = { address: field(body, "address", { required: true }), key: field(body, "key"), alias: field(body, "alias"), trust };
  return alone(() => setupStep(opts));
}

async function test(body) {
  const host = field(body, "host", { required: true });
  if (!listHosts().some((h) => h.host === host)) throw bad(`${host} is not set up.`, 404);
  return testHost(host);
}

module.exports = { list, key, setup, test };
