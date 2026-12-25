// Words for the Remotes page (views/remotes.js). No imports and no DOM, so tests can load it on its own.

export const ACCESS = { existing: "Your own git access", generated: "Key made by Workitem", own: "Your own key" };

/** The hosts offered by name; anything else is typed. */
export const KNOWN_HOSTS = [
  ["github.com", "GitHub"],
  ["ssh.dev.azure.com", "Azure DevOps"],
];

/** The server's next steps name terminal commands; these say the same for the page. */
const ON_PAGE = {
  "key-unknown": "The host doesn't know this key. Add the public key to your account there, then test again.",
  "key-expired": "The key has expired on the host. Add it again or extend it there, then test again.",
  "key-missing": "There is no key file at this path. Check the path, or let Workitem generate a key.",
  "key-invalid": "This file is not a private key in OpenSSH format. Choose another one, or let Workitem generate a key.",
  "server-key-unknown": "The server's key isn't stored yet. Connect a repo on this host again.",
  "no-address": "There is a key, but no repo to test it with yet. Connect a repo first.",
};

/** @param {{reason?: string, nextStep?: string}} r  a failed answer */
export function nextStepText(r) {
  return ON_PAGE[r.reason] || r.nextStep || "Something went wrong.";
}

/** The address to start from when a repo is connected with this host's (or alias's) key. */
export function addressStart(host, realHost = host) {
  return realHost === "ssh.dev.azure.com" ? `git@${host}:v3/` : `git@${host}:`;
}

/** @returns {{cls: string, text: string}}  cls: complete | failed | ready (the dot's colour) */
export function testState(h) {
  if (!h.lastTest) return { cls: "ready", text: h.address ? "Not tested yet" : "Not connected to a repo yet" };
  return h.lastTest.ok ? { cls: "complete", text: "Connected" } : { cls: "failed", text: "Not connected" };
}

const LINKS = {
  linked: "uses this key now",
  unlinked: "uses your own access again",
  "own-command": "left alone, it has its own core.sshCommand",
  failed: "could not be changed",
};
export const linkText = (l) => `${l.dir}: ${LINKS[l.state] || l.state}`;
