/**
 * connect — chat with the agent about this project
 *
 * Runs the local Claude Code CLI in print mode (`claude -p`) in the project
 * root, with read-only tools, and streams its events to the browser as
 * server-sent events. Uses the user's existing Claude Code login.
 *
 * Follow-up questions resume the same Claude Code session (--resume <id>).
 * Override the binary with WORKITEM_CLAUDE_BIN.
 */

const { spawn } = require("child_process");

const READ_ONLY_TOOLS = ["Read", "Glob", "Grep"];
const BLOCKED_TOOLS = ["Bash", "PowerShell", "Write", "Edit", "NotebookEdit", "WebFetch", "WebSearch", "Agent", "Task"];

function systemPrompt(ctx) {
  return [
    "You are answering questions in the workitem `connect` web view for this project.",
    `Project root: ${ctx.projectRoot}`,
    `Workitem data: ${ctx.wiRoot}`,
    "Layout of the workitem data:",
    "- [yyyymmdd]/NNN_name.md — workitems (WI#NNN): Workitems list, Dependency Table, Annexure/*, Completion Checks, Logs, Completion Note",
    "- status.json — WI status index; group.json — WI groups; meta.json — counter, restricted branches, last revise baseline",
    "- project-graph.json — modules, layers, entry points, external dependencies; conventions.json — coding conventions",
    "- todos.json — deferred TODOs per WI; feedback.md — ratings and comments",
    "- doc/<slug>/<x.y.z>[-latest].kb.md — knowledge-base docs (kb-meta JSON block, Sources, Knowledge, Project Usage, Pitfalls, Changelog); doc/meta.json — doc groups",
    "Answer from these files and the project code. Cite WIs as WI#NNN and docs by slug, with file paths.",
    "You are read-only here: do not suggest you made changes. If the user wants changes, tell them which /workitem command to run.",
    "Keep answers short and use markdown.",
  ].join("\n");
}

/**
 * opts (all optional):
 *   cwd, systemPrompt          — override the project defaults (tool chat, planning)
 *   allowedTools[], disallowedTools[]
 *   addDirs[]                  — extra working directories (read access; writes still need an Edit rule)
 *   extraArgs[]                — more CLI arguments (e.g. --tools to re-enable WebFetch under --restricted)
 *   restricted                 — default true: --restricted (ignores user/project/local settings,
 *                                no command-running tools, file tools confined to the working dirs).
 *                                Pass false only for a deliberately unrestricted agent.
 *   onEvent(name, data)        — called for every event sent to the browser (persistence)
 */
function chat(ctx, { message, sessionId }, res, opts = {}) {
  const cwd = opts.cwd || ctx.projectRoot;
  const bin = process.env.WORKITEM_CLAUDE_BIN || "claude";
  const args = [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--strict-mcp-config",
    // Every agent the web view starts is restricted unless a caller opts out:
    // user/project/local Claude settings (e.g. the project's Write(.workitems/*)
    // allow rules) are ignored, command-running tools are removed, and file tools
    // are confined to the working directories.
    ...(opts.restricted === false ? [] : ["--restricted"]),
    ...(opts.extraArgs || []),
    // Project chat also reads .workitems/ (outside the project folder in a monorepo)
    ...(opts.addDirs || (ctx && ctx.wiRoot ? [ctx.wiRoot] : [])).flatMap((d) => ["--add-dir", d]),
    "--allowedTools",
    (opts.allowedTools || READ_ONLY_TOOLS).join(","),
    "--disallowedTools",
    (opts.disallowedTools || BLOCKED_TOOLS).join(","),
    "--append-system-prompt",
    opts.systemPrompt || systemPrompt(ctx),
  ];
  if (sessionId && /^[0-9a-f-]{36}$/i.test(sessionId)) args.push("--resume", sessionId);

  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });
  const send = (event, data) => {
    if (!res.writableEnded && !res.destroyed) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    if (opts.onEvent) {
      try {
        opts.onEvent(event, data);
      } catch {}
    }
  };

  let child;
  try {
    // WORKITEM_CLAUDE_BIN may point at a .js file (a stand-in agent for tests): run it with Node
    child = /\.m?js$/i.test(bin)
      ? spawn(process.execPath, [bin, ...args], { cwd, stdio: ["pipe", "pipe", "pipe"], windowsHide: true })
      : spawn(bin, args, { cwd, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  } catch (e) {
    send("error", { message: `Could not start Claude Code (${bin}): ${e.message}` });
    return res.end();
  }

  let buf = "";
  let stderr = "";
  let finished = false;

  child.stdout.setEncoding("utf-8");
  child.stdout.on("data", (chunk) => {
    buf += chunk;
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      let ev;
      try {
        ev = JSON.parse(line);
      } catch {
        continue;
      }
      if (ev.type === "system" && ev.subtype === "init") {
        send("session", { sessionId: ev.session_id, model: ev.model });
      } else if (ev.type === "assistant" && ev.message && Array.isArray(ev.message.content)) {
        for (const c of ev.message.content) {
          if (c.type === "text" && c.text) send("text", { text: c.text });
          if (c.type === "tool_use") send("tool", { name: c.name, input: c.input });
        }
      } else if (ev.type === "result") {
        finished = true;
        send("result", {
          sessionId: ev.session_id,
          isError: !!ev.is_error,
          durationMs: ev.duration_ms,
          costUsd: ev.total_cost_usd,
          usage: ev.usage,
        });
      }
    }
  });
  child.stderr.on("data", (d) => (stderr += d));

  child.on("error", (e) => {
    send("error", { message: `Could not start Claude Code (${bin}): ${e.message}. Is it installed and on PATH? Set WORKITEM_CLAUDE_BIN to override.` });
    res.end();
  });
  child.on("close", (code) => {
    if (!finished && code !== 0) send("error", { message: (stderr || `claude exited with code ${code}`).trim().slice(0, 2000) });
    send("done", {});
    res.end();
  });

  // Stop the agent if the browser goes away
  res.on("close", () => {
    if (child.exitCode === null) child.kill();
  });

  child.stdin.end(String(message || ""));
}

module.exports = { chat };
