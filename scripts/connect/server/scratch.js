/**
 * connect — scratches: saved chats
 *
 * Every chat on Home and on a project's "Ask the agent" page is a scratch. It lives on this
 * machine, never inside a project:
 *
 *   <workitem home>/scratchpads/<slug>-<6 hex>/
 *   ├── scratch.json     id, title, attached projects, current project, expiresAt (null = kept), agent session, cost, linked plans
 *   ├── messages.jsonl   one message per line, append-only; ids m1, m2, … (role "note": no id)
 *   ├── marks.json       the topics it is divided into (marks.js)
 *   ├── attachments/
 *   └── mentioned/       copies of other scratches it mentions (scratch-mention.js)
 *
 * A project is attached by writing from one of its pages or by mentioning @project:<id>. The
 * agent runs in the scratch's own folder, read-only, and can read the .workitems/ of every
 * attached project plus the code of the current one (the project of the page the message
 * was sent from). On Home there is no current project.
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { ensureHome, getProject, isValidProjectId } = require("../../utils/registry");
const { readIdentity } = require("../../utils/identity");
const { readJson, writeJsonAtomic, createLock, sessionTitle } = require("./session-store");
const { openStream, runAgent, projectGuide } = require("./chat");
const attachments = require("./attachments");
const mentions = require("./mentions");
const tool = require("./tool");
const marks = require("./marks");
const plan = require("./plan");
const { summarise } = require("./summary");

const DAY_MS = 24 * 3600 * 1000;
const KEEP_MS = 7 * DAY_MS;
const TITLE_CHARS = 60;
// What a new agent session gets of the chat so far
const CONTEXT = { messages: 20, chars: 30000 };
const NO_SESSION_RE = /No conversation found with session ID/i;

const KEPT_BY_MARKS = "This chat has named marks, so it is kept. Remove them first to stop keeping it.";

const lock = createLock();
const summarising = new Set(); // "<scratch>/<topic>" while its summary is written
const fail = (status, message) => Object.assign(new Error(message), { status });
const iso = (ms) => new Date(ms).toISOString();

// --- Folders and files ---

const root = () => path.join(ensureHome(), "scratchpads");
const metaFile = (dir) => path.join(dir, "scratch.json");
const messagesFile = (dir) => path.join(dir, "messages.jsonl");

/** The folder of a scratch. The id is checked before it becomes a path. */
function dirOf(id) {
  if (!isValidProjectId(id)) throw fail(404, "Chat not found"); // same shape: <slug>-<6 hex>
  return path.join(root(), id);
}

const read = (id) => readJson(metaFile(dirOf(id)));

function mustRead(id) {
  const s = read(id);
  if (!s) throw fail(404, "This chat no longer exists.");
  return s;
}

/** Change scratch.json: always from what is on disk, so a running turn and the page don't undo each other. */
function update(id, change) {
  const s = mustRead(id);
  change(s);
  writeJsonAtomic(metaFile(dirOf(id)), s);
  return s;
}

/** Every line of messages.jsonl that can be read; a half-written one is skipped. */
function readMessages(id) {
  let text;
  try {
    text = fs.readFileSync(messagesFile(dirOf(id)), "utf-8");
  } catch {
    return [];
  }
  return text.split("\n").flatMap((line) => {
    try {
      const m = JSON.parse(line);
      return m && typeof m === "object" ? [m] : [];
    } catch {
      return [];
    }
  });
}

/** Does the file end in the middle of a line (the process died while writing)? */
function endsMidLine(file) {
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const { size } = fs.fstatSync(fd);
    if (!size) return false;
    const last = Buffer.alloc(1);
    fs.readSync(fd, last, 0, 1, size - 1);
    return last[0] !== 10;
  } catch {
    return false;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/** Add a message at the end. Notes get no id: they are never counted. Returns the saved message. */
function append(id, message) {
  const file = messagesFile(dirOf(id));
  const last = Math.max(0, ...readMessages(id).map((m) => Number((/^m(\d+)$/.exec(m.id) || [])[1]) || 0));
  const saved = { ...(message.role === "note" ? {} : { id: `m${last + 1}` }), ...message, ts: new Date().toISOString() };
  fs.appendFileSync(file, `${endsMidLine(file) ? "\n" : ""}${JSON.stringify(saved)}\n`);
  return saved;
}

// --- Titles and ids ---

const oneLine = (text) => String(text || "").replace(/\s+/g, " ").trim();

/** At most n characters, cut at a word where possible. */
function shorten(text, n) {
  const chars = [...text];
  if (chars.length <= n) return text;
  const cut = chars.slice(0, n).join("");
  const word = cut.replace(/\s+\S*$/, "");
  return `${word.length > n / 2 ? word : cut}…`;
}

function newId(text) {
  const words = oneLine(text).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const slug = words.length > 32 ? words.slice(0, 33).replace(/-[^-]*$/, "").slice(0, 32) : words;
  let id;
  do id = `${slug || "chat"}-${crypto.randomBytes(3).toString("hex")}`;
  while (fs.existsSync(path.join(root(), id)));
  return id;
}

// --- Lifespan ---

const isBusy = (id) => lock.isBusy(dirOf(id));

function refuseBusy(id) {
  if (isBusy(id)) throw fail(409, "The agent is still working on the previous message.");
}

/** Delete expired scratches with their files; never one whose agent is working. Returns how many. */
function prune(now = Date.now()) {
  let n = 0;
  for (const id of ids()) {
    try {
      const dir = dirOf(id);
      const s = readJson(metaFile(dir));
      // Without scratch.json (creating it failed) only the folder's age is known. An unreadable one is left alone
      const over = s ? s.expiresAt && Date.parse(s.expiresAt) <= now : !fs.existsSync(metaFile(dir)) && fs.statSync(dir).mtimeMs + KEEP_MS <= now;
      if (!over || lock.isBusy(dir)) continue;
      fs.rmSync(dir, { recursive: true, force: true });
      n++;
    } catch {}
  }
  return n;
}

function ids() {
  try {
    return fs.readdirSync(root(), { withFileTypes: true }).filter((e) => e.isDirectory() && isValidProjectId(e.name)).map((e) => e.name);
  } catch {
    return [];
  }
}

// --- API ---

const projectView = (id) => {
  const p = getProject(id);
  return { id, name: p ? p.name : id, available: !!(p && p.available) };
};

/**
 * The linked plans, last used first. Everything but the link is read from the plan:
 * { project, id, title, parent, opened, state: "open" | "confirmed" | "discarded" | "unavailable", busy, wis }.
 * parent: /plan goes back to it; opened: this scratch was opened from it with /scratch.
 * With messages also brief, and topics: [{ id, has, fresh }], how many messages of each topic (and
 * of the open part, marks.REST) the plan has and hasn't.
 */
function plansView(s, messages) {
  const dir = dirOf(s.id);
  const v = messages && marks.view(dir, messages);
  const topics = v ? [...v.topics, { id: marks.REST, count: v.open.count }] : [];
  return [...(s.plans || [])]
    .sort((a, b) => String(b.lastUsedAt).localeCompare(String(a.lastUsedAt)))
    .map((link) => {
      const p = getProject(link.project);
      const there = !!(p && p.available);
      const own = there ? plan.peek(p, link.plan) : null;
      const source = own && (own.sources || []).find((x) => x.scratch === s.id);
      return {
        project: projectView(link.project),
        id: link.plan,
        title: own ? sessionTitle(own) : link.title,
        parent: !!link.parent,
        opened: !!link.opened,
        ...(messages && link.brief ? { brief: link.brief } : {}),
        state: !there ? "unavailable" : !own ? "discarded" : own.status === "open" ? "open" : "confirmed",
        busy: !!(own && own.busy),
        wis: ((own && own.confirmed) || []).map((c) => c.id),
        topics: topics.map((t) => {
          const fresh = marks.fresh(dir, messages, t.id, source).length;
          return { id: t.id, has: t.count - fresh, fresh };
        }),
      };
    });
}

const summary = (s, messages) => ({
  id: s.id,
  title: s.title,
  projects: s.projects.map(projectView),
  currentProject: s.currentProject,
  createdAt: s.createdAt,
  updatedAt: s.updatedAt,
  expiresAt: s.expiresAt,
  costUsd: s.costUsd || 0,
  busy: isBusy(s.id),
  topics: marks.names(dirOf(s.id)),
  plans: plansView(s, messages),
});

/** All scratches, or those with projId attached; last used first. One without a message is not listed. */
function list(projId) {
  prune();
  return ids()
    .map(read)
    .filter((s) => s && s.started && (!projId || s.projects.includes(projId)))
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
    .map((s) => summary(s));
}

/** { title, topics, currentProject } of a scratch, or null when it is gone. */
function brief(id) {
  const s = isValidProjectId(id) ? read(id) : null;
  return s && { title: s.title, topics: marks.names(dirOf(id)), currentProject: s.currentProject };
}

/** Every scratch with its topics, for the @ picker. Reads no plan. */
const index = () =>
  ids()
    .map(read)
    .filter((s) => s && s.started)
    .map(({ id, title, projects, expiresAt, updatedAt }) => ({ id, title, projects, expiresAt, updatedAt, topics: marks.names(dirOf(id)) }));

/** The scratches linked to a plan (their scratch.json), last used first. */
const linkedTo = (project, planId) =>
  ids()
    .map(read)
    .filter((s) => s && (s.plans || []).some((x) => x.project === project && x.plan === planId))
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));

/** Keep a scratch until it is deleted. */
const keep = (id) => mustRead(id).expiresAt && update(id, (s) => (s.expiresAt = null));

/**
 * ctx: the project of the page, or null on Home. text: the first message, for a readable id.
 * title: for one the server makes itself (/scratch in a plan); it is listed before its first message.
 */
function create(ctx, body, title = null) {
  const id = newId(title || (body && body.text));
  const now = Date.now();
  const user = readIdentity();
  fs.mkdirSync(dirOf(id), { recursive: true });
  writeJsonAtomic(metaFile(dirOf(id)), {
    id,
    title: title ? shorten(oneLine(title), 120) : null,
    started: !!title, // otherwise true from the first message on
    projects: ctx ? [ctx.id] : [],
    currentProject: ctx ? ctx.id : null,
    user: user ? user.username : "",
    createdAt: iso(now),
    updatedAt: iso(now),
    expiresAt: iso(now + KEEP_MS),
    claudeSessionId: null,
    costUsd: 0,
    plans: [],
  });
  return { id };
}

/** One scratch with its messages, or null. Opening it changes nothing. */
function get(id) {
  const s = read(id);
  if (!s) return null;
  const messages = readMessages(id);
  return { ...summary(s, messages), messages, marks: marksView(id, messages) };
}

/** body: { title } and/or { keep: true | false } */
function change(id, body) {
  const title = body && body.title !== undefined ? shorten(oneLine(body.title), 120) : null;
  if (title === "") throw fail(400, "The title can't be empty.");
  if (body && body.keep !== undefined && typeof body.keep !== "boolean") throw fail(400, "keep must be true or false");
  if (body && body.keep === false && marks.names(dirOf(id)).length) throw fail(409, KEPT_BY_MARKS);
  return summary(
    update(id, (s) => {
      if (title) s.title = title;
      if (body && body.keep === true) s.expiresAt = null;
      if (body && body.keep === false && s.expiresAt === null) s.expiresAt = iso(Date.now() + KEEP_MS);
    })
  );
}

function remove(id) {
  mustRead(id);
  refuseBusy(id);
  if ([...summarising].some((k) => k.startsWith(`${id}/`))) throw fail(409, "A summary of this chat is being written. Try again when it is done.");
  fs.rmSync(dirOf(id), { recursive: true, force: true });
  return { removed: id };
}

function attach(id, projId) {
  const p = getProject(projId);
  if (!p || !p.available) throw fail(400, "This project is not registered, or is no longer in its folder.");
  return summary(update(id, (s) => (s.projects = [...new Set([...s.projects, p.id])])));
}

/** Applies from the next message. The current project stays, unless its folder is gone. */
function detach(id, projId) {
  const s = mustRead(id);
  if (!s.projects.includes(projId)) return null;
  if ((s.plans || []).some((p) => p.project === projId)) throw fail(409, "A plan of this project is linked to this chat. Remove the link first (Topics, below the chat).");
  if (s.currentProject === projId && projectView(projId).available) throw fail(409, "This is the chat's current project. Write from another project's page first.");
  return summary(
    update(id, (x) => {
      x.projects = x.projects.filter((p) => p !== projId);
      if (x.currentProject === projId) x.currentProject = null;
    })
  );
}

function attachmentsDir(id) {
  mustRead(id);
  return path.join(dirOf(id), "attachments");
}

// --- Marks and topic summaries ---

function marksView(id, messages) {
  const v = marks.view(dirOf(id), messages);
  for (const t of v.topics) t.summarising = summarising.has(`${id}/${t.id}`);
  return v;
}

function marked(id) {
  const messages = readMessages(id);
  return { ...summary(mustRead(id), messages), marks: marksView(id, messages) };
}

/** Change the marks. edit(dir, messages) returns true when it made a named mark, which keeps the scratch. */
function editMarks(id, edit) {
  mustRead(id);
  if (isBusy(id)) throw fail(409, "The agent is still answering. Marks can be changed when it is done.");
  if (edit(dirOf(id), readMessages(id)) === true) update(id, (s) => (s.expiresAt = null));
  return marked(id);
}

const addMark = (id, body) => editMarks(id, (dir, messages) => marks.add(dir, messages, body || {}));
const changeMark = (id, line, body) => editMarks(id, (dir, messages) => marks.change(dir, messages, line, body || {}));
const removeMark = (id, line) => editMarks(id, (dir) => marks.remove(dir, line));
const renameTopic = (id, topic, body) => editMarks(id, (dir) => marks.rename(dir, topic, body && body.label));

/** One summary, by name: never twice at a time, and the scratch isn't deleted meanwhile. onText runs before that ends. */
async function runSummary(id, name, job, onText = () => {}) {
  mustRead(id);
  const key = `${id}/${name}`;
  if (summarising.has(key)) throw fail(409, "This summary is already being written.");
  summarising.add(key);
  try {
    const named = { ...job, messages: job.messages.map((m) => ({ ...m, text: mentions.nameScratches(m.text || "") })) };
    const text = await summarise(dirOf(id), named, (usd) => update(id, (s) => (s.costUsd = (s.costUsd || 0) + usd)));
    onText(text);
    return text;
  } finally {
    summarising.delete(key);
  }
}

/** Write or update a topic's summary. It goes on when the page is closed, and the chat can be used meanwhile. */
async function summariseTopic(id, topic) {
  mustRead(id);
  const dir = dirOf(id);
  const job = marks.summaryJob(dir, readMessages(id), topic);
  await runSummary(id, topic, job, (text) => marks.saveSummary(dir, topic, text, job.covers));
  return marked(id);
}

// --- Linked plans (scratch-plan.js) ---

/**
 * Remember a plan (its session.json). It keeps the scratch and attaches the plan's project.
 * more: parent (true: linked by the user), opened and brief (from /scratch), seen (plan.snapshot).
 */
function linkPlan(id, project, session, more = {}) {
  update(id, (s) => {
    const same = (x) => x.project === project && x.plan === session.id;
    const old = (s.plans || []).find(same);
    // The title is only shown when the plan is gone
    const seen = (old && old.seen) || more.seen; // linked again: its agent still has to hear the news
    const link = { parent: false, ...old, ...more, seen, project, plan: session.id, title: sessionTitle(session), lastUsedAt: iso(Date.now()) };
    s.plans = [...(s.plans || []).filter((x) => !same(x)), link];
    s.projects = [...new Set([...s.projects, project])];
    s.expiresAt = null;
  });
  return marked(id);
}

/** Forget a plan; the plan itself doesn't change. */
function unlinkPlan(id, project, planId) {
  const s = mustRead(id);
  if (!(s.plans || []).some((x) => x.project === project && x.plan === planId)) return null;
  update(id, (x) => (x.plans = x.plans.filter((l) => l.project !== project || l.plan !== planId)));
  return marked(id);
}

const planOf = (link) => {
  const p = getProject(link.project);
  return p && p.available ? p : null;
};

/** The parent plans that are still there: [{ link, project, session }]. */
const parentsOf = (s) =>
  (s.plans || []).flatMap((link) => {
    const project = link.parent && planOf(link);
    const session = project && plan.peek(project, link.plan);
    return session ? [{ link, project, session }] : [];
  });

/** What changed in the parent plans since this chat's agent last heard of them, or "". */
function planNews(parents) {
  const lines = parents.flatMap(({ link, project, session }) => {
    if (!link.seen) return [];
    const now = plan.snapshot(project, link.plan);
    const drafts = Object.keys({ ...link.seen.drafts, ...now.drafts }).filter((d) => link.seen.drafts[d] !== now.drafts[d]);
    const from = link.seen.messages + 1;
    const parts = [
      now.messages >= from ? `its conversation has new messages (${from === now.messages ? `number ${from}` : `numbers ${from} to ${now.messages}`} in "messages" of session.json)` : null,
      drafts.length ? `drafts were written or changed: ${drafts.map((d) => (now.drafts[d] ? d : `${d} (removed)`)).join(", ")}` : null,
      link.seen.open && !now.open ? "it was confirmed" : null,
    ].filter(Boolean);
    return parts.length ? [`- "${sessionTitle(session)}": ${parts.join("; ")}`] : [];
  });
  return lines.length ? `\n\nSince your last answer, plans linked to this chat went on:\n${lines.join("\n")}` : "";
}

/** The briefs of the plans it was opened from, for a new agent session. */
const briefBlock = (s) => (s.plans || []).filter((l) => l.brief).map((l) => `${l.brief}\n\n`).join("");

// --- Messages ---

/** One message for reading, with the names of its files. files: another list of names. */
function messageText(m, files = (m.attachments || []).map((a) => a.name)) {
  const head = `### ${m.id} · ${m.role === "user" ? "User" : "Agent"}${m.project ? ` · project ${m.project}` : ""}`;
  return [head, "", m.text || "(no text)", ...(files.length ? ["", `Attached: ${files.join(", ")}`] : [])].join("\n");
}

/** Short mentions of the current project's items in their complete form: @WI#012 → @<project>/WI#012. */
function complete(ctx, text) {
  if (!ctx) return text;
  let out = "";
  let last = 0;
  for (const m of mentions.parse(text)) {
    if (m.project || m.scratch || !mentions.resolve(ctx, { message: m.token }).refs.length) continue;
    out += `${text.slice(last, m.index)}@${ctx.id}/${m.token.slice(1)}`;
    last = m.index + m.token.length;
  }
  return out + text.slice(last);
}

/** What the agent is told in every turn. ctx: the current project or null; others: attached, readable projects; parents: parentsOf(). */
function systemPrompt(ctx, others, parents) {
  const list = others.map((p) => `- ${p.name} (${p.id}): ${p.wiRoot}`);
  return [
    ...(ctx
      ? [projectGuide(ctx)]
      : [
          "You are a general assistant in the workitem `connect` web view: help the user think something through. No project is open on this page, so you can't read any project's code.",
          tool.toolGuide(),
        ]),
    ...(list.length ? ["Other projects attached to this chat. You can read their workitem data (same layout as in .workitems/: [yyyymmdd]/NNN_name.md, status.json, doc/, …), not their code:", ...list] : []),
    ...(parents.length
      ? [
          "This chat is linked to these plans. The user thinks here and takes the result back to them; you can read them as they are now, never change them. In each folder: session.json (description, messages), D1.md, … (drafts), attachments/:",
          ...parents.map(({ link, project, session }) => `- "${sessionTitle(session)}": ${path.join(project.wiRoot, "drafts", link.plan)}`),
        ]
      : []),
    "Mentions such as @shop-api-0fe185/WI#012 name an item together with its project. Name the project when you cite an item of another one.",
    "This chat is saved. You are read-only: do not suggest you made changes. Keep answers short and use markdown.",
  ].join("\n");
}

/** The summaries that exist, for a new agent session. */
function summariesBlock(id, messages) {
  const topics = marks.view(dirOf(id), messages).topics.filter((t) => t.summary);
  if (!topics.length) return [];
  const texts = topics.map((t) => `## ${t.label}${t.summary.state === "current" ? "" : " (not up to date)"}\n${t.summary.text}`);
  return ["Summaries of its topics:", "<topic_summaries>", texts.join("\n\n").slice(0, CONTEXT.chars), "</topic_summaries>"];
}

/** The latest messages for a new agent session, or "" when there are none. */
function contextBlock(id, messages) {
  const picked = [];
  let size = 0;
  for (const m of messages.filter((x) => x.id && x.text).reverse()) {
    const text = `${m.role === "user" ? "User" : "You"}: ${m.text}`;
    if (picked.length >= CONTEXT.messages || size + text.length > CONTEXT.chars) {
      // One very long message: its end is better than nothing
      if (!picked.length) picked.push(`(shortened) ${text.slice(-CONTEXT.chars)}`);
      break;
    }
    picked.push(text);
    size += text.length;
  }
  if (!picked.length) return "";
  return [
    "This chat started in an earlier agent session that is no longer available.",
    ...summariesBlock(id, messages),
    "Its latest messages:",
    "<earlier_messages>",
    picked.reverse().join("\n\n"),
    "</earlier_messages>",
    `Anything earlier is in ${messagesFile(dirOf(id))} (one JSON message per line). Continue the chat with the new message:`,
    "",
    "",
  ].join("\n");
}

/**
 * Send a message and stream the answer. ctx: the project of the page it was sent from, or
 * null on Home. Events, besides those of chat.js: `saved` ({ message }, once for the user's
 * message and once for the answer) and `note` ({ message }; before the first `saved` it
 * belongs above the user's message).
 */
function message(ctx, id, body, res) {
  mustRead(id);
  refuseBusy(id);
  const typed = String((body && body.message) || "").trim();
  if (!typed) throw fail(400, "message required");

  // Everything that can be refused comes before the first change
  const text = complete(ctx, typed);
  const picked = body.mentions;
  const refs = mentions.resolve(ctx, { message: text, mentions: Array.isArray(picked) ? picked.map((t) => complete(ctx, String(t))) : picked });
  const dir = dirOf(id);
  const taken = attachments.take(path.join(dir, "attachments"), body);

  const earlier = readMessages(id);
  const before = mustRead(id);
  const parents = parentsOf(before);
  const news = planNews(parents);
  const seen = new Map(parents.map(({ link, project }) => [link.plan, plan.snapshot(project, link.plan)]));
  const ready = mentions.prepare(refs.refs, dir);
  lock.set(dir, true);
  let s;
  let saved;
  let moved = null; // the note about another current project, above the message
  const notes = [];
  try {
    if (before.started && before.currentProject !== (ctx ? ctx.id : null)) moved = append(id, { role: "note", text: ctx ? `Now in ${ctx.name}` : "Now on Home" });
    saved = append(id, {
      role: "user",
      project: ctx ? ctx.id : null,
      text,
      ...(taken.attachments.length ? { attachments: taken.attachments.map(attachments.publicView) } : {}),
      ...(taken.links.length ? { links: taken.links } : {}),
    });
    const mentioned = mentions.parse(text).filter((m) => m.project && !m.wi && !m.doc && !m.plan && projectView(m.project).available).map((m) => m.project);
    let gone;
    s = update(id, (x) => {
      x.started = true;
      if (!x.title) x.title = shorten(oneLine(typed), TITLE_CHARS);
      x.currentProject = ctx ? ctx.id : null;
      for (const l of x.plans || []) if (seen.has(l.plan)) l.seen = seen.get(l.plan);
      x.projects = [...new Set([...x.projects, ...(ctx ? [ctx.id] : []), ...mentioned])];
      x.updatedAt = saved.ts;
      if (x.expiresAt) x.expiresAt = iso(Date.parse(saved.ts) + KEEP_MS);
      // Say it once per project that went away
      const missing = x.projects.filter((p) => !projectView(p).available);
      gone = missing.filter((p) => !(x.missing || []).includes(p));
      x.missing = missing;
    });
    for (const p of gone) notes.push(append(id, { role: "note", text: `Project ${projectView(p).name} was moved or deleted, so the agent can't read it.` }));
  } catch (e) {
    lock.set(dir, false);
    throw e;
  }

  const others = s.projects.filter((p) => !ctx || p !== ctx.id).map(getProject).filter((p) => p && p.available);
  const dirs = [...(ctx ? [ctx.projectRoot, ctx.wiRoot] : tool.readDirs()), ...others.map((p) => p.wiRoot), ...refs.dirs];
  const opts = { cwd: dir, addDirs: [...new Set(dirs)], systemPrompt: systemPrompt(ctx, others, parents) };
  const prompt = text + attachments.promptBlock(taken) + mentions.promptBlock({ refs: ready }) + news;

  const send = openStream(res);
  if (moved) send("note", { message: moved });
  send("saved", { message: saved });
  for (const n of notes) send("note", { message: n });

  const reply = { role: "agent", project: ctx ? ctx.id : null, text: "", tools: [] };
  let agent = null;
  let stopped = false;
  let done = false;

  const finish = () => {
    done = true;
    try {
      if (stopped) reply.stopped = true;
      if (reply.text || reply.tools.length || reply.error || reply.stopped) {
        const m = append(id, reply);
        update(id, (x) => {
          x.costUsd = (x.costUsd || 0) + (reply.costUsd || 0);
          x.updatedAt = m.ts;
          if (x.expiresAt) x.expiresAt = iso(Date.parse(m.ts) + KEEP_MS);
        });
        send("saved", { message: m });
      }
    } catch (e) {
      send("error", { message: `The answer could not be saved: ${e.message}` });
    } finally {
      lock.set(dir, false);
    }
    send("done", {});
    res.end();
  };

  const run = (sessionId) => {
    let noSession = false;
    agent = runAgent(
      ctx,
      { message: (sessionId ? "" : briefBlock(s) + contextBlock(id, earlier)) + prompt, sessionId },
      opts,
      (event, data, raw) => {
        if (event === "session" && data.sessionId) {
          try {
            update(id, (x) => (x.claudeSessionId = data.sessionId));
          } catch {}
          return;
        }
        if (event === "text") reply.text += (reply.text ? "\n\n" : "") + data.text;
        else if (event === "tool") reply.tools.push({ name: data.name, target: (data.input && (data.input.file_path || data.input.pattern || data.input.path)) || "" });
        else if (event === "result") {
          const errors = ((raw && raw.errors) || []).join("\n");
          if (sessionId && data.isError && NO_SESSION_RE.test(errors)) return void (noSession = true);
          reply.costUsd = data.costUsd || 0;
          reply.durationMs = data.durationMs;
          delete data.sessionId; // the page doesn't need it
          if (data.isError && !reply.text) {
            reply.error = errors || "The agent reported an error.";
            return send("error", { message: reply.error });
          }
        } else if (event === "error") reply.error = data.message;
        send(event, data);
      },
      ({ code, finished, stderr }) => {
        if (stopped) return finish();
        // Its transcript is gone: once, and only when nothing was answered yet, go on in a new session
        if (sessionId && !reply.text && !reply.tools.length && (noSession || (code !== 0 && NO_SESSION_RE.test(stderr)))) {
          try {
            send("note", { message: append(id, { role: "note", text: "Continued in a new agent session" }) });
          } catch {}
          return run(null);
        }
        if (!finished && code !== 0 && !reply.error) {
          reply.error = (stderr || `claude exited with code ${code}`).trim().slice(0, 2000);
          send("error", { message: reply.error });
        }
        finish();
      }
    );
  };

  // The page was closed, or Stop was pressed: what was answered so far is kept
  res.on("close", () => {
    if (done) return;
    stopped = true;
    if (agent) agent.stop();
  });
  run(s.claudeSessionId);
}

module.exports = { KEEP_MS, dirOf, list, create, get, change, remove, attach, detach, attachmentsDir, addMark, changeMark, removeMark, renameTopic, summariseTopic, runSummary, brief, index, linkedTo, keep, messageText, linkPlan, unlinkPlan, message, append, readMessages, prune, isBusy };
