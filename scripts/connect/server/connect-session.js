/**
 * connect — persisted connect session: <workitem home>/connect-session.json
 *
 *   { token, port, createdAt }
 *
 * Kept across restarts (and `--connect --stop`) so a tab opened before a restart
 * reaches the server at the same URL with a token that still works — no reload,
 * nothing typed is lost. `--connect --reset-token` rotates the token.
 * Written with user-only permissions (same trust level as projects.json).
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { home, ensureHome } = require("../../utils/registry");

const TOKEN_RE = /^[0-9a-f]{32,128}$/;

function sessionFile() {
  return path.join(home(), "connect-session.json");
}

function newToken() {
  return crypto.randomBytes(24).toString("hex");
}

function read() {
  try {
    const s = JSON.parse(fs.readFileSync(sessionFile(), "utf-8"));
    return s && typeof s === "object" ? s : null;
  } catch {
    return null;
  }
}

function write(session) {
  ensureHome();
  const file = sessionFile();
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(session, null, 2) + "\n", { mode: 0o600 });
  fs.renameSync(tmp, file);
  try {
    fs.chmodSync(file, 0o600); // no-op on Windows, where the home folder is already per-user
  } catch {}
  return session;
}

/** The persisted session, created (new token) when missing or broken. */
function load() {
  const s = read();
  if (s && TOKEN_RE.test(String(s.token || ""))) {
    return { token: s.token, port: Number.isInteger(s.port) ? s.port : null, createdAt: s.createdAt || null };
  }
  return write({ token: newToken(), port: s && Number.isInteger(s.port) ? s.port : null, createdAt: new Date().toISOString() });
}

/** Remember the port the server ended up on. */
function savePort(port) {
  const s = load();
  if (s.port === port) return s;
  return write({ ...s, port });
}

/** A new token; the port is kept. Returns the session. */
function resetToken() {
  const s = read() || {};
  return write({ token: newToken(), port: Number.isInteger(s.port) ? s.port : null, createdAt: new Date().toISOString() });
}

module.exports = { sessionFile, load, savePort, resetToken };
