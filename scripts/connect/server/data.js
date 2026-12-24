/**
 * connect — data layer
 *
 * Read-only views over .workitems/ for the web client. Nothing here writes.
 */

const fs = require("fs");
const path = require("path");
const { listWIs, lookupWI, readWIStatus, readGroups, readMeta, readTodos } = require("../../utils/wi-utils");
const { listDocs, readDocMeta, readProjectDeps, staleness, readKb } = require("../../commands/doc");
const { parseStructure } = require("./wi-structure");

function readJson(p, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(p, "utf-8"));
  } catch {
    return fallback;
  }
}

function rel(wiRoot, p) {
  return path.relative(wiRoot, p).replace(/\\/g, "/");
}

/** "[prev: WI#041] | [next: WI#043]" → { prev: "041", next: "043" } */
function readChain(content) {
  const head = content.split("\n").slice(0, 8).join("\n");
  const prev = head.match(/prev:\s*WI#(\d+)/i);
  const next = head.match(/next:\s*WI#(\d+)/i);
  return { prev: prev ? prev[1] : null, next: next ? next[1] : null };
}

function normId(id) {
  return String(id || "").replace(/^#|^WI#/i, "").replace(/^0+(?=\d)/, "");
}

// --- Project ---

function project(ctx) {
  const graph = readJson(path.join(ctx.wiRoot, "project-graph.json"), {}) || {};
  const conventions = readJson(path.join(ctx.wiRoot, "conventions.json"), {}) || {};
  const meta = readMeta(ctx.wiRoot) || {};
  const todos = readTodos(ctx.wiRoot);
  const feedbackPath = path.join(ctx.wiRoot, "feedback.md");
  const feedback = fs.existsSync(feedbackPath) ? fs.readFileSync(feedbackPath, "utf-8") : "";

  return {
    root: ctx.projectRoot,
    wiRoot: ctx.wiRoot,
    project: graph.project || {},
    meta,
    counts: {
      modules: (graph.modules || []).length,
      dependencies: Object.keys(graph.dependencies || {}).length,
      todos: Object.values(todos).reduce((n, list) => n + (Array.isArray(list) ? list.length : 0), 0),
    },
    testing: graph.testing || {},
    layers: graph.layers || {},
    entryPoints: graph.entry_points || [],
    conventions,
    todos,
    feedback,
  };
}

// --- Workitems ---

function workitems(ctx) {
  const groups = readGroups(ctx.wiRoot) || {};
  const groupsOf = {};
  for (const [g, ids] of Object.entries(groups)) {
    for (const id of ids || []) (groupsOf[normId(id)] = groupsOf[normId(id)] || []).push(g);
  }

  return listWIs(ctx.wiRoot)
    .filter((s) => !s.error)
    .map((s) => {
      const content = fs.readFileSync(s.filePath, "utf-8");
      const st = parseStructure(content);
      const nextItem = st.items.find((i) => i.number === st.next);
      return {
        id: normId(s.id),
        title: s.title,
        type: s.type,
        datetime: s.datetime,
        status: s.status,
        progress: s.progress,
        groups: groupsOf[normId(s.id)] || [],
        ...readChain(content),
        nextTask: nextItem ? { number: nextItem.number, description: nextItem.description } : null,
        blocked: st.blocked,
        updated: fs.statSync(s.filePath).mtime.toISOString(),
        file: rel(ctx.wiRoot, s.filePath),
      };
    })
    .sort((a, b) => Number(b.id) - Number(a.id));
}

/**
 * The WI page's people extras: the change history from the ledger, and the
 * resume command for whoever is looking (the stored username): their own
 * personal number when they are on the WI, else the project number with --team.
 */
function peopleInfo(ctx, wid, people) {
  const { readLedger } = require("../../utils/ledger");
  const viewer = (require("../../utils/identity").readIdentity() || {}).username || null;
  const n = Number(wid);
  const history = readLedger(ctx.wiRoot)
    .events.filter((e) => Number(String(e.wi).replace(/\D/g, "")) === n)
    .map(({ event, user, personal, by, at }) => ({ event, user, personal, by, at }));
  const mine = viewer && people.find((p) => p.user === viewer);
  const pad = (x) => String(x).padStart(3, "0");
  // Solo files (no person lines) and no ledger: personal = project number, the plain form works
  const resumeCommand = mine ? `/workitem WI#${pad(Number(mine.number))}` : people.length ? `/workitem --team WI#${pad(n)}` : `/workitem WI#${pad(n)}`;
  return { history, viewer, resumeCommand };
}

/** The absolute path of a file in a WI's NNN_assets/ folder (confirmed plan attachments), or null. */
function workitemAsset(ctx, id, name) {
  const [file] = lookupWI(ctx.wiRoot, id);
  if (!file) return null;
  const dir = path.join(path.dirname(file), `${path.basename(file).match(/^\d+/)[0]}_assets`);
  // Only names the folder really lists, so the request can't point anywhere else
  return fs.existsSync(dir) && fs.readdirSync(dir).includes(name) ? path.join(dir, name) : null;
}

function workitem(ctx, id) {
  const matches = lookupWI(ctx.wiRoot, id);
  if (matches.length === 0) return null;
  const file = matches[0];
  const status = readWIStatus(file, { verbose: true });
  const content = fs.readFileSync(file, "utf-8");
  const wid = normId(status.id);
  const chain = readChain(content);
  const exists = (n) => !!n && lookupWI(ctx.wiRoot, normId(n)).length > 0;

  // Groups this WI belongs to
  const groups = Object.entries(readGroups(ctx.wiRoot) || {})
    .filter(([, ids]) => (ids || []).some((x) => normId(x) === wid))
    .map(([g]) => g);

  // Deferred TODOs recorded against this WI (todos.json keys look like "WI#004")
  const todos = Object.entries(readTodos(ctx.wiRoot) || {})
    .filter(([k]) => normId(k) === wid)
    .flatMap(([, list]) => (Array.isArray(list) ? list : []))
    .map((t) => ({ ...t, absPath: t.file ? path.resolve(ctx.projectRoot, t.file) : null }));

  return {
    ...status,
    id: wid,
    ...chain,
    prevExists: exists(chain.prev),
    nextExists: exists(chain.next),
    groups,
    todos,
    structure: parseStructure(content),
    ...peopleInfo(ctx, wid, status.people || []),
    updated: fs.statSync(file).mtime.toISOString(),
    file: rel(ctx.wiRoot, file),
    absPath: path.resolve(file),
    projectRoot: ctx.projectRoot,
    filePath: undefined,
    content,
  };
}

// --- Docs ---

/**
 * Which WIs mention a doc — by its slug, title or subject package name, as a
 * whole word (case-insensitive). Returns { slug: [{ id, title }] }.
 */
function docMentions(ctx, docsList) {
  const wis = listWIs(ctx.wiRoot)
    .filter((s) => !s.error)
    .map((s) => ({ id: normId(s.id), title: s.title, text: fs.readFileSync(s.filePath, "utf-8") }));
  const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const out = {};
  for (const d of docsList) {
    const terms = [...new Set([d.slug, d.meta.title, d.meta.subject && d.meta.subject.name].filter((t) => t && t.length >= 3).map((t) => t.toLowerCase()))];
    if (!terms.length) {
      out[d.slug] = [];
      continue;
    }
    const re = new RegExp(`(^|[^\\w@/-])(${terms.map(esc).join("|")})(?![\\w-])`, "i");
    out[d.slug] = wis.filter((w) => re.test(w.text)).map(({ id, title }) => ({ id, title }));
  }
  return out;
}

function docs(ctx) {
  const docMeta = readDocMeta(ctx.wiRoot);
  const deps = readProjectDeps(ctx.wiRoot, ctx.projectRoot);
  const all = listDocs(ctx.wiRoot);
  const mentions = docMentions(ctx, all);
  return {
    groups: docMeta.groups,
    docs: all.map((d) => ({
      slug: d.slug,
      title: d.meta.title || d.slug,
      kind: d.meta.kind || "other",
      groups: d.meta.groups || [],
      subject: d.meta.subject || null,
      latest: d.latest,
      versions: d.versions,
      updated: d.meta.updated || null,
      stale: staleness(d, docMeta, deps),
      sources: countSources(readKb(d.latestFile).content),
      mentionedIn: mentions[d.slug] || [],
    })),
  };
}

/** Rows in the doc's "## Sources" table. */
function countSources(content) {
  const m = String(content).replace(/\r\n/g, "\n").match(/^##\s+Sources\s*\n([\s\S]*?)(?=^##\s|$(?![\s\S]))/m);
  if (!m) return 0;
  const rows = m[1]
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.startsWith("|") && !/^\|\s*:?-{3,}/.test(l));
  return Math.max(0, rows.length - 1); // minus the header row
}

function doc(ctx, slug, version) {
  const d = listDocs(ctx.wiRoot).find((x) => x.slug === slug);
  if (!d) return null;
  const mentionedIn = docMentions(ctx, [d])[d.slug] || [];
  const v = version && d.versions.includes(version) ? version : d.latest;
  const f = d.files.find((x) => x.version === v);
  const absPath = path.join(d.dir, f.file);
  const { content, meta } = readKb(absPath);
  return { slug: d.slug, version: v, latest: d.latest, versions: d.versions, meta: meta || d.meta, content, absPath, projectRoot: ctx.projectRoot, sources: countSources(content), mentionedIn };
}

// --- Search ---

/** Markdown → readable text for matching and snippets (drops anchors, kb-meta, markup). */
function plainText(md) {
  return String(md)
    .replace(/```json kb-meta[\s\S]*?```/g, " ")
    .replace(/<a id="[\w-]+"><\/a>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/^\s*#{1,6}\s+/gm, "")
    .replace(/^\s*[-*+]\s+\[[ xX]\]\s*/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/^\s*\|?\s*:?-{3,}.*$/gm, "")
    .replace(/[`*|]/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
}

function search(ctx, q) {
  const query = String(q || "").trim().toLowerCase();
  if (query.length < 2) return [];
  const terms = query.split(/\s+/);
  const results = [];

  const scan = (kind, ref, title, raw) => {
    const content = plainText(raw);
    const lower = content.toLowerCase();
    if (!terms.every((t) => lower.includes(t))) return;
    let score = 0;
    for (const t of terms) {
      score += lower.split(t).length - 1;
      if (title.toLowerCase().includes(t)) score += 10;
    }
    const at = lower.indexOf(terms[0]);
    const start = Math.max(0, at - 80);
    const snippet = (start > 0 ? "…" : "") + content.slice(start, at + 160).replace(/\s+/g, " ").trim() + "…";
    results.push({ kind, ref, title, snippet, score });
  };

  for (const s of listWIs(ctx.wiRoot)) {
    if (s.error) continue;
    scan("workitem", normId(s.id), `WI#${normId(s.id)} ${s.title || ""}`, fs.readFileSync(s.filePath, "utf-8"));
  }
  for (const d of listDocs(ctx.wiRoot)) {
    scan("doc", d.slug, d.meta.title || d.slug, fs.readFileSync(d.latestFile, "utf-8"));
  }
  return results.sort((a, b) => b.score - a.score).slice(0, 50);
}

// --- Graph ---

/** Module graph (project-graph.json) + WI execution chain (prev/next). */
function graph(ctx) {
  const g = readJson(path.join(ctx.wiRoot, "project-graph.json"), {}) || {};
  const modules = (g.modules || []).map((m) => ({
    id: m.name,
    purpose: m.purpose || "",
    layer: m.layer || null,
    files: (m.key_files || []).length,
    dependsOn: m.depends_on || [],
  }));
  const names = new Set(modules.map((m) => m.id));
  const moduleEdges = [];
  for (const m of modules) for (const d of m.dependsOn) if (names.has(d)) moduleEdges.push({ from: m.id, to: d });

  const wis = workitems(ctx);
  const ids = new Set(wis.map((w) => w.id));
  const chainEdges = [];
  for (const w of wis) {
    if (w.next && normId(w.next) !== w.id && ids.has(normId(w.next))) chainEdges.push({ from: w.id, to: normId(w.next) });
  }

  return {
    modules,
    moduleEdges,
    dependencies: g.dependencies || {},
    workitems: wis.map((w) => ({ id: w.id, title: w.title, status: w.status })),
    chainEdges,
  };
}

module.exports = { project, workitems, workitem, workitemAsset, docs, doc, search, graph };
