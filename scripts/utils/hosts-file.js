/**
 * Optional system hosts file entry for the connect portal's name — only for browsers
 * that do not resolve *.localhost themselves (`workitem --connect --hosts add`).
 *
 * Owns one marked block and leaves every other byte alone:
 *
 *   # >>> workitem connect >>>
 *   127.0.0.1 workitem.localhost
 *   # <<< workitem connect <<<
 *
 * The file is written in place (not by rename), so it keeps its permissions, after a
 * copy is saved beside it. Never elevates: a permission error is the caller's to report.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");
const { NAMED_HOST } = require("./connect-url");

const BEGIN = "# >>> workitem connect >>>";
const END = "# <<< workitem connect <<<";
const BLOCK_RE = new RegExp(`^${BEGIN}\\r?\\n[\\s\\S]*?^${END}[^\\S\\r\\n]*(?:\\r?\\n|$)`, "m");
// Bytes ↔ characters one to one, so text in any single-byte encoding or UTF-8 survives a rewrite
const ENCODING = "latin1";

function hostsPath(env = process.env, platform = process.platform) {
  if (env.WORKITEM_HOSTS_FILE) return env.WORKITEM_HOSTS_FILE;
  if (platform === "win32") return path.win32.join(env.SystemRoot || "C:\\Windows", "System32", "drivers", "etc", "hosts");
  return "/etc/hosts";
}

const backupPath = (file) => `${file}.workitem-backup`;

function read(file) {
  let text;
  try {
    text = fs.readFileSync(file, ENCODING);
  } catch (e) {
    if (e.code === "ENOENT") return "";
    throw e;
  }
  if (text.includes("\0")) throw new Error(`${file} is not a plain text file (UTF-16?) — left unchanged`);
  const rest = text.replace(BLOCK_RE, "");
  if (rest.includes(BEGIN) || rest.includes(END)) throw new Error(`${file} has a damaged or repeated workitem block — fix it by hand; left unchanged`);
  return text;
}

/** The first line outside our block that maps the name, or null. */
function conflictIn(text) {
  for (const line of text.replace(BLOCK_RE, "").split(/\r?\n/)) {
    const names = line.replace(/#.*/, "").trim().split(/\s+/).slice(1);
    if (names.some((n) => n.toLowerCase() === NAMED_HOST)) return line.trim();
  }
  return null;
}

/** { file, present, conflict } — reads only. */
function status(file = hostsPath()) {
  const text = read(file);
  return { file, present: BLOCK_RE.test(text), conflict: conflictIn(text) };
}

/** Save a copy, then replace the content in place. Opening first means no access = nothing written. */
function write(file, text) {
  let fd;
  let exists = true;
  try {
    fd = fs.openSync(file, "r+");
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
    exists = false;
    fd = fs.openSync(file, "wx");
  }
  try {
    if (exists) fs.copyFileSync(file, backupPath(file));
    const data = Buffer.from(text, ENCODING);
    let done = 0;
    while (done < data.length) done += fs.writeSync(fd, data, done, data.length - done, done);
    fs.ftruncateSync(fd, data.length);
  } finally {
    fs.closeSync(fd);
  }
}

/** Add (or repair) our block. { file, changed, conflict } — a conflict means nothing was written. */
function add(file = hostsPath()) {
  const text = read(file);
  const conflict = conflictIn(text);
  if (conflict) return { file, changed: false, conflict };
  const eol = text.includes("\r\n") ? "\r\n" : text.includes("\n") ? "\n" : os.EOL;
  const block = [BEGIN, `127.0.0.1 ${NAMED_HOST}`, END, ""].join(eol);
  const next = BLOCK_RE.test(text) ? text.replace(BLOCK_RE, () => block) : text + (text && !text.endsWith("\n") ? eol : "") + block;
  if (next === text) return { file, changed: false, conflict: null };
  write(file, next);
  return { file, changed: true, conflict: null };
}

/** Remove our block. { file, changed } */
function remove(file = hostsPath()) {
  const text = read(file);
  const next = text.replace(BLOCK_RE, "");
  if (next === text) return { file, changed: false };
  write(file, next);
  return { file, changed: true };
}

const isPermissionError = (e) => ["EACCES", "EPERM", "EROFS"].includes(e && e.code);

module.exports = { hostsPath, backupPath, status, add, remove, isPermissionError };
