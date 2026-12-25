/**
 * connect — shared helpers for agent sessions (planning, KB Lab)
 *
 * A session is a folder with session.json plus whatever the agent drafts.
 * While an agent turn runs, the folder holds `.agent.lock` ({ pid, at }) so
 * other processes (e.g. the CLI) can see it; a lock from a dead process is
 * treated as stale and removed.
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const ID_RE = /^\d{8}-[0-9a-f]{6}$/;

function newSessionId() {
  const d = new Date();
  const day = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
  return `${day}-${crypto.randomBytes(3).toString("hex")}`;
}

function isSessionId(id) {
  return ID_RE.test(String(id));
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf-8"));
  } catch {
    return null;
  }
}

/** The sessions in a folder of session folders. */
function readSessions(root) {
  let names;
  try {
    names = fs.readdirSync(root);
  } catch {
    return [];
  }
  return names.filter(isSessionId).map((id) => readJson(path.join(root, id, "session.json"))).filter(Boolean);
}

/** What to call a session: the user's title, else that of its first workitem or draft, else the first words of its description. */
function sessionTitle(s) {
  const named = s.title || (s.confirmed && s.confirmed[0] && s.confirmed[0].title) || s.draftTitle;
  if (named) return named;
  const line = String(s.description || "").split("\n").map((l) => l.replace(/^[#>*\s-]+/, "").trim()).find(Boolean) || "New workitem";
  return line.length > 60 ? `${line.slice(0, 60).trimEnd()}…` : line;
}

/** Write JSON via temp file + rename so readers never see half a file. */
function writeJsonAtomic(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Agent lock for session folders. One instance per session kind. */
function createLock() {
  const running = new Set(); // this process
  const lockFile = (dir) => path.join(dir, ".agent.lock");
  return {
    isBusy(dir) {
      if (running.has(dir)) return true;
      const l = readJson(lockFile(dir));
      if (!l) return false;
      if (pidAlive(l.pid)) return true;
      try {
        fs.unlinkSync(lockFile(dir)); // stale (process died mid-turn)
      } catch {}
      return false;
    },
    set(dir, on) {
      if (on) {
        running.add(dir);
        try {
          fs.writeFileSync(lockFile(dir), JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
        } catch {}
      } else {
        running.delete(dir);
        try {
          fs.unlinkSync(lockFile(dir));
        } catch {}
      }
    },
  };
}

/** Keep scratch folders (planning drafts, KB lab) out of the .workitems/ git repo. */
function ensureScratchIgnored(wiRoot) {
  const gi = path.join(wiRoot, ".gitignore");
  const have = fs.existsSync(gi) ? fs.readFileSync(gi, "utf-8") : "";
  const need = ["drafts/", "doc/.lab/"].filter((l) => !have.split(/\r?\n/).includes(l));
  if (need.length) fs.writeFileSync(gi, (have && !have.endsWith("\n") ? have + "\n" : have) + need.join("\n") + "\n");
}

module.exports = { newSessionId, isSessionId, readSessions, sessionTitle, readJson, writeJsonAtomic, createLock, ensureScratchIgnored, pidAlive };
