/**
 * Guardrails as enforcement (used by the PreToolUse hook and the CLI)
 *
 *   1. No project code without a WI — file edits inside the project (outside
 *      .workitems/) are allowed only while a WI is being implemented
 *      (.workitems/active.json, set by `workitem --work WI#NNN`) or while the
 *      user has lifted the rule (`workitem --unguard`, logged).
 *   2. Project git is read-only for agents — git commands that write to the
 *      project repo are refused; `git -C .workitems …` and read-only git pass.
 *
 * Files (per project's .workitems/):
 *   active.json       { id, title, file, by, since }   local, git-ignored
 *   guard-log.jsonl   one line per override: { type: "unguard"|"end", at, by, reason, minutes, until }
 */

const fs = require("fs");
const os = require("os");
const path = require("path");
const { execSync } = require("child_process");

const ACTIVE = "active.json";
const LOG = "guard-log.jsonl";
const DEFAULT_UNGUARD_MINUTES = 30;

// --- Identity ---

function whoAmI(cwd) {
  try {
    const name = execSync("git config user.name", { cwd, encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"], windowsHide: true }).trim();
    if (name) return name;
  } catch {}
  try {
    return os.userInfo().username;
  } catch {
    return "unknown";
  }
}

// --- Active-WI marker ---

/** Keep the local marker out of the .workitems/ git repo. */
function ensureActiveIgnored(wiRoot) {
  const gi = path.join(wiRoot, ".gitignore");
  const have = fs.existsSync(gi) ? fs.readFileSync(gi, "utf-8") : "";
  if (have.split(/\r?\n/).includes(ACTIVE)) return;
  fs.writeFileSync(gi, (have && !have.endsWith("\n") ? have + "\n" : have) + ACTIVE + "\n");
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf-8"));
  } catch {
    return null;
  }
}

/** Mark a WI as being implemented. wi: { id, title, file } (file absolute). */
function setActive(wiRoot, wi, by) {
  ensureActiveIgnored(wiRoot);
  const entry = {
    id: String(wi.id).replace(/^#/, ""),
    title: wi.title || "",
    file: path.relative(wiRoot, wi.file).replace(/\\/g, "/"),
    by: by || whoAmI(path.dirname(wiRoot)),
    since: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(wiRoot, ACTIVE), JSON.stringify(entry, null, 2) + "\n");
  return entry;
}

/**
 * The WI being implemented, or null. A marker whose WI file is gone or
 * complete does not count (closure may happen without `--work --done`).
 */
function readActive(wiRoot) {
  const a = readJson(path.join(wiRoot, ACTIVE));
  if (!a || !a.id || !a.file) return null;
  const file = path.join(wiRoot, a.file);
  if (!fs.existsSync(file)) return null;
  try {
    const { readWIStatus } = require("./wi-utils");
    if (readWIStatus(file).status === "complete") return null;
  } catch {}
  return a;
}

function clearActive(wiRoot) {
  const prev = readJson(path.join(wiRoot, ACTIVE));
  try {
    fs.unlinkSync(path.join(wiRoot, ACTIVE));
  } catch {}
  return prev;
}

// --- Override ("just do it") ---

function readGuardLog(wiRoot) {
  try {
    return fs
      .readFileSync(path.join(wiRoot, LOG), "utf-8")
      .split(/\r?\n/)
      .filter(Boolean)
      .map((l) => {
        try {
          return JSON.parse(l);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

function appendGuardLog(wiRoot, entry) {
  fs.appendFileSync(path.join(wiRoot, LOG), JSON.stringify(entry) + "\n");
  return entry;
}

/** Lift the edit rule for `minutes`. A reason is required. */
function unguard(wiRoot, { minutes, reason, by } = {}) {
  const why = String(reason || "").trim();
  if (!why) throw new Error('A reason is required: workitem --unguard [minutes] --reason "<why>"');
  const m = minutes === undefined || minutes === null || minutes === "" ? DEFAULT_UNGUARD_MINUTES : Number(minutes);
  if (!Number.isFinite(m) || m <= 0 || m > 24 * 60) throw new Error("Minutes must be between 1 and 1440.");
  const at = new Date();
  return appendGuardLog(wiRoot, {
    type: "unguard",
    at: at.toISOString(),
    by: by || whoAmI(path.dirname(wiRoot)),
    reason: why,
    minutes: m,
    until: new Date(at.getTime() + m * 60000).toISOString(),
  });
}

/** End an override early. Returns the entry, or null if none was running. */
function endUnguard(wiRoot, by) {
  if (!currentOverride(wiRoot)) return null;
  return appendGuardLog(wiRoot, { type: "end", at: new Date().toISOString(), by: by || whoAmI(path.dirname(wiRoot)) });
}

/** The running override, or null. */
function currentOverride(wiRoot, now = Date.now()) {
  const log = readGuardLog(wiRoot);
  const last = log[log.length - 1];
  if (!last || last.type !== "unguard") return null;
  return Date.parse(last.until) > now ? last : null;
}

// --- Hook decision ---

/** The folder that holds .workitems/ (walking up from start), or null. */
function findProjectRoot(start) {
  let dir = path.resolve(start || process.cwd());
  for (;;) {
    if (fs.existsSync(path.join(dir, ".workitems"))) return dir;
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

/** Every project .workitems/ under a repo: the root one (single) or its subfolders (monorepo). */
function wiRootsOf(projectRoot) {
  const base = path.join(projectRoot, ".workitems");
  if (fs.existsSync(path.join(base, "meta.json"))) return [base];
  try {
    return fs
      .readdirSync(base, { withFileTypes: true })
      .filter((e) => e.isDirectory() && fs.existsSync(path.join(base, e.name, "meta.json")))
      .map((e) => path.join(base, e.name));
  } catch {
    return [];
  }
}

const norm = (p) => {
  const r = path.resolve(p).replace(/\\/g, "/").replace(/\/+$/, "");
  return process.platform === "win32" ? r.toLowerCase() : r;
};
/** path.resolve that also understands Git Bash drive paths (/d/x → D:/x) and ~ on Windows. */
function resolvePath(base, p) {
  let q = String(p || ".");
  if (q === "~" || q.startsWith("~/")) q = path.join(os.homedir(), q.slice(1));
  if (process.platform === "win32") {
    const m = q.match(/^\/([a-zA-Z])(\/|$)(.*)$/);
    if (m) q = `${m[1].toUpperCase()}:/${m[3]}`;
  }
  return path.resolve(base, q);
}

/** true when `p` is `dir` or inside it. */
function isInside(p, dir) {
  const a = norm(p);
  const b = norm(dir);
  return a === b || a.startsWith(b + "/");
}

/** Index of the last character of the output redirection (operator and target) that starts at s[i]. */
function redirectionEnd(s, i) {
  if (s[i] === "&") i++;
  i++; // past ">"
  if (s[i] === ">") i++;
  if (s[i] === "|" || s[i] === "&") i++; // >| file, >&1
  while (s[i] === " " || s[i] === "\t") i++;
  let quote = null;
  for (; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (c === quote) quote = null;
      else if (c === "\\" && quote === '"' && (s[i + 1] === '"' || s[i + 1] === "\\")) i++;
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "\\" && i + 1 < s.length && s[i + 1] !== "\n") i++;
    else if (/[\s;|&<>]/.test(c)) break;
  }
  return i - 1;
}

/**
 * Split a shell command (bash or PowerShell) into simple commands, each a list
 * of words. Quote-aware; operators && || ; | & and newlines separate commands.
 * Output redirections (2>&1, 2>/dev/null, > file, &> file) are left out.
 */
function splitCommands(command) {
  const cmds = [];
  let words = [];
  let word = null;
  let literal = false; // part of the word was quoted or escaped
  let quote = null;
  const s = String(command || "");
  const endWord = () => {
    if (word !== null) words.push(word);
    word = null;
    literal = false;
  };
  const endCmd = () => {
    endWord();
    if (words.length) cmds.push(words);
    words = [];
  };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (c === quote) quote = null;
      else if (c === "\\" && quote === '"' && (s[i + 1] === '"' || s[i + 1] === "\\")) word += s[++i];
      else word += c;
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      word = word || "";
      literal = true;
      continue;
    }
    if (c === "\\" && i + 1 < s.length && s[i + 1] !== "\n") {
      word = (word || "") + s[++i];
      literal = true;
      continue;
    }
    if (c === ">" || (c === "&" && s[i + 1] === ">")) {
      // A stream number belongs to the redirection. Only 1-6: bash and PowerShell agree on those
      if (c === ">" && !literal && /^[1-6]$/.test(word || "")) word = null;
      endWord();
      i = redirectionEnd(s, i);
      continue;
    }
    if (c === "\n" || c === ";" || c === "|" || c === "&") {
      endCmd();
      if ((c === "|" || c === "&") && s[i + 1] === c) i++;
      continue;
    }
    if (/\s/.test(c)) {
      endWord();
      continue;
    }
    word = (word || "") + c;
  }
  endCmd();
  return cmds;
}

// `git branch` options that only list. Anything else (create, delete, rename, copy, force,
// upstream, abbreviated or negated options) counts as a write.
const BRANCH_FILTER = /^--(contains|no-contains|merged|no-merged|points-at)(=|$)/; // each implies listing
const BRANCH_LIST = /^(--list|-[arvqi]*l[arvqil]*)$/;
const BRANCH_DISPLAY = /^(-[arvqi]+|-h|--(all|remotes|verbose|quiet|show-current|ignore-case|omit-empty|help|no-color|no-column|no-abbrev|(sort|format|color|column|abbrev)(=.*)?))$/;

/** Do these `git branch` arguments only list? A name is fine only as a pattern of a listing. */
function branchReads(args) {
  let listing = false;
  let names = 0;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--") {
      names += args.length - i - 1;
      break;
    }
    if (!a.startsWith("-")) names++;
    else if (BRANCH_LIST.test(a) || BRANCH_FILTER.test(a)) listing = true;
    else if (!BRANCH_DISPLAY.test(a)) return false;
    else if (a === "--sort" || a === "--format") i++; // the next word is its value
  }
  return listing || names === 0;
}

const GIT_WRITE = new Set(["commit", "push", "pull", "merge", "rebase", "reset", "checkout", "switch", "stash", "tag", "branch", "cherry-pick", "revert", "restore", "clean", "am", "rm", "mv"]);
const READ_FORMS = {
  stash: (a) => ["list", "show"].includes(a[0]),
  tag: (a) => a.length === 0 || a.some((x) => ["-l", "--list", "--contains", "--points-at", "--merged", "--no-merged"].includes(x) || x.startsWith("--sort")),
  branch: branchReads,
};

/** For a `git …` word list: { sub, args, dir } (dir = repo the command targets). null if not git. */
function parseGit(words, cwd) {
  let i = 0;
  while (i < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i])) i++; // env assignments
  if (words[i] === "&" || words[i] === "command" || words[i] === "exec") i++;
  if (i >= words.length || !/^git(\.exe)?$/i.test(path.basename(words[i]))) return null;
  i++;
  let dir = cwd;
  for (; i < words.length && words[i].startsWith("-"); i++) {
    const w = words[i];
    if (w === "-C") dir = resolvePath(dir, words[++i]);
    else if (w === "-c" || w === "--namespace" || w === "--exec-path") i++;
    else if (w === "--git-dir" || w === "--work-tree") dir = path.resolve(resolvePath(dir, words[++i]), w === "--git-dir" ? ".." : ".");
    else if (w.startsWith("--git-dir=")) dir = path.resolve(resolvePath(dir, w.slice(10)), "..");
    else if (w.startsWith("--work-tree=")) dir = resolvePath(dir, w.slice(12));
  }
  return { sub: words[i] || "", args: words.slice(i + 1), dir };
}

const SHELLS = /^(bash|sh|zsh|cmd|powershell|pwsh)(\.exe)?$/i;

/** Git commands in a shell command that write to a repo: [{ sub, dir }]. Follows cd and nested `bash -c`. */
function gitWrites(command, cwd, depth = 0) {
  const out = [];
  let dir = cwd;
  for (const words of splitCommands(command)) {
    const head = words[0] || "";
    if (/^(cd|Set-Location|sl|pushd|chdir)$/i.test(head)) {
      const target = words.slice(1).find((w) => !w.startsWith("-"));
      if (target) dir = resolvePath(dir, target);
      continue;
    }
    if (SHELLS.test(path.basename(head)) && depth < 3) {
      const k = words.findIndex((w) => /^(-c|\/c|-Command|-command)$/.test(w));
      if (k > 0 && words[k + 1]) out.push(...gitWrites(words.slice(k + 1).join(" "), dir, depth + 1));
      continue;
    }
    const g = parseGit(words, dir);
    if (!g || !GIT_WRITE.has(g.sub)) continue;
    if (READ_FORMS[g.sub] && READ_FORMS[g.sub](g.args)) continue;
    out.push({ sub: g.sub, dir: g.dir });
  }
  return out;
}

/** Does the command run the workitem CLI with --unguard (only the user may)? */
function runsUnguard(command) {
  return splitCommands(command).some((w) => w.includes("--unguard") && w.some((x) => /(^|[\\/])cli\.js$|^workitem(\.cmd)?$/i.test(x)));
}

const MSG = {
  edit: (file) =>
    [
      `Workitem guardrail: no WI is being implemented in this project, so project files can't be edited (${file}).`,
      "Plan the change first with `/workitem --new <title>`, or take up an existing WI with `/workitem WI#NNN` (its Implementation step runs `workitem --work WI#NNN`).",
      'For a one-off change without a WI, ask the user to run `workitem --unguard [minutes] --reason "<why>"` themselves (logged).',
    ].join(" "),
  marker: (file) => `Workitem guardrail: ${file} is managed by the workitem CLI (\`workitem --work\`, \`workitem --unguard\`); don't edit it directly.`,
  git: (sub) =>
    [
      `Workitem guardrail: \`git ${sub}\` writes to the project repo, which agents don't do in the Workitem flow.`,
      `Ask the user to run it themselves (they can type \`! git ${sub} …\`).`,
      "Read-only git (status, diff, log, show) and `git -C .workitems …` are allowed.",
    ].join(" "),
  unguard: () => 'Workitem guardrail: only the user lifts the guard. Ask them to run `! workitem --unguard [minutes] --reason "<why>"` if they want the change made without a WI.',
};

/**
 * Decide on a PreToolUse event.
 *   input: { tool_name, tool_input, cwd }   opts: { projectDir, now }
 * Returns { allow: true } or { allow: false, rule, message }.
 */
function decide(input, opts = {}) {
  const tool = input && input.tool_name;
  const ti = (input && input.tool_input) || {};
  const cwd = (input && input.cwd) || opts.projectDir || process.cwd();
  const projectRoot = findProjectRoot(opts.projectDir || cwd);
  if (!projectRoot) return { allow: true }; // not a workitem project
  const wiBase = path.join(projectRoot, ".workitems");
  const now = opts.now || Date.now();

  if (["Write", "Edit", "MultiEdit", "NotebookEdit"].includes(tool)) {
    const raw = ti.file_path || ti.notebook_path || ti.path;
    if (!raw) return { allow: true };
    const file = resolvePath(cwd, raw);
    if (!isInside(file, projectRoot)) return { allow: true }; // not project code
    if (isInside(file, wiBase)) {
      const base = path.basename(file);
      if (base === ACTIVE || base === LOG) return { allow: false, rule: "marker", message: MSG.marker(path.relative(projectRoot, file)) };
      return { allow: true };
    }
    const roots = wiRootsOf(projectRoot);
    if (roots.some((r) => readActive(r) || currentOverride(r, now))) return { allow: true };
    return { allow: false, rule: "no-wi", message: MSG.edit(path.relative(projectRoot, file).replace(/\\/g, "/")) };
  }

  if (tool === "Bash" || tool === "PowerShell") {
    const command = ti.command || "";
    if (runsUnguard(command)) return { allow: false, rule: "unguard", message: MSG.unguard() };
    for (const w of gitWrites(command, cwd)) {
      if (isInside(w.dir, wiBase)) continue; // the .workitems/ repo
      if (!isInside(w.dir, projectRoot) && !isInside(projectRoot, w.dir)) continue; // another repo
      return { allow: false, rule: "git", message: MSG.git(w.sub) };
    }
  }
  return { allow: true };
}

module.exports = {
  ACTIVE,
  LOG,
  DEFAULT_UNGUARD_MINUTES,
  whoAmI,
  setActive,
  readActive,
  clearActive,
  ensureActiveIgnored,
  unguard,
  endUnguard,
  currentOverride,
  readGuardLog,
  findProjectRoot,
  wiRootsOf,
  splitCommands,
  gitWrites,
  decide,
};
