#!/usr/bin/env node
/**
 * Workitem guard — Claude Code PreToolUse hook
 *
 * Installed by `workitem --init` into the project's .claude/settings.local.json
 * (per developer). Reads the hook event (JSON) on stdin:
 *   { tool_name, tool_input, cwd, ... }
 * and blocks, with exit code 2 and a reason on stderr (shown to the agent):
 *   - edits to project files when no WI is being implemented
 *   - git commands that write to the project repo
 * Everything else exits 0. If the hook itself fails it lets the call through
 * with a warning: a broken guard must never lock the user out.
 *
 * Rules and messages: utils/guard.js
 */

let input = "";
process.stdin.setEncoding("utf-8");
process.stdin.on("data", (c) => (input += c));
process.stdin.on("end", () => {
  let verdict;
  try {
    const { decide } = require("../utils/guard");
    verdict = decide(JSON.parse(input || "{}"), { projectDir: process.env.CLAUDE_PROJECT_DIR || undefined });
  } catch (e) {
    process.stderr.write(`workitem guard: skipped (${e.message}) — call allowed\n`);
    process.exit(0);
  }
  if (verdict && verdict.allow === false) {
    process.stderr.write(verdict.message + "\n");
    process.exit(2);
  }
  process.exit(0);
});
