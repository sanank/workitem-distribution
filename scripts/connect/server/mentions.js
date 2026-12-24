/**
 * connect — @ mentions of projects, workitems, docs, plans and scratches in agent messages
 *
 *   @WI#004  @doc:react  @plan:20261224-556b49   in the current project
 *   @project:<projId>                 a registered project
 *   @<projId>/WI#012  @<projId>/doc:react  @<projId>/plan:…   in another project
 *   @scratch:<id>  @scratch:<id>#t1   a saved chat, or one of its topics (scratch-mention.js)
 *
 * search() feeds the picker. When a message is sent, resolve() turns its tokens into file
 * paths; another project's .workitems/ (never its code) becomes readable for the agent.
 * The page renders the same grammar: keep TOKEN_RE and maskCode equal to
 * connect/client/lib/mentions.js (tests/mentions.test.js runs both).
 */

const path = require("path");
const { listWIs, lookupWI, readWIStatus } = require("../../utils/wi-utils");
const { listDocs } = require("../../commands/doc");
const { getProject, listRegisteredProjects } = require("../../utils/registry");
const { readJson, readSessions, sessionTitle } = require("./session-store");

const PER_GROUP = 20;
const PROJ = "[a-z0-9][a-z0-9-]{0,40}-[0-9a-f]{6}";
// After whitespace, "(" or at the start, so name@host is never a mention
const TOKEN_RE = new RegExp(`(?<=^|[\\s(])@(?:project:(${PROJ})|(?:(${PROJ})/)?(?:WI#(\\d+)|doc:(\\w(?:[\\w.-]*\\w)?)|plan:(\\d{8}-[0-9a-f]{6}))|scratch:(${PROJ})(?:#(t\\d+)|(?!#)))(?![\\w-])`, "g");

/** The text with code fences and code spans blanked out; positions stay the same. */
function maskCode(text) {
  const blank = (s) => s.replace(/[^\n]/g, "x");
  return text.replace(/^[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^[ \t]*\1[^\n]*$|$(?![\s\S]))/gm, blank).replace(/(`+)(?!`)[^\n]*?[^`\n]\1(?!`)/g, blank);
}

/** The mentions in a text: [{ token, index, project, wi, doc, plan, scratch, topic }]. */
function parse(text) {
  return [...maskCode(String(text)).matchAll(TOKEN_RE)].map((m) => ({ token: m[0], index: m.index, project: m[1] || m[2] || null, wi: m[3] || null, doc: m[4] || null, plan: m[5] || null, scratch: m[6] || null, topic: m[7] || null }));
}

// Loaded when needed: scratch.js itself needs this file
const scratches = () => require("./scratch-mention");

const pad = (n) => String(n).padStart(3, "0");
const plansDir = (p) => path.join(p.wiRoot, "drafts");
const available = (id) => {
  const p = getProject(id);
  return p && p.available ? p : null;
};

/**
 * What a message mentions. ctx: the current project (null in a Home chat). Also looks at
 * body.mentions, the tokens the user picked. Unknown ones are left out: they stay plain text.
 * Returns { refs: [{ token, title, path, project }], dirs: [other projects' .workitems/] }.
 * A scratch has no path yet: prepare() writes its copy once the message is accepted.
 */
function resolve(ctx, body) {
  const picked = body.mentions == null ? [] : body.mentions;
  if (!Array.isArray(picked)) throw Object.assign(new Error("mentions must be a list"), { status: 400 });
  const found = [body.message, ...picked].flatMap(parse);
  const refs = [];
  for (const t of new Map(found.map((x) => [x.token, x])).values()) {
    if (t.scratch) {
      const s = scratches().find(t.scratch, t.topic);
      if (s) refs.push({ token: t.token, title: nameOf(s), scratch: t.scratch, topic: t.topic });
      continue;
    }
    const p = !t.project || (ctx && t.project === ctx.id) ? ctx : available(t.project);
    if (!p) continue;
    let hit = null;
    if (t.wi) {
      const [file] = lookupWI(p.wiRoot, t.wi);
      if (file) hit = { title: readWIStatus(file).title || "", path: file };
    } else if (t.doc) {
      const d = listDocs(p.wiRoot).find((x) => x.slug === t.doc);
      if (d) hit = { title: d.meta.title || d.slug, path: d.latestFile };
    } else if (t.plan) {
      const dir = path.join(plansDir(p), t.plan);
      const s = readJson(path.join(dir, "session.json"));
      if (s) hit = { title: sessionTitle(s), path: dir, plan: true, wis: (s.confirmed || []).map((c) => path.join(p.wiRoot, c.file)) };
    } else hit = { title: p.name, path: p.wiRoot, root: p.projectRoot };
    if (hit) refs.push({ token: t.token, ...hit, project: p.id });
  }
  return { refs, dirs: dirsOf(ctx, refs) };
}

/** "Checkout ideas › login" */
const nameOf = (s) => (s.label ? `${s.title} › ${s.label}` : s.title);

/** The refs, ready for the prompt: mentioned scratches are copied into dir (where the agent runs) and kept. */
function prepare(refs, dir) {
  return refs.map((r) => (r.scratch ? { ...r, ...scratches().copyTo(dir, r.scratch, r.topic) } : r));
}

/** A text for others: mentioned scratches by name, because their ids mean nothing outside this machine. */
function nameScratches(text) {
  let out = "";
  let last = 0;
  for (const m of parse(text)) {
    const s = m.scratch && scratches().find(m.scratch, m.topic);
    if (!s) continue;
    out += `${text.slice(last, m.index)}"${nameOf(s)}"`;
    last = m.index + m.token.length;
  }
  return out + text.slice(last);
}

/** Today's names of one mentioned scratch or plan (complete form): { title, project }, or null when it is gone. */
function describe(token) {
  const [m] = parse(token);
  if (!m) return null;
  if (m.scratch) {
    const s = scratches().find(m.scratch, m.topic);
    return s && { title: nameOf(s), project: s.project && available(s.project) ? s.project : null };
  }
  const p = m.plan && m.project && available(m.project);
  const s = p && readJson(path.join(plansDir(p), m.plan, "session.json"));
  return s ? { title: sessionTitle(s), project: p.id } : null;
}

/** The .workitems/ folders of the other projects in refs that are (still) there. */
function dirsOf(ctx, refs) {
  const ids = [...new Set(refs.map((r) => r.project))].filter((id) => id && (!ctx || id !== ctx.id));
  return ids.map(available).filter(Boolean).map((p) => p.wiRoot);
}

/** Text for the end of the prompt, or "". */
function promptBlock({ refs }) {
  if (!refs.length) return "";
  const line = (r) => {
    if (r.scratch) return `- ${r.token} = the user's saved chat "${r.title}" → ${r.path} (${r.note}). It is private: never name or link this file or the token in a workitem`;
    if (r.plan && r.wis && r.wis.length) return `- ${r.token} = the plan "${r.title}", confirmed as ${r.wis.join(", ")} (its conversation: ${path.join(r.path, "session.json")})`;
    if (r.plan) return `- ${r.token} = the plan "${r.title}" → folder ${r.path} (session.json: description and conversation; D1.md, …: its drafts)`;
    if (r.root) return `- ${r.token} = project "${r.title}" → its workitems and docs: ${r.path} (project root: ${r.root})`;
    return `- ${r.token} "${r.title}" → ${r.path}`;
  };
  return `\n\nReferenced by the user (open them with the Read tool; of another project you can read only the .workitems folder, not its code):\n${refs.map(line).join("\n")}`;
}

/** Items matching q (case-insensitive); those with a key that starts with q first. */
function match(items, q, keysOf) {
  const rank = (i) => {
    const keys = keysOf(i).map((k) => String(k || "").toLowerCase());
    return keys.some((k) => k.startsWith(q)) ? 0 : keys.some((k) => k.includes(q)) ? 1 : 2;
  };
  return items
    .map((i) => [rank(i), i])
    .filter(([r]) => r < 2)
    .sort((a, b) => a[0] - b[0])
    .slice(0, PER_GROUP)
    .map(([, i]) => i);
}

/** The plans of a project: open ones first, then by last use. wis: the numbers of a confirmed one. */
const plansOf = (p) =>
  readSessions(plansDir(p))
    .sort((a, b) => (b.status === "open") - (a.status === "open") || String(b.updatedAt).localeCompare(String(a.updatedAt)))
    .map((s) => ({ id: s.id, title: sessionTitle(s), project: { id: p.id, name: p.name }, open: s.status === "open", wis: (s.confirmed || []).map((c) => c.id) }));
const openPlans = (p) => plansOf(p).filter((s) => s.open);

const matchPlans = (list, q) => match(list, q, (x) => [x.title, x.id, `plan:${x.id}`, x.project.name]);

/** After /plan: only open plans, of scope or of every project; those of the `first` projects (ids) lead. */
function searchPlans(query, scopeId, first = []) {
  const scope = scopeId ? available(scopeId) : null;
  const projects = scopeId ? [scope].filter(Boolean) : listRegisteredProjects().filter((p) => p.available).sort((a, b) => first.includes(b.id) - first.includes(a.id));
  return { scope: scope ? { id: scope.id, name: scope.name } : null, projects: [], workitems: [], docs: [], plans: matchPlans(projects.flatMap(openPlans), String(query || "").trim().toLowerCase()) };
}

/**
 * The picker's list: { scope, projects, workitems, docs, plans, scratches }. Without a scope: all
 * projects and scratches, plus the items of ctx. scope (a project id): the items of that project
 * only. attached: more projects (ids) whose plans are listed; self: the scratch that asks.
 */
function search(ctx, query, scopeId, { attached = [], self = null } = {}) {
  const q = String(query || "").trim().toLowerCase();
  const p = scopeId ? available(scopeId) : ctx;
  const projects = scopeId ? [] : listRegisteredProjects().map(({ id, name, available: ok }) => ({ id, name, available: ok }));
  const wis = p ? listWIs(p.wiRoot).filter((s) => !s.error) : [];
  const items = wis.map((s) => ({ id: String(s.id).replace(/\D/g, "").replace(/^0+(?=\d)/, ""), title: s.title, status: s.status })).sort((a, b) => b.id - a.id);
  const docs = p ? listDocs(p.wiRoot).map((d) => ({ slug: d.slug, title: d.meta.title || d.slug })) : [];
  const plans = scopeId ? [p] : [p, ...attached.filter((id) => !p || id !== p.id).map(available)];
  const chats = scopeId && !p ? [] : scratches().entries(p && p.id).filter((s) => s.id !== self && (!scopeId || s.projects.includes(p.id)));
  return {
    scope: scopeId && p ? { id: p.id, name: p.name } : null,
    projects: match(projects.sort((a, b) => b.available - a.available), q, (x) => [x.name, x.id, `project:${x.id}`]),
    workitems: match(items, q, (x) => [x.id, pad(x.id), `wi#${x.id}`, `wi#${pad(x.id)}`, x.title]),
    docs: match(docs, q, (x) => [x.slug, x.title, `doc:${x.slug}`]),
    plans: matchPlans(plans.filter(Boolean).flatMap(plansOf).sort((a, b) => b.open - a.open), q),
    scratches: match(chats, q, (x) => [x.label || x.title, x.title, `scratch:${x.id}${x.topic ? `#${x.topic}` : ""}`]).map(({ projects, ...s }) => s),
  };
}

module.exports = { parse, resolve, prepare, nameScratches, describe, dirsOf, promptBlock, search, searchPlans };
