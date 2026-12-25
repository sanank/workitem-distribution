/**
 * connect — planning sessions (plan → debate → draft → review → confirm)
 *
 * A planning session lives in <wiRoot>/drafts/<sessionId>/ (git-ignored):
 *   session.json   — title (only what the user typed, or null), draftTitle, task description, status, Claude session id, messages, cost
 *   D1.md, D2.md…  — WI drafts the agent writes (placeholder ids #9001, #9002…)
 *   attachments/   — files the user attached; confirm copies the ones a draft links to
 *   sources/       — messages of the scratches it came from (scratch-plan.js), for the agent to read
 *
 * The agent runs `claude -p --restricted` INSIDE the session folder:
 *   - it may write only there (Edit(./**)); project code and real WI files are not writable
 *   - it may read the project, .workitems/ and the tool's spec/templates (--add-dir)
 *   - no commands, no web, no MCP
 *
 * Nothing becomes a real WI until confirm(): the server assigns WI numbers,
 * rewrites ids/dates/cross-links, writes the files into the dated folder,
 * lint-fixes, indexes, links to the current branch and commits to .workitems/.
 *
 * `kind` is "wi" today; epics/stories/kanban will add kinds later.
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execSync } = require("child_process");
const { lint, fix, parseHeader } = require("../../lint/v1.0.0/linter");
const { parseStructure } = require("./wi-structure");
const { allocate, applyNumbers, writesV110 } = require("../../utils/ledger");
const { currentUser } = require("../../utils/identity");
const { peekNextId, generateWIFileName, ensureDateFolder, formatDateTime, readRestrictedBranches, addToGroup, upsertStatusEntry, appendLogRow } = require("../../utils/wi-utils");
const { commitPaths } = require("../../commands/commit");
const { chat } = require("./chat");
const { TOOL_DIR } = require("./tool");
const attachments = require("./attachments");
const mentions = require("./mentions");
const { newSessionId, isSessionId, readJson, writeJsonAtomic, createLock, ensureScratchIgnored, sessionTitle } = require("./session-store");

const PLACEHOLDER_BASE = 9001;
const DRAFT_RE = /^D(\d+)\.md$/;
const TITLE_MAX = 120;
const lock = createLock(); // agent-is-writing lock (visible to other processes, e.g. the CLI)

/** True while an agent turn is running for this session, in any process. */
function isBusy(ctx, id) {
  return lock.isBusy(sessionDir(ctx, id));
}

function setBusy(ctx, id, on) {
  lock.set(sessionDir(ctx, id), on);
}

// --- Storage ---

function draftsRoot(wiRoot) {
  return path.join(wiRoot, "drafts");
}

/** Create drafts/ and keep scratch folders out of the .workitems/ git repo. */
function ensureDraftsRoot(wiRoot) {
  fs.mkdirSync(draftsRoot(wiRoot), { recursive: true });
  ensureScratchIgnored(wiRoot);
}

function sessionDir(ctx, id) {
  if (!isSessionId(id)) throw Object.assign(new Error("Bad session id"), { status: 400 });
  return path.join(draftsRoot(ctx.wiRoot), id);
}

/** A session's attachments folder. write: only while the session is open and the agent isn't working. */
function attachmentsDir(ctx, id, { write = false } = {}) {
  const s = readSession(ctx, id);
  if (!s) throw Object.assign(new Error("Planning session not found"), { status: 404 });
  if (write && s.status !== "open") throw Object.assign(new Error("This planning session is closed."), { status: 409 });
  if (write && isBusy(ctx, id)) throw Object.assign(new Error("Wait for the agent to finish, then attach the file."), { status: 409 });
  return path.join(sessionDir(ctx, id), "attachments");
}

function readSession(ctx, id) {
  return readJson(path.join(sessionDir(ctx, id), "session.json"));
}

function writeSession(ctx, s) {
  s.updatedAt = new Date().toISOString();
  writeJsonAtomic(path.join(sessionDir(ctx, s.id), "session.json"), s);
}

// --- Drafts ---

function draftFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .map((f) => ({ f, m: f.match(DRAFT_RE) }))
    .filter((x) => x.m)
    .sort((a, b) => Number(a.m[1]) - Number(b.m[1]))
    .map((x) => ({ name: x.f, n: Number(x.m[1]), file: path.join(dir, x.f) }));
}

/** The title of the first draft that has one, or null. */
function firstDraftTitle(dir) {
  for (const d of draftFiles(dir)) {
    const { title } = parseHeader(fs.readFileSync(d.file, "utf-8").replace(/\r\n/g, "\n").split("\n"));
    if (title) return title;
  }
  return null;
}

function readDrafts(ctx, id, { autoFix = true } = {}) {
  return draftFiles(sessionDir(ctx, id)).map((d) => {
    // Apply the linter's safe auto-fixes (anchors, tags, header blank lines) before checking
    if (autoFix && !isBusy(ctx, id)) {
      try {
        fix(d.file);
      } catch {}
    }
    const content = fs.readFileSync(d.file, "utf-8").replace(/\r\n/g, "\n");
    const header = parseHeader(content.split("\n"));
    let result;
    try {
      result = lint(d.file);
    } catch (e) {
      result = { errors: [`Lint failed: ${e.message}`], warnings: [] };
    }
    return {
      name: d.name,
      n: d.n,
      placeholder: header.id ? Number(header.id.replace("#", "")) : null,
      title: header.title || "(untitled)",
      type: header.type || null,
      content,
      structure: parseStructure(content),
      lint: { errors: result.errors, warnings: result.warnings },
      absPath: d.file,
    };
  });
}

function phaseOf(s, drafts) {
  if (s.status === "confirmed") return "confirmed";
  if (drafts.length) return drafts.some((d) => d.lint.errors.length) ? "draft" : "review";
  if (s.debated) return "debate";
  return "plan";
}

function currentBranch(projectRoot) {
  try {
    const b = execSync("git rev-parse --abbrev-ref HEAD", { cwd: projectRoot, encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"], windowsHide: true }).trim();
    return b && b !== "HEAD" ? b : null;
  } catch {
    return null;
  }
}

// --- API ---

function listSessions(ctx) {
  const root = draftsRoot(ctx.wiRoot);
  if (!fs.existsSync(root)) return [];
  return fs
    .readdirSync(root, { withFileTypes: true })
    .filter((e) => e.isDirectory() && isSessionId(e.name))
    .map((e) => {
      const s = readSession(ctx, e.name);
      if (!s) return null;
      const drafts = s.status === "open" ? readDrafts(ctx, s.id, { autoFix: false }) : draftFiles(sessionDir(ctx, s.id));
      return {
        id: s.id,
        kind: s.kind,
        title: s.title,
        name: sessionTitle(s),
        status: s.status,
        phase: s.status === "open" ? phaseOf(s, drafts) : "confirmed",
        drafts: drafts.length,
        messages: s.messages.length,
        costUsd: s.costUsd || 0,
        confirmed: s.confirmed || [],
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
      };
    })
    .filter(Boolean)
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

const oneLine = (text) => String(text || "").trim().replace(/\s+/g, " ");

function createSession(ctx, body = {}) {
  ensureDraftsRoot(ctx.wiRoot);
  const description = String(body.description || "").trim();
  if (!description) throw Object.assign(new Error("Describe the task to start planning."), { status: 400 });
  const id = newSessionId();
  fs.mkdirSync(sessionDir(ctx, id), { recursive: true });
  const now = new Date().toISOString();
  const s = {
    id,
    kind: "wi",
    title: oneLine(body.title) || null,
    description, // stored verbatim → Annexure/Task Description
    status: "open",
    debated: false,
    claudeSessionId: null,
    costUsd: 0,
    messages: [],
    createdAt: now,
    updatedAt: now,
  };
  writeSession(ctx, s);
  return { id };
}

function getSession(ctx, id) {
  const s = readSession(ctx, id);
  if (!s) return null;
  const drafts = readDrafts(ctx, id);
  return {
    ...s,
    name: sessionTitle(s),
    claudeSessionId: undefined,
    phase: phaseOf(s, drafts),
    busy: isBusy(ctx, id),
    drafts,
    branch: currentBranch(ctx.projectRoot),
    restrictedBranches: readRestrictedBranches(ctx.wiRoot),
    nextId: peekNextId(ctx.wiRoot),
    projectRoot: ctx.projectRoot,
  };
}

/** Give an open plan the user's title, also while its agent works; an empty one goes back to the automatic name. */
function rename(ctx, id, body) {
  if (!body || typeof body.title !== "string") throw Object.assign(new Error("title required"), { status: 400 });
  const s = readSession(ctx, id);
  if (!s) throw Object.assign(new Error("Planning session not found"), { status: 404 });
  if (s.status !== "open") throw Object.assign(new Error("This plan is confirmed and can't be renamed."), { status: 409 });
  s.title = oneLine(body.title).slice(0, TITLE_MAX).trim() || null;
  writeSession(ctx, s);
  return { title: s.title, name: sessionTitle(s) };
}

/** What another page needs to know about a session (its session.json, plus busy), or null. Opens no draft. */
function peek(ctx, id) {
  const s = readSession(ctx, id);
  return s && { ...s, busy: isBusy(ctx, id) };
}

/** What a linked scratch knows of a plan, to tell its agent later what changed: { open, messages: count, drafts: { name: hash } }. */
function snapshot(ctx, id) {
  const s = readSession(ctx, id);
  const hash = (f) => crypto.createHash("sha1").update(fs.readFileSync(f)).digest("hex").slice(0, 12);
  return s && { open: s.status === "open", messages: s.messages.length, drafts: Object.fromEntries(draftFiles(sessionDir(ctx, id)).map((d) => [d.name, hash(d.file)])) };
}

/** The user went to think in a scratch (its id), or is back (null). Only a notice: nothing is locked. */
function pause(ctx, id, scratch) {
  const s = readSession(ctx, id);
  if (!s || s.status !== "open") return;
  if (isBusy(ctx, id)) {
    if (!scratch) return; // the message it works on has cleared it
    throw Object.assign(new Error("The agent is still working on this plan. Try again when it is done."), { status: 409 });
  }
  if (scratch) s.paused = { scratch, at: new Date().toISOString() };
  else delete s.paused;
  writeSession(ctx, s);
}

/**
 * Give an open plan the approved text and the messages of a scratch (scratch-plan.js).
 *   source: { scratch, title, topics: [{ id, label, carried }] } — replaces the entry of that scratch
 *   markdown: its new messages, added to sources/<scratch>.md; files, links: go with them
 *   text: waits until the plan's page is opened, which sends it once
 */
function carry(ctx, id, { source, markdown, text, files, links }) {
  const s = readSession(ctx, id);
  if (!s) throw Object.assign(new Error("Planning session not found"), { status: 404 });
  if (s.status !== "open") throw Object.assign(new Error("This planning session is closed."), { status: 409 });
  if (isBusy(ctx, id)) throw Object.assign(new Error("The agent is working on this plan. Your summary is kept here: try again when it is done."), { status: 409 });
  const dir = sessionDir(ctx, id);
  if (files.length) fs.mkdirSync(path.join(dir, "attachments"), { recursive: true });
  for (const f of files) fs.copyFileSync(f.path, path.join(dir, "attachments", f.stored));
  const file = path.join(dir, "sources", `${source.scratch}.md`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const head = fs.existsSync(file) ? "" : `# ${source.title}\n\nMessages of a saved chat. A bare WI#012 belongs to the project named with its message.\n`;
  fs.appendFileSync(file, `${head}\n${markdown}\n`);
  s.sources = [...(s.sources || []).filter((x) => x.scratch !== source.scratch), source];
  delete s.paused;
  s.waiting = [...(s.waiting || []), { text, attachments: files.map(attachments.publicView), links, at: new Date().toISOString() }];
  writeSession(ctx, s);
}

/** Rules for a plan that came from a scratch (none: no rules). */
function sourceRules(s) {
  if (!s.sources || !s.sources.length) return [];
  return [
    "",
    "## Where this plan comes from",
    "The user worked it out in a saved chat and approved the summary you get. Read the messages behind it when you need more detail; the summary wins where they differ:",
    ...s.sources.map((x) => `- sources/${x.scratch}.md (topics: ${[...x.topics.map((t) => t.label), ...(x.rest && x.rest.length ? ["messages without a topic"] : [])].join(", ")})`),
    "These files are private to the user's machine: never edit them, and never mention or link to sources/ or the chat in a draft. Put what matters into the draft itself.",
  ];
}

/** The title of the parent draft: the user's word for word, also when they renamed the plan after it was drafted. */
function titleRules(s, dir) {
  if (!s.title) return ["- No title was given: infer a short title (≤ 8 words)."];
  const drafted = firstDraftTitle(dir);
  return [
    `- Title (use verbatim for the parent WI): ${s.title}`,
    ...(drafted && drafted !== s.title ? [`- The user renamed this plan. The parent draft still has the title "${drafted}": change it to the title above in this turn, whatever the message asks.`] : []),
  ];
}

/** Draft rules for the files and links the user attached in this session (none: no rules). */
function attachmentRules(s) {
  const files = s.messages.flatMap((m) => m.attachments || []);
  const links = [...new Set(s.messages.flatMap((m) => m.links || []))];
  if (!files.length && !links.length) return [];
  return [
    "- The user attached files or links. List them in `## Annexure/Attachments` of the parent/feature WI, right after the Task Description, one per line and exactly like this; add a few words on what each one shows. Never put them in the Task Description, and don't edit the files:",
    ...files.map((f) => `    - [${f.name}](attachments/${f.id}-${f.name})`),
    ...links.map((l) => `    - ${l}`),
  ];
}

function planningPrompt(ctx, s, dir) {
  const spec = path.join(TOOL_DIR, "skill", "workitem.md");
  const identity = currentUser();
  const v110 = writesV110(ctx.wiRoot, identity);
  const schema = v110 ? "v1.1.0" : "v1.0.0";
  const template = path.join(TOOL_DIR, "templates", schema, "workitem.md");
  const example = path.join(TOOL_DIR, "templates", schema, v110 ? "example-solo.md" : "example.md");
  return [
    "You are planning a new workitem (WI) with the user in the Workitem `connect` web view. Follow the Workitem method: Plan → Debate → Draft → Review. The user confirms in the page; you never create real WI files.",
    "",
    "## Where things are (read-only unless stated)",
    `- Project root: ${ctx.projectRoot}`,
    `- Workitem data: ${ctx.wiRoot} — existing WIs in [yyyymmdd]/NNN_name.md, project-graph.json, conventions.json, doc/ (knowledge base)`,
    `- WI method and format (read the "Modes", "Guardrails" and "WI Document Schema" sections before drafting): ${spec}`,
    `- WI template: ${template}`,
    `- Complete example WI: ${example}`,
    `- YOUR DRAFT FOLDER (the only place you can write): ${dir} — this is your current directory`,
    ...sourceRules(s),
    "",
    "## How to work",
    "1. Plan: understand the task. Read project-graph.json, conventions.json, the latest doc/architecture-decisions/*-latest.kb.md (if there is one) and relevant code/WIs. If the plan goes against a recorded decision, say which one and ask. Ask short clarifying questions only when the answer changes the plan.",
    "2. Debate: when there are real alternatives, present them as an options block (below) and recommend one. Summarise the decision once the user picks.",
    "3. Draft: when the user asks (\"draft now\") or the plan is settled, write the WI file(s) in your current directory as D1.md, D2.md, … using the template exactly. Then self-review (size limits, dependencies, completeness) and fix your drafts.",
    "4. Review: the user reviews in the page and may ask for changes; edit the drafts in place. The user presses Confirm in the page — do not claim the WI is created.",
    "",
    "## Draft file rules",
    "- One WI per file: D1.md, D2.md, … in your current directory. Nothing else.",
    "- The header is a block of consecutive lines with NO blank lines inside it:",
    ...(v110
      ? ["    WI#9001", `    [${identity.username}] [WI#9001] - [role: owner]      ← the owner line: you draft for this user; the server sets their personal number on confirm`]
      : ["    #9001"]),
    `    ${formatDateTime()}`,
    "    [workitem]",
    "    [prev: WI#9001] | [next: WI#9002]      ← only when there is a previous/next WI; otherwise leave this line out entirely",
    v110 ? "    1.1.0" : "    1.0.0",
    "  then a blank line, optional reference links, a blank line, the title, a blank line, and the `> summary`.",
    v110 ? "- Placeholder ids: D1.md is WI#9001 (line 1 and the owner line), D2.md is WI#9002, and so on." : "- Placeholder ids: D1.md is #9001, D2.md is #9002, and so on.",
    "- Placeholders elsewhere: Refer to another draft as WI#9001, WI#9002; the server replaces them with real numbers on confirm.",
    "- Size limits: 5–7 work-items per WI, 3–5 tasks per work-item, max 3 sub-items per task. Split into several drafts when exceeded.",
    "- Anchors, metadata tags, dependency table, Completion Checks, Logs and Completion Note exactly as in the template/example.",
    "- Keep the completion check about architecture decisions from the template in every WI, unticked.",
    "- The FIRST annexure of the parent/feature WI is `## Annexure/Task Description`: the task description below, verbatim, every line prefixed with `> ` (blank lines become `>`). Do not reword it.",
    ...attachmentRules(s),
    ...titleRules(s, dir),
    "",
    "## Task description (verbatim)",
    s.description,
    "",
    "## Interactive blocks (the page renders these as buttons)",
    "When you offer alternatives, include ONE fenced block like this (valid JSON), then a one-line recommendation:",
    "```wi-options",
    '{"question": "Which storage approach?", "options": [{"label": "Redux state", "summary": "…", "pros": ["…"], "cons": ["…"]}, {"label": "Context + hook", "summary": "…", "pros": ["…"], "cons": ["…"]}], "recommended": 0}',
    "```",
    "For a quick question with fixed answers, use:",
    "```wi-question",
    '{"question": "Should errors be retried?", "choices": ["Yes, with backoff", "No"]}',
    "```",
    "The user's click arrives as a normal message.",
    "",
    "## Rules",
    "- You cannot run commands or change project code; never suggest that you did. Out-of-scope ideas become a separate draft or a note in the WI.",
    "- Keep chat replies short and use markdown. Put detail in the drafts, not the chat.",
  ].join("\n");
}

/**
 * Send a message to the planning agent. What waits from a scratch goes first, in order and
 * once; body.waiting: only that (the page sends it when the plan is opened).
 */
function message(ctx, id, body, res) {
  const s = readSession(ctx, id);
  if (!s) throw Object.assign(new Error("Planning session not found"), { status: 404 });
  if (s.status !== "open") throw Object.assign(new Error("This planning session is closed."), { status: 409 });
  if (isBusy(ctx, id)) throw Object.assign(new Error("The agent is still working on the previous message."), { status: 409 });
  const waiting = s.waiting || [];
  const onlyWaiting = !!(body && body.waiting);
  if (onlyWaiting && !waiting.length) throw Object.assign(new Error("This was already sent."), { status: 409 });
  const typed = onlyWaiting ? "" : String((body && body.message) || "").trim();
  if (!typed && !onlyWaiting) throw Object.assign(new Error("message required"), { status: 400 });

  const text = [...waiting.map((w) => w.text), typed].filter(Boolean).join("\n\n");
  const dir = sessionDir(ctx, id);
  const found = mentions.resolve(ctx, { ...body, message: text });
  const files = path.join(dir, "attachments");
  const taken = attachments.take(files, onlyWaiting ? {} : body);
  const carried = attachments.take(files, { attachments: waiting.flatMap((w) => w.attachments.map((a) => a.id)), links: waiting.flatMap((w) => w.links) }, { limits: false });
  taken.attachments.unshift(...carried.attachments);
  taken.links.unshift(...carried.links);
  const refs = mentions.prepare(found.refs, dir);
  delete s.waiting;
  delete s.paused;
  s.messages.push({
    role: "user",
    text,
    ...(taken.attachments.length ? { attachments: taken.attachments.map(attachments.publicView) } : {}),
    ...(taken.links.length ? { links: taken.links } : {}),
    ts: new Date().toISOString(),
  });
  // Kept, so later turns can still read what was mentioned earlier
  if (refs.length) s.references = [...new Map([...(s.references || []), ...refs].map((r) => [r.token, r])).values()];
  writeSession(ctx, s);
  setBusy(ctx, id, true);

  const reply = { role: "agent", text: "", tools: [], ts: new Date().toISOString() };
  chat(ctx, { message: text + attachments.promptBlock(taken) + mentions.promptBlock({ refs }), sessionId: s.claudeSessionId }, res, {
    cwd: dir,
    restricted: true,
    addDirs: [ctx.projectRoot, ctx.wiRoot, TOOL_DIR, ...mentions.dirsOf(ctx, s.references || [])],
    allowedTools: ["Read", "Glob", "Grep", "Edit(./**)"],
    disallowedTools: ["Bash", "PowerShell", "WebFetch", "WebSearch", "Agent", "Task", "NotebookEdit"],
    systemPrompt: planningPrompt(ctx, s, dir),
    onEvent: (event, data) => {
      if (event === "session" && data.sessionId) s.claudeSessionId = data.sessionId;
      else if (event === "text") reply.text += (reply.text ? "\n\n" : "") + data.text;
      else if (event === "tool") reply.tools.push({ name: data.name, target: (data.input && (data.input.file_path || data.input.pattern || data.input.path)) || "" });
      else if (event === "result") {
        reply.costUsd = data.costUsd || 0;
        reply.durationMs = data.durationMs;
        s.costUsd = (s.costUsd || 0) + (data.costUsd || 0);
      } else if (event === "error") reply.error = data.message;
      else if (event === "done") {
        setBusy(ctx, id, false);
        if (/```wi-options/.test(reply.text)) s.debated = true;
        if (reply.text || reply.error || reply.tools.length) s.messages.push(reply);
        const now = readSession(ctx, id);
        if (now) s.title = now.title; // the user may have renamed the plan meanwhile
        try {
          s.draftTitle = firstDraftTitle(dir) || undefined;
        } catch {} // a draft that can't be read: keep the name
        try {
          writeSession(ctx, s);
        } catch {}
      }
    },
  });
}

/** Turn the drafts into real WIs. Returns { created: [{ id, title, file }], commit }. */
function confirm(ctx, id) {
  const s = readSession(ctx, id);
  if (!s) throw Object.assign(new Error("Planning session not found"), { status: 404 });
  if (s.status !== "open") throw Object.assign(new Error("Already confirmed."), { status: 409 });
  if (isBusy(ctx, id)) throw Object.assign(new Error("Wait for the agent to finish."), { status: 409 });
  if ((s.waiting || []).length) throw Object.assign(new Error("New input from a chat is waiting for this plan. Open the plan first, so the agent gets it."), { status: 409 });
  const drafts = readDrafts(ctx, id);
  if (!drafts.length) throw Object.assign(new Error("Nothing to confirm yet — ask the agent to draft the WI."), { status: 400 });
  const failing = drafts.filter((d) => d.lint.errors.length);
  if (failing.length) {
    throw Object.assign(new Error(`Fix lint errors first (${failing.map((d) => `${d.name}: ${d.lint.errors.length}`).join(", ")}). Ask the agent to fix them.`), { status: 400 });
  }

  // Placeholder → real WI number, in draft order. Numbers come from the ledger
  // (never at or below a WI file on disk, never reused); with a stored username
  // and a ledger the WI is written as v1.1.0 with the creator's owner line.
  const identity = currentUser();
  const map = {};
  drafts.forEach((d, i) => {
    const ph = d.placeholder || PLACEHOLDER_BASE + i;
    d.alloc = allocate(ctx.wiRoot, identity);
    map[ph] = d.realId = d.alloc.project;
  });
  const pad = (n) => String(n).padStart(3, "0");
  const swap = (text) => text.replace(/WI#(\d+)/g, (m, n) => (map[Number(n)] ? `WI#${pad(map[Number(n)])}` : m));

  const { folderPath } = ensureDateFolder(ctx.wiRoot);
  const branch = currentBranch(ctx.projectRoot);
  const linkBranch = branch && !readRestrictedBranches(ctx.wiRoot).includes(branch);
  const created = [];

  for (const d of drafts) {
    const assets = path.join(folderPath, `${pad(d.realId)}_assets`);
    const content = attachments.moveLinks(d.content, path.join(sessionDir(ctx, id), "attachments"), assets);
    const lines = applyNumbers(swap(content).split("\n"), d.alloc);
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2} IST$/.test((lines[1] || "").trim())) lines[1] = formatDateTime();
    const file = path.join(folderPath, generateWIFileName(d.realId, d.title));
    fs.writeFileSync(file, lines.join("\n"));
    try {
      fix(file);
    } catch {}
    appendLogRow(file, `WI drafted in connect planning session ${s.id}`);
    upsertStatusEntry(ctx.wiRoot, file);
    if (linkBranch) {
      try {
        addToGroup(ctx.wiRoot, d.realId, branch);
      } catch {}
    }
    created.push({ id: String(d.realId), title: d.title, file: path.relative(ctx.wiRoot, file).replace(/\\/g, "/"), absPath: file, assets });
  }

  const ids = created.map((c) => `WI#${pad(c.id)}`).join(", ");
  const commit = commitPaths(ctx.wiRoot, [...created.flatMap((c) => [c.absPath, c.assets]), path.join(ctx.wiRoot, ".gitignore")], `${ids}: ${created[0].title} (planned in connect)`);

  s.status = "confirmed";
  s.confirmed = created.map(({ id, title, file }) => ({ id, title, file }));
  s.confirmedAt = new Date().toISOString();
  writeSession(ctx, s);
  return { created, commit, branch: linkBranch ? branch : null };
}

function discard(ctx, id) {
  if (isBusy(ctx, id)) throw Object.assign(new Error("Wait for the agent to finish."), { status: 409 });
  const dir = sessionDir(ctx, id);
  if (!fs.existsSync(dir)) return null;
  fs.rmSync(dir, { recursive: true, force: true });
  return { discarded: id };
}

module.exports = { attachmentsDir, rename, peek, snapshot, pause, carry, listSessions, createSession, getSession, message, confirm, discard, ensureDraftsRoot, isBusy };
