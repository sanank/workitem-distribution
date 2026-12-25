/**
 * connect — KB Lab: the agent learns a subject from current sources and drafts
 * a knowledge-base doc; the user saves it as a new doc or the next draft of an
 * existing one.
 *
 * A lab session lives in <wiRoot>/doc/.lab/<sessionId>/ (git-ignored):
 *   session.json  — subject, brief, mode (new|revise), target slug, base version, messages, cost
 *   draft.kb.md   — the KB draft the agent writes (KB template + kb-meta block)
 *
 * The agent runs `claude -p --restricted` INSIDE the session folder with
 * Read/Glob/Grep, WebSearch/WebFetch and Edit(./**) — it can write only its
 * draft, read the project, .workitems/ and the tool's spec, and search/fetch
 * the web. No commands, no MCP, Claude settings files ignored.
 *
 * Saving (server, not agent): validates the draft, then writes
 *   new:    doc/<slug>/0.0.1-latest.kb.md
 *   revise: doc/<slug>/<next>-latest.kb.md (previous loses -latest)
 * sets kb-meta (slug, version, dates, basedOn), resolves the `next` Changelog
 * row, rebuilds doc/index.json and commits to .workitems/.
 */

const fs = require("fs");
const path = require("path");
const { formatDateTime } = require("../../utils/wi-utils");
const docs = require("../../commands/doc");
const { commitPaths } = require("../../commands/commit");
const { chat } = require("./chat");
const { TOOL_DIR } = require("./tool");
const { newSessionId, isSessionId, readJson, writeJsonAtomic, createLock, ensureScratchIgnored } = require("./session-store");

const lock = createLock();
const DRAFT = "draft.kb.md";

// --- Storage ---

function labRoot(wiRoot) {
  return path.join(docs.docRoot(wiRoot), ".lab");
}

function sessionDir(ctx, id) {
  if (!isSessionId(id)) throw Object.assign(new Error("Bad lab session id"), { status: 400 });
  return path.join(labRoot(ctx.wiRoot), id);
}

function readSession(ctx, id) {
  return readJson(path.join(sessionDir(ctx, id), "session.json"));
}

function writeSession(ctx, s) {
  s.updatedAt = new Date().toISOString();
  writeJsonAtomic(path.join(sessionDir(ctx, s.id), "session.json"), s);
}

const err = (status, message) => Object.assign(new Error(message), { status });

// --- Draft checks ---

function countSources(content) {
  const m = String(content).replace(/\r\n/g, "\n").match(/^##\s+Sources\s*\n([\s\S]*?)(?=^##\s|$(?![\s\S]))/m);
  if (!m) return 0;
  const rows = m[1]
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.startsWith("|") && !/^\|\s*:?-{3,}/.test(l));
  return Math.max(0, rows.length - 1);
}

/** Problems that block saving (template minimum + at least one source). */
function draftProblems(file) {
  if (!fs.existsSync(file)) return ["No draft yet"];
  const problems = docs.validateKb(file).filter((p) => !/kb-meta\.(slug|version|updated)/.test(p)); // set on save
  const { content } = docs.readKb(file);
  if (!countSources(content)) problems.push("No sources listed — every claim needs a Sources row");
  if (/_One-paragraph summary/.test(content)) problems.push("Summary still has the template placeholder");
  return problems;
}

// --- API ---

function listSessions(ctx) {
  const root = labRoot(ctx.wiRoot);
  if (!fs.existsSync(root)) return [];
  return fs
    .readdirSync(root, { withFileTypes: true })
    .filter((e) => e.isDirectory() && isSessionId(e.name))
    .map((e) => readSession(ctx, e.name))
    .filter(Boolean)
    .map((s) => ({
      id: s.id,
      mode: s.mode,
      subject: s.subject,
      slug: s.slug,
      kind: s.docKind,
      status: s.status,
      hasDraft: fs.existsSync(path.join(sessionDir(ctx, s.id), DRAFT)),
      messages: s.messages.length,
      costUsd: s.costUsd || 0,
      saved: s.saved || null,
      updatedAt: s.updatedAt,
    }))
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

/**
 * body: { subject, kind?, brief? }            — new doc
 *       { revise: <slug>, brief? }            — next draft of an existing doc
 */
function createSession(ctx, body = {}) {
  docs.ensureDocRoot(ctx.wiRoot);
  ensureScratchIgnored(ctx.wiRoot);
  const now = new Date().toISOString();
  const id = newSessionId();
  const dir = sessionDir(ctx, id);
  let s;

  if (body.revise) {
    const d = docs.findDoc(ctx.wiRoot, body.revise);
    if (!d) throw err(404, `No doc '${body.revise}'.`);
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(d.latestFile, path.join(dir, DRAFT));
    s = {
      id,
      kind: "kb",
      mode: "revise",
      slug: d.slug,
      subject: (d.meta.subject && d.meta.subject.name) || d.meta.title || d.slug,
      title: d.meta.title || d.slug,
      docKind: d.meta.kind || "other",
      baseVersion: d.latest,
      brief: String(body.brief || "").trim(),
    };
  } else {
    const subject = String(body.subject || "").trim();
    if (!subject) throw err(400, "Name the subject to learn (a library, service, rule…).");
    const kind = body.kind || "library";
    if (!docs.KINDS.includes(kind)) throw err(400, `Unknown kind '${kind}'. Kinds: ${docs.KINDS.join(", ")}`);
    const slug = docs.toSlug(subject);
    if (!slug) throw err(400, "The subject needs letters or digits.");
    if (docs.findDoc(ctx.wiRoot, slug)) throw err(409, `A doc '${slug}' already exists — use "Revise in Lab" on it.`);
    fs.mkdirSync(dir, { recursive: true });

    // Start from the KB template, like `workitem --doc <name>`
    const isPackage = ["library", "framework"].includes(kind);
    const meta = { slug, title: body.title || subject, kind, groups: [], version: "0.0.1", created: null, updated: null, subject: isPackage ? { name: subject, version: null } : null, basedOn: null };
    const template = fs.readFileSync(docs.templatePath(slug), "utf-8");
    fs.writeFileSync(
      path.join(dir, DRAFT),
      template
        .replace("{{title}}", meta.title)
        .replace("{{meta}}", JSON.stringify(meta, null, 2))
        .replace("{{summary}}", "_One-paragraph summary — fill after research._")
        .replace("{{version}}", "next")
        .replace("{{date}}", formatDateTime().slice(0, 10))
        .replace("| Initial draft |", "| Initial draft (KB Lab) |")
    );
    s = { id, kind: "kb", mode: "new", slug, subject, title: meta.title, docKind: kind, baseVersion: null, brief: String(body.brief || "").trim() };
  }

  Object.assign(s, { status: "open", claudeSessionId: null, costUsd: 0, messages: [], createdAt: now, updatedAt: now });
  writeSession(ctx, s);
  return { id };
}

function getSession(ctx, id) {
  const s = readSession(ctx, id);
  if (!s) return null;
  const dir = sessionDir(ctx, id);
  const file = path.join(dir, DRAFT);
  const draft = fs.existsSync(file) ? docs.readKb(file) : null;
  let base = null;
  if (s.mode === "revise") {
    const d = docs.findDoc(ctx.wiRoot, s.slug);
    const f = d && d.files.find((x) => x.version === s.baseVersion);
    if (f) base = fs.readFileSync(path.join(d.dir, f.file), "utf-8");
    s.currentLatest = d ? d.latest : null;
  }
  const deps = docs.readProjectDeps(ctx.wiRoot, ctx.projectRoot);
  return {
    ...s,
    claudeSessionId: undefined,
    busy: lock.isBusy(dir),
    draft: draft ? { content: draft.content, meta: draft.meta, sources: countSources(draft.content), problems: draftProblems(file), absPath: file } : null,
    baseContent: base,
    projectUses: s.subject && deps[s.subject] ? deps[s.subject] : null,
    projectRoot: ctx.projectRoot,
  };
}

function labPrompt(ctx, s, dir) {
  const spec = path.join(TOOL_DIR, "skill", "workitem.md");
  const deps = docs.readProjectDeps(ctx.wiRoot, ctx.projectRoot);
  const uses = s.subject && deps[s.subject] ? `The project uses ${s.subject}@${deps[s.subject]}.` : "";
  return [
    `You are the Workitem KB Lab agent. You learn "${s.subject}" FRESH from current, primary sources — not from memory — and record what this project needs to know as a knowledge-base (KB) doc.`,
    s.mode === "revise" ? `This is a REVISION of the existing doc "${s.slug}" (draft ${s.baseVersion}). Your draft starts as a copy of it: re-check every claim against current sources, update what changed, keep what is still right.` : `This is a NEW doc (kind: ${s.docKind}).`,
    uses,
    "",
    "## Where things are",
    `- Your draft (the ONLY file you may write): ${path.join(dir, DRAFT)} — in your current directory`,
    `- Project root (read-only): ${ctx.projectRoot}; workitem data: ${ctx.wiRoot} (doc/ holds the other KB docs)`,
    `- KB rules (section "Knowledge Base"): ${spec}`,
    `- KB template: ${docs.templatePath(s.slug)}`,
    "",
    "## How to work",
    "1. Find the version the project actually uses (package.json, lockfile, node_modules/<pkg>/package.json, go.mod, …).",
    "2. Research with WebSearch/WebFetch: official docs, release notes/changelog for THAT version, API reference, migration guides, security advisories. Prefer primary sources over blogs.",
    "3. Grep the project to see how it uses the subject (for Project Usage) — cite file paths.",
    "4. Write/update draft.kb.md section by section. You may write early and refine as you learn.",
    "5. Ask the user only when it changes what you research (e.g. which areas matter most).",
    "",
    "## Draft rules",
    "- Keep the ```json kb-meta block at the top and its keys. Set subject.version to the version the knowledge covers. Leave version/created/updated as they are — the server sets them on save.",
    "- Sections: `> summary` (one paragraph), ## Sources (table: # | Resource | Link | Accessed — every link you relied on, with today's date), ## Knowledge, ## Project Usage, ## Pitfalls, ## Changelog.",
    "- Every non-obvious claim must trace to a Sources row (cite like [1], [2]).",
    `- Changelog: add ONE row for this draft with the Version cell exactly \`next\` and today's date (${formatDateTime().slice(0, 10)}), describing what you learned/changed. The server replaces \`next\` with the real version.`,
    "- Be concrete and project-relevant; no generic tutorials.",
    "",
    "## Interactive blocks",
    "For a question with fixed answers, include one fenced block the page renders as buttons:",
    "```wi-question",
    '{"question": "Which areas matter most?", "choices": ["Data fetching", "Routing", "Testing"]}',
    "```",
    "",
    "Keep chat replies short (what you checked, what you changed, open questions). Put the knowledge in the draft. You cannot run commands or change the project; say so if asked.",
    s.brief ? `\n## What the user wants from this doc\n${s.brief}` : "",
  ].join("\n");
}

function message(ctx, id, body, res) {
  const s = readSession(ctx, id);
  if (!s) throw err(404, "Lab session not found");
  if (s.status !== "open") throw err(409, "This lab session is closed.");
  const dir = sessionDir(ctx, id);
  if (lock.isBusy(dir)) throw err(409, "The agent is still working on the previous message.");
  const text = String((body && body.message) || "").trim();
  if (!text) throw err(400, "message required");

  s.messages.push({ role: "user", text, ts: new Date().toISOString() });
  writeSession(ctx, s);
  lock.set(dir, true);

  const reply = { role: "agent", text: "", tools: [], ts: new Date().toISOString() };
  chat(ctx, { message: text, sessionId: s.claudeSessionId }, res, {
    cwd: dir,
    restricted: true,
    // --restricted drops WebFetch unless named in --tools
    extraArgs: ["--tools", "Read,Glob,Grep,Edit,Write,WebSearch,WebFetch"],
    addDirs: [ctx.projectRoot, ctx.wiRoot, TOOL_DIR],
    allowedTools: ["Read", "Glob", "Grep", "Edit(./**)", "WebSearch", "WebFetch"],
    disallowedTools: ["Bash", "PowerShell", "Agent", "Task", "NotebookEdit"],
    systemPrompt: labPrompt(ctx, s, dir),
    onEvent: (event, data) => {
      if (event === "session" && data.sessionId) s.claudeSessionId = data.sessionId;
      else if (event === "text") reply.text += (reply.text ? "\n\n" : "") + data.text;
      else if (event === "tool") reply.tools.push({ name: data.name, target: (data.input && (data.input.url || data.input.query || data.input.file_path || data.input.pattern || data.input.path)) || "" });
      else if (event === "result") {
        reply.costUsd = data.costUsd || 0;
        reply.durationMs = data.durationMs;
        s.costUsd = (s.costUsd || 0) + (data.costUsd || 0);
      } else if (event === "error") reply.error = data.message;
      else if (event === "done") {
        lock.set(dir, false);
        if (reply.text || reply.error || reply.tools.length) s.messages.push(reply);
        try {
          writeSession(ctx, s);
        } catch {}
      }
    },
  });
}

/** Save the draft into the KB. body: { bump?: "patch"|"minor"|"major" } (revise only) */
function save(ctx, id, body = {}) {
  const s = readSession(ctx, id);
  if (!s) throw err(404, "Lab session not found");
  if (s.status !== "open") throw err(409, "Already saved.");
  const dir = sessionDir(ctx, id);
  if (lock.isBusy(dir)) throw err(409, "Wait for the agent to finish.");
  const file = path.join(dir, DRAFT);
  const problems = draftProblems(file);
  if (problems.length) throw err(400, `Not ready to save: ${problems.join("; ")}`);

  const { content, meta: draftMeta } = docs.readKb(file);
  const now = formatDateTime();
  const docDir = path.join(docs.docRoot(ctx.wiRoot), s.slug);
  let version;
  let target;
  let basedOn = null;
  let created = now;

  if (s.mode === "revise") {
    const d = docs.findDoc(ctx.wiRoot, s.slug);
    if (!d) throw err(404, `Doc '${s.slug}' no longer exists.`);
    if (d.latest !== s.baseVersion) throw err(409, `'${s.slug}' changed since this lab started (latest is ${d.latest}, lab started from ${s.baseVersion}). Start a new lab from the current version.`);
    const level = ["patch", "minor", "major"].includes(body.bump) ? body.bump : "patch";
    version = docs.bumpVersion(d.latest, level);
    basedOn = d.latest;
    created = (d.meta && d.meta.created) || now;
    // previous draft loses "-latest"
    const plain = path.join(d.dir, `${d.latest}.kb.md`);
    if (d.latestFile !== plain) fs.renameSync(d.latestFile, plain);
    target = path.join(d.dir, `${version}-latest.kb.md`);
  } else {
    if (docs.findDoc(ctx.wiRoot, s.slug)) throw err(409, `A doc '${s.slug}' was created meanwhile — revise it instead.`);
    version = "0.0.1";
    fs.mkdirSync(docDir, { recursive: true });
    target = path.join(docDir, `${version}-latest.kb.md`);
  }

  // Resolve the agent's `next` Changelog row (or add one)
  let out = content.replace(/^\|\s*next\s*\|/m, `| ${version} |`);
  if (out === content && !new RegExp(`^\\|\\s*${version.replace(/\./g, "\\.")}\\s*\\|`, "m").test(out)) {
    out = out.replace(/(##\s+Changelog[\s\S]*?\|\s*-+\s*\|\s*-+\s*\|\s*-+\s*\|\r?\n)/, `$1| ${version} | ${now.slice(0, 10)} | Updated in KB Lab |\n`);
  }
  fs.writeFileSync(target, out);
  docs.writeKbMeta(target, {
    ...(draftMeta || {}),
    slug: s.slug,
    title: (draftMeta && draftMeta.title) || s.title,
    kind: (draftMeta && draftMeta.kind) || s.docKind,
    groups: (draftMeta && draftMeta.groups) || [],
    version,
    created,
    updated: now,
    basedOn,
  });
  docs.rebuildIndex(ctx.wiRoot);
  const commit = commitPaths(ctx.wiRoot, [docDir, path.join(docs.docRoot(ctx.wiRoot), "index.json"), path.join(ctx.wiRoot, ".gitignore")], `doc: ${s.slug} ${version} (KB Lab)`);

  s.status = "saved";
  s.saved = { slug: s.slug, version, file: path.relative(ctx.wiRoot, target).replace(/\\/g, "/") };
  s.savedAt = new Date().toISOString();
  writeSession(ctx, s);
  return { slug: s.slug, version, file: s.saved.file, commit };
}

function discard(ctx, id) {
  const dir = sessionDir(ctx, id);
  if (lock.isBusy(dir)) throw err(409, "Wait for the agent to finish.");
  if (!fs.existsSync(dir)) return null;
  fs.rmSync(dir, { recursive: true, force: true });
  return { discarded: id };
}

module.exports = { listSessions, createSession, getSession, message, save, discard, draftProblems, isBusy: (ctx, id) => lock.isBusy(sessionDir(ctx, id)) };
