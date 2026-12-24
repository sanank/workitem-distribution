/**
 * connect — @ mentions of projects, workitems and docs in agent messages
 *
 *   @WI#004  @doc:react               in the current project
 *   @project:<projId>                 a registered project
 *   @<projId>/WI#012  @<projId>/doc:react   in another project
 *
 * search() feeds the picker. When a message is sent, resolve() turns its tokens into file
 * paths; another project's .workitems/ (never its code) becomes readable for the agent.
 * The page renders the same grammar: keep TOKEN_RE and maskCode equal to
 * connect/client/lib/mentions.js (tests/mentions.test.js runs both).
 */

const { listWIs, lookupWI, readWIStatus } = require("../../utils/wi-utils");
const { listDocs } = require("../../commands/doc");
const { getProject, listRegisteredProjects } = require("../../utils/registry");

const PER_GROUP = 20;
const PROJ = "[a-z0-9][a-z0-9-]{0,40}-[0-9a-f]{6}";
// After whitespace, "(" or at the start, so name@host is never a mention
const TOKEN_RE = new RegExp(`(?<=^|[\\s(])@(?:project:(${PROJ})|(?:(${PROJ})/)?(?:WI#(\\d+)|doc:(\\w(?:[\\w.-]*\\w)?)))(?![\\w-])`, "g");

/** The text with code fences and code spans blanked out; positions stay the same. */
function maskCode(text) {
  const blank = (s) => s.replace(/[^\n]/g, "x");
  return text.replace(/^[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^[ \t]*\1[^\n]*$|$(?![\s\S]))/gm, blank).replace(/(`+)(?!`)[^\n]*?[^`\n]\1(?!`)/g, blank);
}

/** The mentions in a text: [{ token, index, project, wi, doc }]. */
function parse(text) {
  return [...maskCode(String(text)).matchAll(TOKEN_RE)].map((m) => ({ token: m[0], index: m.index, project: m[1] || m[2] || null, wi: m[3] || null, doc: m[4] || null }));
}

const pad = (n) => String(n).padStart(3, "0");
const available = (id) => {
  const p = getProject(id);
  return p && p.available ? p : null;
};

/**
 * What a message mentions. ctx: the current project (null in the tool chat). Also looks at
 * body.mentions, the tokens the user picked. Unknown ones are left out: they stay plain text.
 * Returns { refs: [{ token, title, path, project }], dirs: [other projects' .workitems/] }.
 */
function resolve(ctx, body) {
  const picked = body.mentions == null ? [] : body.mentions;
  if (!Array.isArray(picked)) throw Object.assign(new Error("mentions must be a list"), { status: 400 });
  const found = [body.message, ...picked].flatMap(parse);
  const refs = [];
  for (const t of new Map(found.map((x) => [x.token, x])).values()) {
    const p = !t.project || (ctx && t.project === ctx.id) ? ctx : available(t.project);
    if (!p) continue;
    let hit = null;
    if (t.wi) {
      const [file] = lookupWI(p.wiRoot, t.wi);
      if (file) hit = { title: readWIStatus(file).title || "", path: file };
    } else if (t.doc) {
      const d = listDocs(p.wiRoot).find((x) => x.slug === t.doc);
      if (d) hit = { title: d.meta.title || d.slug, path: d.latestFile };
    } else hit = { title: p.name, path: p.wiRoot, root: p.projectRoot };
    if (hit) refs.push({ token: t.token, ...hit, project: p.id });
  }
  return { refs, dirs: dirsOf(ctx, refs) };
}

/** The .workitems/ folders of the other projects in refs that are (still) there. */
function dirsOf(ctx, refs) {
  const ids = [...new Set(refs.map((r) => r.project))].filter((id) => !ctx || id !== ctx.id);
  return ids.map(available).filter(Boolean).map((p) => p.wiRoot);
}

/** Text for the end of the prompt, or "". */
function promptBlock({ refs }) {
  if (!refs.length) return "";
  const line = (r) => (r.root ? `- ${r.token} = project "${r.title}" → its workitems and docs: ${r.path} (project root: ${r.root})` : `- ${r.token} "${r.title}" → ${r.path}`);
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

/**
 * The picker's list: { scope, projects, workitems, docs }. Without a scope: all projects, plus
 * the WIs and docs of ctx. scope (a project id): the WIs and docs of that project only.
 */
function search(ctx, query, scopeId) {
  const q = String(query || "").trim().toLowerCase();
  const p = scopeId ? available(scopeId) : ctx;
  const projects = scopeId ? [] : listRegisteredProjects().map(({ id, name, available: ok }) => ({ id, name, available: ok }));
  const wis = p ? listWIs(p.wiRoot).filter((s) => !s.error) : [];
  const items = wis.map((s) => ({ id: String(s.id).replace(/\D/g, "").replace(/^0+(?=\d)/, ""), title: s.title, status: s.status })).sort((a, b) => b.id - a.id);
  const docs = p ? listDocs(p.wiRoot).map((d) => ({ slug: d.slug, title: d.meta.title || d.slug })) : [];
  return {
    scope: scopeId && p ? { id: p.id, name: p.name } : null,
    projects: match(projects.sort((a, b) => b.available - a.available), q, (x) => [x.name, x.id, `project:${x.id}`]),
    workitems: match(items, q, (x) => [x.id, pad(x.id), `wi#${x.id}`, `wi#${pad(x.id)}`, x.title]),
    docs: match(docs, q, (x) => [x.slug, x.title, `doc:${x.slug}`]),
  };
}

module.exports = { parse, resolve, dirsOf, promptBlock, search };
