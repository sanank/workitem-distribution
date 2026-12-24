/**
 * connect — attachments (files and links) for the agent chats and planning
 *
 * A file is uploaded as a raw request body and stored as <id>-<safe name> in a folder
 * the restricted agent can Read:
 *   planning            <wiRoot>/drafts/<session>/attachments/   (git-ignored, goes with the session)
 *   project / tool chat <workitem home>/attachments/<projId or "tool">/<chatKey>/   (never in the project)
 *
 * When a message is sent, take() checks its ids and links, and promptBlock() tells the
 * agent where the files are. sent.json lists the ids that were sent: those can no longer
 * be removed one by one.
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { ensureHome } = require("../../utils/registry");
const { readJson, writeJsonAtomic } = require("./session-store");

const MB = 1024 * 1024;
const LIMITS = { fileBytes: 10 * MB, files: 10, messageBytes: 25 * MB, links: 20, linkChars: 2000 };
const DRAIN_BYTES = 100 * MB; // how much of a refused upload is still read
const CHAT_MAX_AGE_MS = 7 * 24 * 3600 * 1000;

const IMAGES = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };
const TEXT = "txt md json csv log js mjs cjs jsx ts tsx css scss less html xml yml yaml toml ini sql py rb go rs java kt swift c h cpp hpp cs php sh ps1 vue svelte graphql proto diff patch".split(" ");
const TYPES = { ...IMAGES, pdf: "application/pdf", ...Object.fromEntries(TEXT.map((e) => [e, "text/plain"])) };

const ID_RE = /^[0-9a-f]{8}$/;
const KEY_RE = /^[0-9a-f]{32}$/;
const STORED_RE = /^([0-9a-f]{8})-([^/\\]+)$/;
const SENT = "sent.json";

const fail = (status, message) => Object.assign(new Error(message), { status });
const extOf = (name) => path.extname(name).slice(1).toLowerCase();
const typeOf = (name) => TYPES[extOf(name)] || null;

/** A file name that is safe on every OS, in a shell and in a markdown link; at most 80 characters. */
function safeName(raw) {
  const last = String(raw || "").split(/[\\/]/).pop();
  const ext = path.extname(last);
  let stem = path.basename(last, ext).normalize("NFC").replace(/[^\p{L}\p{N}._-]+/gu, "_").replace(/\.{2,}/g, ".").replace(/^[._-]+|[._-]+$/g, "");
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(stem)) stem = `_${stem}`;
  return `${[...stem].slice(0, 80 - ext.length).join("") || "file"}${ext.toLowerCase()}`;
}

// --- Folders ---

function chatRoot() {
  return path.join(ensureHome(), "attachments");
}

/** The folder of one chat. scope: the project id, or "tool". The key is made by the page. */
function chatDir(scope, key) {
  if (!KEY_RE.test(String(key || ""))) throw fail(400, "Bad chat key");
  if (!/^[\w-]+$/.test(scope)) throw fail(400, "Bad project id");
  return path.join(chatRoot(), scope, key);
}

/** Delete chat folders nobody has touched for 7 days (server start). Returns how many. */
function pruneChats(now = Date.now()) {
  let n = 0;
  const dirs = (d) => {
    try {
      return fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => path.join(d, e.name));
    } catch {
      return [];
    }
  };
  for (const scope of dirs(chatRoot())) {
    for (const dir of dirs(scope)) {
      try {
        const newest = Math.max(fs.statSync(dir).mtimeMs, ...fs.readdirSync(dir).map((f) => fs.statSync(path.join(dir, f)).mtimeMs));
        if (now - newest <= CHAT_MAX_AGE_MS) continue;
        fs.rmSync(dir, { recursive: true, force: true });
        n++;
      } catch {}
    }
  }
  return n;
}

// --- Files ---

/** The stored files of a folder: [{ id, name, type, size, stored, path }]. */
function list(dir) {
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  return names.flatMap((stored) => {
    const m = stored.match(STORED_RE);
    if (!m || !typeOf(stored)) return [];
    const file = path.join(dir, stored);
    return [{ id: m[1], name: m[2], type: typeOf(stored), size: fs.statSync(file).size, stored, path: file }];
  });
}

const find = (dir, id) => (ID_RE.test(String(id)) && list(dir).find((f) => f.id === id)) || null;
const publicView = ({ id, name, type, size }) => ({ id, name, type, size });

/** Store the request body in dir. Resolves { id, name, type, size }; rejects with a status. */
function receive(req, dir) {
  return new Promise((resolve, reject) => {
    // Answer a refused upload only once it has been read (and dropped): closing the connection
    // while the browser is still sending would show it a network error instead of the reason
    const refuse = (e) => {
      if (req.readableEnded || req.destroyed) return reject(e);
      let left = DRAIN_BYTES;
      req.on("data", (c) => (left -= c.length) < 0 && req.destroy());
      req.on("end", () => reject(e));
      req.on("close", () => reject(e));
      req.resume();
    };
    let raw;
    try {
      raw = decodeURIComponent(String(req.headers["x-filename"] || ""));
    } catch {
      return refuse(fail(400, "Bad file name"));
    }
    if (!raw.trim()) return refuse(fail(400, "File name required (X-Filename)"));
    const name = safeName(raw);
    if (!typeOf(name)) return refuse(fail(415, `${name}: this file type can't be attached. Allowed: images, PDF, text, data and source files.`));
    const tooBig = () => fail(413, `${name} is larger than ${LIMITS.fileBytes / MB} MB.`);
    if (Number(req.headers["content-length"]) > LIMITS.fileBytes) return refuse(tooBig());

    fs.mkdirSync(dir, { recursive: true });
    const id = crypto.randomBytes(4).toString("hex");
    const file = path.join(dir, `${id}-${name}`);
    const part = `${path.join(dir, id)}.part`;
    const out = fs.createWriteStream(part);
    let size = 0;
    let over = false;
    const drop = (e, answer = reject) => {
      const clean = () => fs.rm(part, { force: true }, () => answer(e));
      if (out.closed) return clean();
      out.once("close", clean);
      out.destroy();
    };
    req.on("data", (c) => {
      size += c.length;
      if (over) return;
      if (size > LIMITS.fileBytes) {
        over = true;
        drop(tooBig(), refuse);
      } else if (!out.write(c)) {
        req.pause();
        out.once("drain", () => req.resume());
      }
    });
    req.on("end", () => {
      if (over) return;
      if (!size) return drop(fail(400, `${name} is empty.`));
      out.end(() => {
        try {
          fs.renameSync(part, file);
          resolve({ id, name, type: typeOf(name), size });
        } catch (e) {
          drop(e);
        }
      });
    });
    req.on("close", () => {
      if (!req.complete && !over) drop(fail(400, "Upload stopped"));
    });
    out.on("error", drop);
  });
}

const sentIds = (dir) => readJson(path.join(dir, SENT)) || [];

/** Remove a file that hasn't been sent. null when there is none. */
function remove(dir, id) {
  const f = find(dir, id);
  if (!f) return null;
  if (sentIds(dir).includes(id)) throw fail(409, "This attachment was already sent.");
  fs.rmSync(f.path, { force: true });
  return { removed: id };
}

/** Send a stored file. Only images are shown by the browser; everything else is a download. */
function serve(res, file) {
  const type = Object.values(IMAGES).includes(typeOf(file)) ? typeOf(file) : null;
  const data = fs.readFileSync(file);
  res.writeHead(200, {
    "Content-Type": type || "application/octet-stream",
    "Content-Disposition": type ? "inline" : "attachment",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cache-Control": "no-store",
  });
  res.end(data);
}

// --- Messages ---

/**
 * The attachments and links of a message body, checked: every id must be a file in dir
 * (this chat or session; null = no folder yet). Marks the files as sent.
 * Returns { attachments: [{ id, name, type, size, path }], links: [url] }.
 */
function take(dir, body) {
  const unique = (v) => {
    if (v != null && !Array.isArray(v)) throw fail(400, "attachments and links must be lists");
    return [...new Set(v || [])];
  };
  const ids = unique(body && body.attachments);
  const urls = unique(body && body.links);
  if (ids.length > LIMITS.files) throw fail(413, `At most ${LIMITS.files} files per message.`);
  if (urls.length > LIMITS.links) throw fail(413, `At most ${LIMITS.links} links per message.`);
  const files = dir && ids.length ? list(dir) : [];
  const attachments = ids.map((id) => {
    const f = files.find((x) => x.id === id);
    if (!f) throw fail(400, "An attachment doesn't belong to this chat, or was deleted. Remove it and attach it again.");
    return f;
  });
  if (attachments.reduce((n, f) => n + f.size, 0) > LIMITS.messageBytes) throw fail(413, `At most ${LIMITS.messageBytes / MB} MB of files per message.`);
  const links = urls.map((u) => {
    let url = null;
    try {
      url = new URL(String(u));
    } catch {}
    if (!url || !/^https?:$/.test(url.protocol) || url.href.length > LIMITS.linkChars) throw fail(400, "Links must be http(s) addresses.");
    return url.href;
  });
  if (attachments.length) writeJsonAtomic(path.join(dir, SENT), [...new Set([...sentIds(dir), ...ids])]);
  return { attachments, links };
}

/** Text for the end of the prompt, or "". */
function promptBlock({ attachments, links }) {
  const kb = (n) => (n < 1024 ? `${n} B` : `${Math.round(n / 1024)} KB`);
  const out = [];
  if (attachments.length) out.push("Attached by the user (open them with the Read tool; it shows images too):", ...attachments.map((f) => `- ${f.path} (${f.type}, ${kb(f.size)})`));
  if (links.length) out.push("Links from the user (references only — you may not be able to open them):", ...links.map((l) => `- ${l}`));
  return out.length ? `\n\n${out.join("\n")}` : "";
}

// --- Planning: drafts and confirm ---

/**
 * Copy the files a draft links to (attachments/<file>) into targetDir and point the
 * links there. Returns the new content; links to anything else are left alone.
 */
function moveLinks(content, dir, targetDir) {
  const files = list(dir);
  return content.replace(/\]\((?:\.\/)?attachments\/([^)\s]+)\)/g, (m, target) => {
    let stored = target;
    try {
      stored = decodeURIComponent(target);
    } catch {}
    const f = files.find((x) => x.stored === stored);
    if (!f) return m;
    fs.mkdirSync(targetDir, { recursive: true });
    fs.copyFileSync(f.path, path.join(targetDir, f.stored));
    return `](${path.basename(targetDir)}/${f.stored})`;
  });
}

module.exports = { LIMITS, TYPES, chatDir, pruneChats, list, find, publicView, receive, remove, serve, take, promptBlock, moveLinks, safeName };
