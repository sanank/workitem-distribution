/**
 * connect — information about the Workitem tool itself (home page, guide, Home chat)
 *
 * Works from the repo and from a released install, where this file lives at
 * ~/.claude/skills/workitem/scripts/connect/server/ and SKILL.md one level above scripts/.
 */

const fs = require("fs");
const path = require("path");

const TOOL_DIR = path.resolve(__dirname, "..", "..");

function firstExisting(paths) {
  return paths.find((p) => fs.existsSync(p)) || null;
}

function skillPath() {
  return firstExisting([path.join(TOOL_DIR, ".claude", "skills", "workitem", "SKILL.md"), path.join(TOOL_DIR, "..", "SKILL.md")]);
}

function specPath() {
  return firstExisting([path.join(TOOL_DIR, "skill", "workitem.md")]);
}

function read(p) {
  try {
    return fs.readFileSync(p, "utf-8").replace(/\r\n/g, "\n");
  } catch {
    return "";
  }
}

/** The "## Commands" section of the spec — the command reference (single source of truth). */
function commandsMarkdown() {
  const spec = read(specPath());
  const m = spec.match(/^## Commands\s*\n([\s\S]*?)(?=^## |(?![\s\S]))/m);
  return m ? m[1].replace(/\n-{3,}\s*$/, "").trim() : "";
}

function info() {
  const { CURRENT_VERSION, SCHEMA_VERSION, VERSIONS } = require("../../commands/version");
  const current = VERSIONS.find((v) => v.version === CURRENT_VERSION);
  return {
    version: CURRENT_VERSION,
    schema: SCHEMA_VERSION || CURRENT_VERSION,
    releaseNotes: current ? current.notes : "",
    toolDir: TOOL_DIR,
    commands: commandsMarkdown(),
  };
}

/** Full guide: command reference + the behavioural spec. */
function guide() {
  return { ...info(), spec: read(specPath()) };
}

/** Folders a Home chat's agent may read. A released install keeps SKILL.md one level above the tool. */
function readDirs() {
  const skill = skillPath();
  return [TOOL_DIR, ...(skill && !path.resolve(skill).startsWith(TOOL_DIR + path.sep) ? [path.dirname(skill)] : [])];
}

/** What a Home chat's agent is told, so it can answer questions about the tool. */
function toolGuide() {
  const skill = skillPath();
  const spec = specPath();
  return [
    "You can also answer questions about the Workitem tool itself. Workitem is a Claude Code skill (/workitem) plus a small Node CLI that helps plan, track and implement features, tasks and bugs with guardrails: structured workitem (WI) files, scope enforcement, read-only git on the project, linting, a project graph, a knowledge base (--doc), --revise, and this shared web view (--connect).",
    `Tool folder: ${TOOL_DIR}`,
    spec ? `Spec — the single source of truth for commands (## Commands), flags and behaviour: ${spec}` : "",
    skill ? `Skill entry (a thin router into the spec): ${skill}` : "",
    "CLI entry: cli.js; command handlers: commands/*.js; WI linter: lint/v1.0.0/linter.js; templates: templates/v1.0.0/; web view: connect/.",
    "Answer questions about Workitem from these files. Quote exact commands and flags. When something is not supported, say so plainly instead of inventing it.",
  ]
    .filter(Boolean)
    .join("\n");
}

module.exports = { info, guide, readDirs, toolGuide, TOOL_DIR };
