/**
 * connect — token usage from Claude Code session transcripts
 *
 * Claude Code writes one JSONL transcript per session under
 *   ~/.claude/projects/<encoded project path>/<session-id>.jsonl
 * (subagent transcripts under <session-id>/subagents/*.jsonl).
 * Each assistant line carries message.usage. One API response can span several
 * lines with the same message.id, so usage is counted once per message.id.
 *
 * Attribution to WIs: within a session, the most recent WI#NNN mentioned in a
 * user message (or in the assistant's text) becomes the "current WI"; usage
 * after that point is attributed to it. Usage before any mention is unattributed.
 * This is a heuristic — the UI says so.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

const WI_RE = /WI#(\d+)/gi;
const CACHE = new Map(); // file -> { mtimeMs, size, result }

function encodeProjectPath(p) {
  return path.resolve(p).replace(/[^a-zA-Z0-9]/g, "-");
}

function transcriptDir(projectRoot) {
  const base = path.join(os.homedir(), ".claude", "projects");
  const exact = path.join(base, encodeProjectPath(projectRoot));
  if (fs.existsSync(exact)) return exact;
  // Case differences in drive letters / paths on Windows
  if (!fs.existsSync(base)) return null;
  const want = encodeProjectPath(projectRoot).toLowerCase();
  const hit = fs.readdirSync(base).find((d) => d.toLowerCase() === want);
  return hit ? path.join(base, hit) : null;
}

function listTranscripts(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isFile() && e.name.endsWith(".jsonl")) out.push({ file: path.join(dir, e.name), session: e.name.slice(0, -6), sub: false });
    if (e.isDirectory()) {
      const subDir = path.join(dir, e.name, "subagents");
      if (fs.existsSync(subDir)) {
        for (const f of fs.readdirSync(subDir)) {
          if (f.endsWith(".jsonl")) out.push({ file: path.join(subDir, f), session: e.name, sub: true });
        }
      }
    }
  }
  return out;
}

function textOf(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((c) => c && c.type === "text" && typeof c.text === "string")
    .map((c) => c.text)
    .join("\n");
}

function lastWi(text) {
  let m;
  let last = null;
  WI_RE.lastIndex = 0;
  while ((m = WI_RE.exec(text))) last = String(Number(m[1]));
  return last;
}

/** Parse one transcript into usage records { ts, wi, model, input, cacheWrite, cacheRead, output } */
function parseTranscript(file) {
  const st = fs.statSync(file);
  const cached = CACHE.get(file);
  if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) return cached.result;

  const records = [];
  const seen = new Set();
  let currentWi = null;
  let title = null;

  for (const line of fs.readFileSync(file, "utf-8").split("\n")) {
    if (!line) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (o.type === "ai-title" && (o.aiTitle || o.title)) title = o.aiTitle || o.title;
    if (o.type === "user" && o.message) {
      const wi = lastWi(textOf(o.message.content));
      if (wi) currentWi = wi;
    }
    if (o.type === "assistant" && o.message && o.message.usage) {
      const key = o.message.id || o.requestId || o.uuid;
      const wi = lastWi(textOf(o.message.content));
      if (wi) currentWi = wi;
      if (seen.has(key)) continue;
      seen.add(key);
      const u = o.message.usage;
      records.push({
        ts: o.timestamp,
        wi: currentWi,
        model: o.message.model || "unknown",
        input: u.input_tokens || 0,
        cacheWrite: u.cache_creation_input_tokens || 0,
        cacheRead: u.cache_read_input_tokens || 0,
        output: u.output_tokens || 0,
      });
    }
  }

  const result = { records, title };
  CACHE.set(file, { mtimeMs: st.mtimeMs, size: st.size, result });
  return result;
}

function emptyBucket() {
  return { input: 0, cacheWrite: 0, cacheRead: 0, output: 0, messages: 0 };
}

function add(bucket, r) {
  bucket.input += r.input;
  bucket.cacheWrite += r.cacheWrite;
  bucket.cacheRead += r.cacheRead;
  bucket.output += r.output;
  bucket.messages += 1;
}

/** Local-date key YYYY-MM-DD */
function dayOf(ts) {
  const d = new Date(ts);
  if (isNaN(d)) return "unknown";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function tokens(ctx) {
  const dir = transcriptDir(ctx.projectRoot);
  if (!dir) return { available: false, reason: `No Claude Code transcripts found for ${ctx.projectRoot}` };

  const total = emptyBucket();
  const byWi = {};
  const byDay = {};
  const byModel = {};
  const sessions = {};

  for (const t of listTranscripts(dir)) {
    let parsed;
    try {
      parsed = parseTranscript(t.file);
    } catch {
      continue;
    }
    const s = (sessions[t.session] = sessions[t.session] || { id: t.session, title: null, first: null, last: null, wis: new Set(), ...emptyBucket() });
    if (!t.sub && parsed.title) s.title = parsed.title;
    for (const r of parsed.records) {
      add(total, r);
      add((byWi[r.wi || "unattributed"] = byWi[r.wi || "unattributed"] || emptyBucket()), r);
      add((byDay[dayOf(r.ts)] = byDay[dayOf(r.ts)] || emptyBucket()), r);
      add((byModel[r.model] = byModel[r.model] || emptyBucket()), r);
      add(s, r);
      if (r.wi) s.wis.add(r.wi);
      if (!s.first || r.ts < s.first) s.first = r.ts;
      if (!s.last || r.ts > s.last) s.last = r.ts;
    }
  }

  return {
    available: true,
    source: dir,
    total,
    byWi,
    byDay,
    byModel,
    sessions: Object.values(sessions)
      .filter((s) => s.messages > 0)
      .map((s) => ({ ...s, wis: [...s.wis] }))
      .sort((a, b) => String(b.last).localeCompare(String(a.last))),
  };
}

/** Drop the parsed-transcript cache (the server does this when it hibernates). */
function clearCache() {
  CACHE.clear();
}

module.exports = { tokens, transcriptDir, encodeProjectPath, clearCache };
