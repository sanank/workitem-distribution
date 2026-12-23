/**
 * Global workitem registry
 *
 * The global workitem home (default ~/.workitem, override with WORKITEM_HOME)
 * links every initialised project to its .workitems/ folder, so a single
 * connect server can serve all of them.
 *
 *   ~/.workitem/
 *   ├── projects.json   # { projects: { <projectId>: { name, projectRoot, wiRoot, registeredAt, lastSeen } } }
 *   ├── connect.json    # running connect server: { pid, port, httpPort, httpPortReason, startedAt, toolDir }
 *   └── connect.log
 *
 * Each project's own identity lives in its .workitems/meta.json:
 *   { "projectId": "shop-api-3f9a1c", "projectName": "shop-api", ... }
 * The id never changes once assigned (renaming changes only projectName),
 * so it is safe to keep in URLs (?projId=...).
 */

const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");

function home() {
  return process.env.WORKITEM_HOME || path.join(os.homedir(), ".workitem");
}

function ensureHome() {
  const dir = home();
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function registryPath() {
  return path.join(home(), "projects.json");
}

function readRegistry() {
  try {
    const r = JSON.parse(fs.readFileSync(registryPath(), "utf-8"));
    r.projects = r.projects || {};
    return r;
  } catch {
    return { projects: {} };
  }
}

/** Atomic write (temp + rename) so a concurrent reader never sees half a file. */
function writeRegistry(reg) {
  ensureHome();
  const tmp = `${registryPath()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(reg, null, 2) + "\n");
  fs.renameSync(tmp, registryPath());
}

function samePath(a, b) {
  const norm = (p) => path.resolve(p).replace(/\\/g, "/").replace(/\/$/, "");
  return process.platform === "win32" ? norm(a).toLowerCase() === norm(b).toLowerCase() : norm(a) === norm(b);
}

function slugify(name) {
  return (
    String(name || "")
      .toLowerCase()
      .replace(/^@/, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 32) || "project"
  );
}

/** "<slug>-<6 hex>" — readable in URLs, unique across machines/projects. */
function generateProjectId(name) {
  return `${slugify(name)}-${crypto.randomBytes(3).toString("hex")}`;
}

const ID_RE = /^[a-z0-9][a-z0-9-]{0,40}-[0-9a-f]{6}$/;

function isValidProjectId(id) {
  return typeof id === "string" && ID_RE.test(id);
}

function readMetaFile(wiRoot) {
  try {
    return JSON.parse(fs.readFileSync(path.join(wiRoot, "meta.json"), "utf-8"));
  } catch {
    return null;
  }
}

function defaultName(wiRoot, projectRoot) {
  try {
    const g = JSON.parse(fs.readFileSync(path.join(wiRoot, "project-graph.json"), "utf-8"));
    if (g.project && g.project.name) return g.project.name;
  } catch {}
  return path.basename(projectRoot);
}

/**
 * Make sure the project has a valid id + name in meta.json and is registered.
 * Fixes: missing/invalid id, id clash with another live project (a copied
 * folder), moved project (registry path updated), rename via opts.name.
 *
 * Returns { id, name, changed: [..reasons] }.
 */
function ensureProjectIdentity(wiRoot, projectRoot, opts = {}) {
  const metaPath = path.join(wiRoot, "meta.json");
  const meta = readMetaFile(wiRoot);
  if (!meta) throw new Error(`meta.json missing or unreadable in ${wiRoot}`);

  const changed = [];
  const reg = readRegistry();

  let name = (opts.name && String(opts.name).trim()) || meta.projectName || defaultName(wiRoot, projectRoot);
  if (name !== meta.projectName) changed.push(meta.projectName ? `renamed '${meta.projectName}' -> '${name}'` : `name set to '${name}'`);

  let id = meta.projectId;
  if (!isValidProjectId(id)) {
    if (id) changed.push(`invalid id '${id}' replaced`);
    id = null;
  } else {
    // Same id registered for another project folder that still exists → this is a copy.
    const other = reg.projects[id];
    if (other && !samePath(other.wiRoot, wiRoot) && fs.existsSync(path.join(other.wiRoot, "meta.json"))) {
      const otherMeta = readMetaFile(other.wiRoot);
      if (otherMeta && otherMeta.projectId === id) {
        changed.push(`id '${id}' already used by ${other.projectRoot} — assigned a new id`);
        id = null;
      }
    }
  }
  if (!id) {
    do id = generateProjectId(name);
    while (reg.projects[id]);
    changed.push(`id assigned: ${id}`);
  }

  // Drop stale registry entries that point at this same folder under another id
  for (const [otherId, p] of Object.entries(reg.projects)) {
    if (otherId !== id && samePath(p.wiRoot, wiRoot)) {
      delete reg.projects[otherId];
      changed.push(`removed stale registry entry ${otherId}`);
    }
  }

  const prev = reg.projects[id];
  if (prev && !samePath(prev.wiRoot, wiRoot)) changed.push(`project moved: ${prev.projectRoot} -> ${projectRoot}`);
  const now = new Date().toISOString();
  reg.projects[id] = {
    name,
    projectRoot: path.resolve(projectRoot),
    wiRoot: path.resolve(wiRoot),
    registeredAt: (prev && prev.registeredAt) || now,
    lastSeen: now,
  };
  writeRegistry(reg);

  if (meta.projectId !== id || meta.projectName !== name) {
    meta.projectId = id;
    meta.projectName = name;
    fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2));
  }

  return { id, name, changed };
}

/**
 * Register a project that already has an id, without touching its meta.json
 * (used by --connect; fixing ids is --init's job).
 * Returns { ok: true, id, name } or { ok: false, reason }.
 */
function registerExisting(wiRoot, projectRoot) {
  const meta = readMetaFile(wiRoot);
  if (!meta) return { ok: false, reason: `meta.json missing or unreadable in ${wiRoot}` };
  if (!isValidProjectId(meta.projectId)) return { ok: false, reason: "no project id" };

  const reg = readRegistry();
  const id = meta.projectId;
  const prev = reg.projects[id];
  if (prev && !samePath(prev.wiRoot, wiRoot)) {
    const otherMeta = readMetaFile(prev.wiRoot);
    if (otherMeta && otherMeta.projectId === id) {
      return { ok: false, reason: `project id ${id} is also used by ${prev.projectRoot} (copied folder?)` };
    }
  }
  const now = new Date().toISOString();
  const name = meta.projectName || defaultName(wiRoot, projectRoot);
  reg.projects[id] = {
    name,
    projectRoot: path.resolve(projectRoot),
    wiRoot: path.resolve(wiRoot),
    registeredAt: (prev && prev.registeredAt) || now,
    lastSeen: now,
  };
  writeRegistry(reg);
  return { ok: true, id, name };
}

/** Registry entry for a project, refreshed if meta.json still agrees; null otherwise. */
function getProject(id) {
  if (!isValidProjectId(id)) return null;
  const p = readRegistry().projects[id];
  if (!p) return null;
  const meta = readMetaFile(p.wiRoot);
  const available = !!meta && meta.projectId === id;
  return { id, ...p, name: (available && meta.projectName) || p.name, available };
}

/** All registered projects with availability (folder present and still carrying the same id). */
function listRegisteredProjects() {
  return Object.entries(readRegistry().projects)
    .map(([id, p]) => {
      const meta = readMetaFile(p.wiRoot);
      const available = !!meta && meta.projectId === id;
      return { id, ...p, name: (available && meta.projectName) || p.name, available };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Remove registry entries whose folder is gone. Returns removed ids. */
function pruneRegistry() {
  const reg = readRegistry();
  const removed = [];
  for (const [id, p] of Object.entries(reg.projects)) {
    const meta = readMetaFile(p.wiRoot);
    if (!meta || meta.projectId !== id) {
      delete reg.projects[id];
      removed.push(id);
    }
  }
  if (removed.length) writeRegistry(reg);
  return removed;
}

module.exports = {
  home,
  ensureHome,
  readRegistry,
  writeRegistry,
  generateProjectId,
  isValidProjectId,
  ensureProjectIdentity,
  registerExisting,
  getProject,
  listRegisteredProjects,
  pruneRegistry,
};
