/**
 * /workitem --doc Handler v1.0.0
 *
 * Project knowledge base (KB). The agent researches a subject from current
 * sources (not pre-trained memory) and records what it learned as a KB module.
 * This module only handles storage, versioning, grouping and selection; the
 * research and writing is done by the agent (see skill/workitem.md → Knowledge Base).
 *
 * Layout (under the project's WI root):
 *   doc/
 *   ├── meta.json                 # { schema, staleAfterDays, groups: { <name>: { description, createdAt } } }
 *   ├── index.json                # generated — one entry per doc (for listing, search, `connect`)
 *   └── <slug>/
 *       ├── 0.0.1.kb.md           # older draft (kept for comparison)
 *       └── 0.0.2-latest.kb.md    # latest draft — exactly one file carries "-latest"
 *
 * Every KB file starts with a fenced ```json kb-meta block (slug, title, kind,
 * groups, version, created, updated, subject, basedOn).
 *
 * Usage (via cli.js):
 *   workitem --doc                                   List docs, stale docs, undocumented dependencies
 *   workitem --doc <name> [--kind <k>] [--title "<t>"]   Create a doc (draft 0.0.1)
 *   workitem --doc --group <name> [--describe "<d>"] Define/update a group
 *   workitem --doc --group <name> <slug...>          Tag docs with a group
 *   workitem --doc --revise                          Print the revise option list
 *   workitem --doc --revise <selector...> [--bump patch|minor|major]   Create next drafts
 *   workitem --doc --diff <slug> [from] [to]         Compare two drafts (default: previous vs latest)
 */

const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");
const { formatDateTime } = require("../utils/wi-utils");

const SCHEMA_VERSION = "1.0.0";
const DEFAULT_STALE_DAYS = 90;
const TEMPLATE_PATH = path.join(__dirname, "..", "templates", "v1.0.0", "kb.md");

// The one doc every project should have: its architecture decisions (own template, kind project-rule)
const DECISIONS_SLUG = "architecture-decisions";
const DECISIONS_TEMPLATE_PATH = path.join(__dirname, "..", "templates", "v1.0.0", "kb-decisions.md");
const templatePath = (slug) => (slug === DECISIONS_SLUG ? DECISIONS_TEMPLATE_PATH : TEMPLATE_PATH);

const KINDS = [
  "library",
  "framework",
  "service-internal",
  "service-external",
  "business-case",
  "case-study",
  "project-rule",
  "other",
];

// Plural / short forms accepted as revise selectors → kinds they cover
const KIND_ALIASES = {
  libraries: ["library"],
  library: ["library"],
  frameworks: ["framework"],
  framework: ["framework"],
  services: ["service-internal", "service-external"],
  "internal-services": ["service-internal"],
  "external-services": ["service-external"],
  "business-cases": ["business-case"],
  "case-studies": ["case-study"],
  rules: ["project-rule"],
  "project-rules": ["project-rule"],
};

const FILE_RE = /^(\d+)\.(\d+)\.(\d+)(-latest)?\.kb\.md$/;
const META_RE = /```json kb-meta\r?\n([\s\S]*?)\r?\n```/;

// --- Paths and small helpers ---

function docRoot(wiRoot) {
  return path.join(wiRoot, "doc");
}

function readJson(p, fallback) {
  try {
    return JSON.parse(fs.readFileSync(p, "utf-8"));
  } catch {
    return fallback;
  }
}

function writeJson(p, data) {
  fs.writeFileSync(p, JSON.stringify(data, null, 2) + "\n");
}

function toSlug(name) {
  return String(name || "")
    .toLowerCase()
    .replace(/^@/, "")
    .replace(/[\/\\\s_]+/g, "-")
    .replace(/[^a-z0-9.-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "");
}

function parseVersion(v) {
  const m = String(v || "").match(/^(\d+)\.(\d+)\.(\d+)$/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function compareVersions(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}

function bumpVersion(v, level = "patch") {
  const [maj, min, pat] = parseVersion(v);
  if (level === "major") return `${maj + 1}.0.0`;
  if (level === "minor") return `${maj}.${min + 1}.0`;
  return `${maj}.${min}.${pat + 1}`;
}

/** "2026-11-16 10:30 IST" → Date (null if unparseable) */
function parseIstDate(s) {
  const m = String(s || "").match(/^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}))?/);
  if (!m) return null;
  const utc = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0));
  return new Date(utc - 5.5 * 60 * 60 * 1000);
}

// --- doc/meta.json ---

function ensureDocRoot(wiRoot) {
  const root = docRoot(wiRoot);
  if (!fs.existsSync(root)) fs.mkdirSync(root, { recursive: true });
  const metaPath = path.join(root, "meta.json");
  if (!fs.existsSync(metaPath)) {
    writeJson(metaPath, { schema: SCHEMA_VERSION, staleAfterDays: DEFAULT_STALE_DAYS, groups: {} });
  }
  return root;
}

function readDocMeta(wiRoot) {
  const meta = readJson(path.join(docRoot(wiRoot), "meta.json"), null) || {};
  meta.schema = meta.schema || SCHEMA_VERSION;
  meta.staleAfterDays = meta.staleAfterDays || DEFAULT_STALE_DAYS;
  meta.groups = meta.groups || {};
  return meta;
}

function writeDocMeta(wiRoot, meta) {
  ensureDocRoot(wiRoot);
  writeJson(path.join(docRoot(wiRoot), "meta.json"), meta);
}

// --- KB file parsing ---

function readKb(filePath) {
  const content = fs.readFileSync(filePath, "utf-8");
  const m = content.match(META_RE);
  let meta = null;
  if (m) {
    try {
      meta = JSON.parse(m[1]);
    } catch {
      meta = null;
    }
  }
  return { content, meta };
}

function writeKbMeta(filePath, meta) {
  const { content } = readKb(filePath);
  const block = "```json kb-meta\n" + JSON.stringify(meta, null, 2) + "\n```";
  const next = META_RE.test(content) ? content.replace(META_RE, () => block) : `${block}\n\n${content}`;
  fs.writeFileSync(filePath, next);
}

/** Problems that make a KB file fall short of the minimum template. */
function validateKb(filePath) {
  const { content, meta } = readKb(filePath);
  const problems = [];
  if (!meta) problems.push("missing or unparseable kb-meta block");
  else {
    for (const k of ["slug", "title", "kind", "version", "updated"]) {
      if (!meta[k]) problems.push(`kb-meta.${k} missing`);
    }
  }
  if (!/^##\s+Sources\s*$/m.test(content)) problems.push("## Sources section missing");
  if (!/^##\s+Knowledge\s*$/m.test(content)) problems.push("## Knowledge section missing");
  return problems;
}

// --- Listing ---

/** One entry per doc folder: { slug, dir, versions[], latest, latestFile, meta } */
function listDocs(wiRoot) {
  const root = docRoot(wiRoot);
  if (!fs.existsSync(root)) return [];

  const docs = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(root, entry.name);
    const files = fs
      .readdirSync(dir)
      .map((f) => ({ f, m: f.match(FILE_RE) }))
      .filter((x) => x.m)
      .map((x) => ({ file: x.f, version: `${x.m[1]}.${x.m[2]}.${x.m[3]}`, latest: !!x.m[4] }));
    if (files.length === 0) continue;

    files.sort((a, b) => compareVersions(a.version, b.version));
    // Marked "-latest" wins; otherwise the highest version.
    const latest = files.find((x) => x.latest) || files[files.length - 1];
    const latestFile = path.join(dir, latest.file);
    const { meta } = readKb(latestFile);

    docs.push({
      slug: entry.name,
      dir,
      versions: files.map((x) => x.version),
      files,
      latest: latest.version,
      latestFile,
      meta: meta || {},
    });
  }
  return docs.sort((a, b) => a.slug.localeCompare(b.slug));
}

function findDoc(wiRoot, nameOrSlug) {
  const slug = toSlug(nameOrSlug);
  return listDocs(wiRoot).find((d) => d.slug === slug) || null;
}

// --- Project dependency versions (for staleness / "dependencies" selector) ---

function readProjectDeps(wiRoot, projectRoot) {
  const deps = {};

  // From the project graph (names only, any ecosystem the scanner supports)
  const graph = readJson(path.join(wiRoot, "project-graph.json"), {}) || {};
  for (const name of Object.keys(graph.dependencies || {})) deps[name] = null;

  // From package.json + node_modules (versions)
  if (projectRoot) {
    const pkg = readJson(path.join(projectRoot, "package.json"), null);
    if (pkg) {
      const all = { ...(pkg.peerDependencies || {}), ...(pkg.devDependencies || {}), ...(pkg.dependencies || {}) };
      for (const [name, range] of Object.entries(all)) {
        if (name.startsWith("@types/")) continue;
        const installed = readJson(path.join(projectRoot, "node_modules", name, "package.json"), null);
        const v = (installed && installed.version) || String(range).replace(/^[^\d]*/, "");
        deps[name] = parseVersion(v) ? v : deps[name] || null;
      }
    }
  }
  return deps;
}

function majorMinor(v) {
  const p = parseVersion(String(v || "").replace(/^[^\d]*/, ""));
  return p ? `${p[0]}.${p[1]}` : null;
}

/** Reasons a doc should be revised (empty = fresh). */
function staleness(doc, docMeta, projectDeps) {
  const reasons = [];
  const updated = parseIstDate(doc.meta.updated);
  if (updated) {
    const days = Math.floor((Date.now() - updated.getTime()) / 86400000);
    if (days > docMeta.staleAfterDays) reasons.push(`${days}d since update`);
  }
  const subject = doc.meta.subject || {};
  if (subject.name && subject.version && projectDeps[subject.name]) {
    const doced = majorMinor(subject.version);
    const used = majorMinor(projectDeps[subject.name]);
    if (doced && used && doced !== used) reasons.push(`project uses ${projectDeps[subject.name]}, doc covers ${subject.version}`);
  }
  return reasons;
}

// --- Index (generated) ---

function rebuildIndex(wiRoot) {
  ensureDocRoot(wiRoot);
  const docs = {};
  for (const d of listDocs(wiRoot)) {
    docs[d.slug] = {
      title: d.meta.title || d.slug,
      kind: d.meta.kind || "other",
      groups: d.meta.groups || [],
      subject: d.meta.subject || null,
      latest: d.latest,
      versions: d.versions,
      updated: d.meta.updated || null,
      path: path.relative(wiRoot, d.latestFile).replace(/\\/g, "/"),
    };
  }
  const index = { generatedAt: formatDateTime(), docs };
  writeJson(path.join(docRoot(wiRoot), "index.json"), index);
  return index;
}

function autoCommit(wiRoot, message) {
  try {
    const { commitAuxFiles } = require("./commit");
    commitAuxFiles(wiRoot, message);
  } catch {}
}

// --- Create ---

function createDoc(wiRoot, name, opts = {}) {
  const slug = toSlug(name);
  if (!slug) {
    console.log("Error: doc name must contain letters or digits.");
    process.exit(1);
  }
  const decisions = slug === DECISIONS_SLUG;
  const kind = opts.kind || (decisions ? "project-rule" : "library");
  if (!KINDS.includes(kind)) {
    console.log(`Error: unknown kind '${kind}'. Kinds: ${KINDS.join(", ")}`);
    process.exit(1);
  }

  ensureDocRoot(wiRoot);
  const existing = findDoc(wiRoot, slug);
  if (existing) {
    console.log(`Doc '${slug}' already exists (latest ${existing.latest}).`);
    console.log(`File: ${existing.latestFile}`);
    console.log(`\nTo revise it: workitem --doc --revise ${slug}`);
    return { created: false, doc: existing };
  }

  const docMeta = readDocMeta(wiRoot);
  const groups = (opts.groups || []).filter(Boolean);
  for (const g of groups) {
    if (!docMeta.groups[g]) docMeta.groups[g] = { description: "", createdAt: formatDateTime() };
  }
  if (groups.length) writeDocMeta(wiRoot, docMeta);

  const now = formatDateTime();
  const version = "0.0.1";
  const isPackage = ["library", "framework"].includes(kind);
  const meta = {
    slug,
    title: opts.title || (decisions ? "Architecture decisions" : name),
    kind,
    groups,
    version,
    created: now,
    updated: now,
    subject: isPackage ? { name, version: null } : null,
    basedOn: null,
  };

  const template = fs.readFileSync(templatePath(slug), "utf-8");
  const content = template
    .replace("{{title}}", meta.title)
    .replace("{{meta}}", JSON.stringify(meta, null, 2))
    .replace("{{summary}}", "_One-paragraph summary — fill after research._")
    .replace("{{version}}", version)
    .replace("{{date}}", now.slice(0, 10));

  const dir = path.join(docRoot(wiRoot), slug);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${version}-latest.kb.md`);
  fs.writeFileSync(file, content);
  rebuildIndex(wiRoot);
  autoCommit(wiRoot, `auto: doc ${slug} ${version} scaffold`);

  console.log(`Created doc '${slug}' [${kind}] draft ${version}`);
  console.log(`File: ${file}`);
  console.log(
    decisions
      ? "\nNext: one row per decision, from the workitems' debate logs and the code. A reason that isn't written down is \"unknown\"."
      : "\nNext: research from current sources, then fill Sources, Knowledge, Project Usage, Pitfalls."
  );
  return { created: true, slug, file };
}

// --- Groups ---

function defineGroup(wiRoot, name, description) {
  const docMeta = readDocMeta(wiRoot);
  const existing = docMeta.groups[name];
  docMeta.groups[name] = {
    description: description != null ? description : (existing && existing.description) || "",
    createdAt: (existing && existing.createdAt) || formatDateTime(),
  };
  writeDocMeta(wiRoot, docMeta);
  console.log(`${existing ? "Updated" : "Created"} doc group '${name}'${docMeta.groups[name].description ? ` — ${docMeta.groups[name].description}` : ""}`);
}

function tagDocs(wiRoot, groupName, names, description) {
  defineGroup(wiRoot, groupName, description);
  const missing = [];
  for (const n of names) {
    const doc = findDoc(wiRoot, n);
    if (!doc) {
      missing.push(n);
      continue;
    }
    const meta = { ...doc.meta };
    meta.groups = Array.from(new Set([...(meta.groups || []), groupName]));
    writeKbMeta(doc.latestFile, meta);
    console.log(`  ${doc.slug} -> group '${groupName}'`);
  }
  rebuildIndex(wiRoot);
  autoCommit(wiRoot, `auto: doc group ${groupName}`);
  if (missing.length) {
    console.log(`\nNot found: ${missing.join(", ")}`);
    process.exitCode = 1;
  }
}

function handleGroup(wiRoot, groupName, names, description) {
  if (!groupName || groupName.startsWith("-")) {
    console.log('Usage: workitem --doc --group <name> [--describe "<definition>"] [<slug>...]');
    process.exit(1);
  }
  if (names.length === 0) {
    defineGroup(wiRoot, groupName, description);
    rebuildIndex(wiRoot);
    autoCommit(wiRoot, `auto: doc group ${groupName}`);
    return;
  }
  tagDocs(wiRoot, groupName, names, description);
}

// --- Selection (for --revise) ---

function reviseOptions(wiRoot, projectRoot) {
  const docs = listDocs(wiRoot);
  const docMeta = readDocMeta(wiRoot);
  const deps = readProjectDeps(wiRoot, projectRoot);

  const opts = [{ selector: "all", count: docs.length, label: "Every doc" }];
  const stale = docs.filter((d) => staleness(d, docMeta, deps).length > 0);
  opts.push({ selector: "stale", count: stale.length, label: "Docs flagged stale (age or version drift)" });
  const depDocs = docs.filter((d) => d.meta.subject && d.meta.subject.name in deps);
  opts.push({ selector: "dependencies", count: depDocs.length, label: "Docs for current project dependencies" });

  const byKind = {};
  for (const d of docs) byKind[d.meta.kind || "other"] = (byKind[d.meta.kind || "other"] || 0) + 1;
  for (const [kind, count] of Object.entries(byKind)) {
    opts.push({ selector: `kind:${kind}`, count, label: `Kind ${kind}` });
  }

  const byGroup = {};
  for (const g of Object.keys(docMeta.groups)) byGroup[g] = 0;
  for (const d of docs) for (const g of d.meta.groups || []) byGroup[g] = (byGroup[g] || 0) + 1;
  for (const [g, count] of Object.entries(byGroup)) {
    const desc = docMeta.groups[g] && docMeta.groups[g].description;
    opts.push({ selector: `group:${g}`, count, label: `Group ${g}${desc ? ` — ${desc}` : ""}` });
  }
  return opts;
}

/**
 * Resolve selectors to doc slugs. Accepted:
 *   all | stale | dependencies | kind:<k> | group:<g> | <kind alias> (libraries, services, …) | <group> | <slug>
 * Returns { slugs, unknown }.
 */
function resolveSelectors(wiRoot, projectRoot, selectors) {
  const docs = listDocs(wiRoot);
  const docMeta = readDocMeta(wiRoot);
  const deps = readProjectDeps(wiRoot, projectRoot);
  const picked = new Set();
  const unknown = [];

  const addWhere = (pred) => docs.filter(pred).forEach((d) => picked.add(d.slug));

  for (const raw of selectors) {
    const sel = String(raw).replace(/^-+/, "").trim();
    const lower = sel.toLowerCase();
    if (!sel) continue;

    if (lower === "all") addWhere(() => true);
    else if (lower === "stale") addWhere((d) => staleness(d, docMeta, deps).length > 0);
    else if (lower === "dependencies" || lower === "deps") addWhere((d) => d.meta.subject && d.meta.subject.name in deps);
    else if (lower.startsWith("kind:")) addWhere((d) => d.meta.kind === lower.slice(5));
    else if (sel.startsWith("group:")) addWhere((d) => (d.meta.groups || []).includes(sel.slice(6)));
    else if (KIND_ALIASES[lower]) addWhere((d) => KIND_ALIASES[lower].includes(d.meta.kind));
    else if (docMeta.groups[sel]) addWhere((d) => (d.meta.groups || []).includes(sel));
    else if (docs.some((d) => d.slug === toSlug(sel))) picked.add(toSlug(sel));
    else unknown.push(sel);
  }
  return { slugs: [...picked].sort(), unknown };
}

// --- Revise ---

function reviseDoc(wiRoot, doc, level = "patch") {
  const next = bumpVersion(doc.latest, level);
  const now = formatDateTime();

  // Drop "-latest" from the current draft
  const plainPrev = path.join(doc.dir, `${doc.latest}.kb.md`);
  if (doc.latestFile !== plainPrev) fs.renameSync(doc.latestFile, plainPrev);
  // Any other stray "-latest" files (manual edits) lose the marker too
  for (const f of fs.readdirSync(doc.dir)) {
    const m = f.match(FILE_RE);
    if (m && m[4]) fs.renameSync(path.join(doc.dir, f), path.join(doc.dir, `${m[1]}.${m[2]}.${m[3]}.kb.md`));
  }

  const nextFile = path.join(doc.dir, `${next}-latest.kb.md`);
  let content = fs.readFileSync(plainPrev, "utf-8");
  // Pending changelog row — the agent replaces it with what actually changed
  content = content.replace(/(##\s+Changelog[\s\S]*?\|\s*-+\s*\|\s*-+\s*\|\s*-+\s*\|\r?\n)/, `$1| ${next} | ${now.slice(0, 10)} | _pending — describe what changed_ |\n`);
  fs.writeFileSync(nextFile, content);

  const meta = { ...doc.meta, version: next, updated: now, basedOn: doc.latest };
  writeKbMeta(nextFile, meta);
  return { slug: doc.slug, from: doc.latest, to: next, file: nextFile, prevFile: plainPrev };
}

function handleRevise(wiRoot, projectRoot, selectors, opts = {}) {
  const docs = listDocs(wiRoot);
  if (docs.length === 0) {
    console.log("No docs yet. Create one with: workitem --doc <name> [--kind <k>]");
    return { revised: [] };
  }

  if (!selectors.length) {
    console.log("Which docs should be revised? (pick one or more)\n");
    for (const o of reviseOptions(wiRoot, projectRoot)) {
      console.log(`  ${o.selector.padEnd(28)} ${String(o.count).padStart(3)}  ${o.label}`);
    }
    console.log("\n  …or name docs directly by slug.");
    console.log("\nUse: workitem --doc --revise <selector|slug>... [--bump patch|minor|major]");
    return { revised: [] };
  }

  const level = opts.bump || "patch";
  if (!["patch", "minor", "major"].includes(level)) {
    console.log("Error: --bump must be patch, minor or major.");
    process.exit(1);
  }

  const { slugs, unknown } = resolveSelectors(wiRoot, projectRoot, selectors);
  if (unknown.length) console.log(`Unknown selector(s): ${unknown.join(", ")}\n`);
  if (slugs.length === 0) {
    console.log("No docs matched.");
    process.exitCode = 1;
    return { revised: [] };
  }

  const docMeta = readDocMeta(wiRoot);
  const deps = readProjectDeps(wiRoot, projectRoot);
  const revised = [];
  console.log(`Revising ${slugs.length} doc(s):\n`);
  for (const slug of slugs) {
    const doc = docs.find((d) => d.slug === slug);
    const reasons = staleness(doc, docMeta, deps);
    const r = reviseDoc(wiRoot, doc, level);
    revised.push(r);
    console.log(`  ${slug}: ${r.from} -> ${r.to}${reasons.length ? `  (${reasons.join("; ")})` : ""}`);
    console.log(`    ${r.file}`);
    const subject = doc.meta.subject;
    if (subject && subject.name && deps[subject.name]) {
      console.log(`    project uses ${subject.name}@${deps[subject.name]}`);
    }
  }
  rebuildIndex(wiRoot);
  autoCommit(wiRoot, `auto: doc revise ${slugs.join(",")}`);
  console.log("\nNext: re-research each subject from current sources, update the new drafts,");
  console.log("and replace the pending Changelog row. Compare with: workitem --doc --diff <slug>");
  return { revised };
}

// --- Diff ---

function handleDiff(wiRoot, name, from, to) {
  const doc = name && findDoc(wiRoot, name);
  if (!doc) {
    console.log("Usage: workitem --doc --diff <slug> [from-version] [to-version]");
    process.exit(1);
  }
  if (doc.versions.length < 2 && !(from && to)) {
    console.log(`'${doc.slug}' has a single draft (${doc.latest}) — nothing to compare.`);
    return;
  }
  const idx = doc.versions.indexOf(doc.latest);
  const toV = to || doc.latest;
  const fromV = from || doc.versions[Math.max(0, idx - 1)];
  const fileFor = (v) => {
    const f = doc.files.find((x) => x.version === v);
    return f ? path.join(doc.dir, f.file) : null;
  };
  const a = fileFor(fromV);
  const b = fileFor(toV);
  if (!a || !b) {
    console.log(`Version not found. Available: ${doc.versions.join(", ")}`);
    process.exit(1);
  }
  console.log(`${doc.slug}: ${fromV} -> ${toV}\n`);
  try {
    // --no-index compares two files; it reads only, and exits 1 when they differ
    const out = execSync(`git diff --no-index --no-color "${path.basename(a)}" "${path.basename(b)}"`, {
      cwd: doc.dir,
      encoding: "utf-8",
      windowsHide: true,
    });
    console.log(out || "No differences.");
  } catch (e) {
    console.log(e.stdout || e.message);
  }
}

// --- List ---

function handleList(wiRoot, projectRoot) {
  ensureDocRoot(wiRoot);
  rebuildIndex(wiRoot);
  // the decisions doc first: it is read before every plan
  const docs = listDocs(wiRoot).sort((a, b) => (b.slug === DECISIONS_SLUG) - (a.slug === DECISIONS_SLUG));
  const docMeta = readDocMeta(wiRoot);
  const deps = readProjectDeps(wiRoot, projectRoot);

  if (docs.length === 0) {
    console.log("No docs yet.\n");
  } else {
    console.log("Knowledge base\n");
    console.log(`  ${"Doc".padEnd(26)} ${"Kind".padEnd(17)} ${"Draft".padEnd(8)} ${"Updated".padEnd(11)} Groups / flags`);
    for (const d of docs) {
      const flags = [...staleness(d, docMeta, deps).map((r) => `stale: ${r}`), ...validateKb(d.latestFile)];
      const groups = (d.meta.groups || []).join(",");
      console.log(
        `  ${d.slug.padEnd(26)} ${(d.meta.kind || "?").padEnd(17)} ${d.latest.padEnd(8)} ${String(d.meta.updated || "?").slice(0, 10).padEnd(11)} ${[groups, ...flags].filter(Boolean).join(" | ")}`
      );
    }
    console.log();
  }

  if (!docs.some((d) => d.slug === DECISIONS_SLUG)) {
    console.log(`No architecture decisions recorded yet. Start with: workitem --doc ${DECISIONS_SLUG}\n`);
  }

  const groupNames = Object.keys(docMeta.groups);
  if (groupNames.length) {
    console.log("Groups:");
    for (const g of groupNames) console.log(`  ${g}${docMeta.groups[g].description ? ` — ${docMeta.groups[g].description}` : ""}`);
    console.log();
  }

  const documented = new Set(docs.map((d) => d.meta.subject && d.meta.subject.name).filter(Boolean));
  const missing = Object.keys(deps).filter((n) => !documented.has(n) && !docs.some((d) => d.slug === toSlug(n)));
  if (missing.length) {
    console.log(`Dependencies without a doc (${missing.length}):`);
    console.log(`  ${missing.join(", ")}`);
    console.log("\nCreate with: workitem --doc <name> [--kind library|framework|...]");
  }
}

// --- Entry ---

/**
 * flags: { docArgs[], revise, docGroup, describe, kind, title, bump, diff }
 */
function doc(wiRoot, projectRoot, flags = {}) {
  const args = flags.docArgs || [];
  ensureDocRoot(wiRoot);

  if (flags.docGroup !== undefined) return handleGroup(wiRoot, flags.docGroup, args, flags.describe);
  if (flags.revise) return handleRevise(wiRoot, projectRoot, args, { bump: flags.bump });
  if (flags.diff) return handleDiff(wiRoot, args[0], args[1], args[2]);
  if (args.length) return createDoc(wiRoot, args.join(" "), { kind: flags.kind, title: flags.title });
  return handleList(wiRoot, projectRoot);
}

module.exports = {
  doc,
  KINDS,
  ensureDocRoot,
  readDocMeta,
  listDocs,
  findDoc,
  readKb,
  validateKb,
  readProjectDeps,
  staleness,
  rebuildIndex,
  resolveSelectors,
  reviseOptions,
  toSlug,
  bumpVersion,
  writeKbMeta,
  docRoot,
  templatePath,
  DECISIONS_SLUG,
};
