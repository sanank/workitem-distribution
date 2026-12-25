---
name: workitem
description: "Understand, plan, track, and implement features/tasks/bugs with structured guardrails"
argument-hint: "[--new [title] | [--team|--me|--user <name>] WI#NNN | --whoami [--set <name>] | --remote [key <host>|setup <address>|test] | --assign|--add-coworker|--add-reviewer|--unassign <user> WI#NNN | --reassign <from> <to> WI#NNN | --next-id [title] | --upgrade [--dry-run] | --work [WI#NNN] [--done] | --status [id|group] [--refresh] | --commit <id> [--message <msg>] | --lint [id | <file path>] [--fix] | --group <WI#NNN> <name> | --revise | --rebase | --doc [name] [--kind <k>] | --doc --group <name> [slug...] | --doc --revise [selector...] | --doc --diff <slug> | --connect [--port <n>] [--list] [--stop] | --plan [<session>] [--confirm|--discard] | --init [--restrict <csv>] [--unrestrict <csv>] [--name <name>] | --project <name> | --feedback [--wi <id>] | --summary | --tools | --version | --update [--check | --to <v> | --rollback] | --test [id]]"
allowed-tools:
  # Tool scripts
  - Bash(node *)
  # Git read-only (project repo)
  - Bash(git status*)
  - Bash(git diff*)
  - Bash(git log*)
  - Bash(git show*)
  - Bash(git branch --list*)
  - Bash(git remote -v*)
  # Git write (.workitems/ internal repo only — the guard hook refuses project-repo writes)
  - Bash(git init*)
  - Bash(git add*)
  - Bash(git commit*)
  - Bash(git tag*)
  # Filesystem
  - Bash(mkdir *)
  - Bash(ls *)
  - Bash(cat *)
  - Bash(find *)
  # File operations
  - Read
  - Write(.workitems/*)
  - Edit(.workitems/*)
  # Search and scan
  - Glob
  - Grep
  # Knowledge base research (--doc)
  - WebSearch
  - WebFetch
---

# /workitem Skill

You are now in **workitem mode**. Parse the arguments and follow the instructions below.

**Arguments received:** $ARGUMENTS

The **spec** is the single source of truth for every rule, flag and flow:
`${CLAUDE_SKILL_DIR}/scripts/skill/workitem.md`. This file only routes. Before acting on a command, read the spec section named in the table (§ = a heading in the spec). When this file and the spec seem to differ, the spec wins.

## Argument Routing

Parse `$ARGUMENTS` and route by the **first** argument:

| Input | Spec section |
| --- | --- |
| `--new [title]` | § New Workitem (planning gate: § Guardrail 6: No Implementation Without a Workitem) |
| `WI#NNN` or `NNN` — **the only argument** (`WI006` without `#` is free text) | § Resume Workitem |
| `--team WI#NNN` / `--me WI#NNN` / `--user <name> WI#NNN` — nothing else | § Resume Workitem |
| Free text (first word is not a `--flag`, not a lone WI token) | § Free-Text Input — ask "Did you mean a new WI?"; never auto-route |
| _(empty)_ | Show the command help (§ Commands) and suggest `--new [title]`. Never enter planning implicitly |
| `--work [WI#NNN] [--done]` | § Guard |
| `--unguard …` | § Guard — **user only**; never run it yourself |
| `--status [WI#NNN \| group] [--refresh]` | § Status |
| `--commit <id> [--message <msg>]` | § Commit Workitem |
| `--lint [id \| <file path>] [--fix]` | § Lint Workitem |
| `--group <WI#NNN> <name>` | § Grouping |
| `--revise` | § Revise |
| `--rebase` | § Rebase Project Graph |
| `--doc …` (`--group`, `--revise`, `--diff`) | § Knowledge Base |
| `--connect …` / `--plan …` | § Connect |
| `--init [--restrict <csv>] [--unrestrict <csv>] [--name <name>]` | § Init Flow |
| `--project [name]` | § Project Selection |
| `--feedback [--wi <id>]` | § Feedback Collection |
| `--summary` | § Project Summary |
| `--tools …` | § Tools Manager |
| `--version [--list \| --current]` | § Version Management |
| `--update [--check \| --to <v> \| --rollback]` | § Update — run `--update --check` first and ask before installing (it changes `~/.claude/skills/`) |
| `--test [id]` | § Test Workitem |
| `--whoami [--set <name>]` / `--login` | § WI Numbers and Identity |
| `--remote [setup <address> \| test [host] \| key [host]]` | § Remote — `setup` and `key` can create a key: ask first which one to use, then pass `--generate` or `--key <path>` (`--alias <name>`: a second account) |
| `--assign` / `--add-coworker` / `--add-reviewer` / `--unassign <user> WI#NNN`, `--reassign <from> <to> WI#NNN` | § People on a WI |
| `--next-id [title]` | § Ledger |
| `--upgrade [--dry-run]` | § Upgrading WIs to the identity header |

Exact flags for every command: § Commands.

## Tool

```
TOOL_DIR="${CLAUDE_SKILL_DIR}/scripts"
```

Run commands as `node "$TOOL_DIR/cli.js" <args>`. A WI file can be linted directly with `node "$TOOL_DIR/lint/v1.0.0/linter.js" <file> [--fix]`. Never pass free text to the CLI through the shell.

## Must Follow (every invocation)

1. **Initialised?** Except for `--init`, `--version` and `--update`: if `.workitems/meta.json` is missing in the project root (or `.workitems/<project>/meta.json` in a monorepo), ask "This project is not initialized for workitem tracking. Would you like to initialize now?" — yes → `--init`; no → stop. Details: § Init Flow.
2. **Guardrails** (full text: § Guardrails):
   1. Session cleanup — check the session relates to this work; offer clear/compact if not.
   2. Git state — before implementation the project tree must be clean; otherwise STRICTLY ask the user to commit.
   3. Project git is read-only — the guard hook refuses writes; when blocked, relay the reason and tell the user to run it (`! git …`). Never work around the hook.
   4. Scope — anything out of the WI's scope is deferred (§ Deferral Flow), no exceptions.
   5. Size — 5-7 work-items per WI, 3-5 tasks per work-item, 3 sub-items per task.
   6. No implementation without a confirmed WI. Plan → Debate → Draft → Review → **then** `--work WI#NNN` → Implement. If the user says "just do it", warn; only **they** can lift the edit rule with `--unguard`.
3. **Asking** — Yes/No and pick-one questions go through AskUserQuestion (`multiSelect` for pick-several).
4. **Modes** — Planning, Debate, Drafting, Review, Implementation (`--work WI#NNN` first), Validation, Closure (`--work --done`). Details: § Modes.
5. **Connect** — the server is shared by all projects and stops itself; do not run `--connect --stop` unless the user asks. Details: § Connect.
6. **Docs** — learn the subject fresh from current sources, never from memory; every claim traces to a Sources row. Details: § Knowledge Base.
7. **WI numbers** — a number the user types is their personal number: resolve it once (`workitem WI#NNN`), then pass `--team` with the project number on every command. Details: § WI Numbers and Identity.
