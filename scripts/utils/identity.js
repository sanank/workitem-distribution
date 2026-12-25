/**
 * Who am I — the user's portal username, stored once per machine.
 *
 *   ~/.workitem/identity.json   { username, userId?, setAt }   (WORKITEM_HOME moves it, like --update)
 *
 * Never taken from git `user.name`: that is a display name, often with spaces,
 * and differs between machines. Until the portal exists (Chapter 5) the user
 * sets it with `workitem --whoami --set <name>`.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

// Same pattern the linter checks person lines with (lint/v1.0.0/linter.js)
const USERNAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const MAX_USERNAME = 64;

const homeDir = () => process.env.WORKITEM_HOME || path.join(os.homedir(), ".workitem");
const identityPath = () => path.join(homeDir(), "identity.json");

/** Returns { username, userId?, setAt } or null when none is stored (or the file is unreadable). */
function readIdentity() {
  try {
    const data = JSON.parse(fs.readFileSync(identityPath(), "utf-8"));
    return data && typeof data.username === "string" && validUsername(data.username) ? data : null;
  } catch {
    return null;
  }
}

/**
 * Who is using the tool: the one question every command and page asks. Answered
 * by the stored username for now; with the cloud service it will come from the
 * verified token, and only this function changes.
 * @returns {{username: string, userId: string|null, source: "whoami"}|null}
 */
function currentUser() {
  const d = readIdentity();
  return d ? { username: d.username, userId: d.userId || null, source: "whoami" } : null;
}

function validUsername(name) {
  return typeof name === "string" && name.length <= MAX_USERNAME && USERNAME_RE.test(name);
}

/**
 * A name for someone new must be lowercase: it becomes a folder and a branch, and
 * some systems don't tell "Ana" from "ana". Older names with capitals stay valid.
 */
function requireNewUsername(name) {
  if (name !== name.toLowerCase()) throw new Error(`New usernames are lowercase: use "${name.toLowerCase()}" instead of "${name}".`);
}

/**
 * Store the username. Throws on an invalid name. Keeps a stored userId.
 * @param {{known?: boolean}} [opts]  known: the name is already used in a project
 */
function setIdentity(username, { known = false } = {}) {
  const name = String(username || "").trim();
  if (!validUsername(name)) {
    throw new Error(`"${name}" is not a valid username: use letters, digits, '.', '_' or '-', starting with a letter or digit (max ${MAX_USERNAME}).`);
  }
  const prev = readIdentity() || {};
  if (!known && name !== prev.username) requireNewUsername(name);
  const data = { username: name, ...(prev.userId ? { userId: prev.userId } : {}), setAt: new Date().toISOString() };
  fs.mkdirSync(homeDir(), { recursive: true });
  fs.writeFileSync(identityPath(), JSON.stringify(data, null, 2) + "\n");
  return data;
}

const SET_HINT = "Set it with: workitem --whoami --set <username>  (your portal username; not your git name)";

module.exports = { currentUser, requireNewUsername, readIdentity, setIdentity, validUsername, identityPath, USERNAME_RE, SET_HINT };
