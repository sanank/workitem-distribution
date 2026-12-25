# /workitem — Workitem Skill

A structured skill for understanding, planning, tracking, and implementing features, tasks, and bugs. Enforces guardrails for safe, focused, and traceable development.

---

## Commands

This table is the command reference: `SKILL.md` routes to these sections, and the connect guide shows this table. Flags are exactly what `cli.js` accepts. `workitem` below means `node "$TOOL_DIR/cli.js"`.

| Command | What it does | Details |
| --- | --- | --- |
| `--init [<project-root>] [--restrict <csv>] [--unrestrict <csv>] [--name <name>]` | Set up `.workitems/` (repair mode if it exists): files, project id, registry, permissions, guard hook. Monorepo `--name`: `<project>=<name>[,…]` | [Init Flow](#init-flow) |
| `--version [--list \| --current]` | Tool and schema version, the install's source, and whether a newer version is published; `--list` all versions | [Version Management](#version-management) |
| `--update [--check \| --to <X.Y.Z> \| --rollback] [--source <url>]` | Update the installed tool from the distribution repo; `--check` changes nothing. Needs no `.workitems/` | [Update](#update) |
| `<any command> --help` / `-h` | Print the command help and run nothing (exit 0). Plain text inside a quoted title and as the value of `--message`, `--reason`, `--comment` and `--describe`. Needs no `.workitems/` | — |
| _(no arguments)_ | Show command help and suggest `--new`. Never enters planning | — |
| `--new [title]` | Plan a new WI (title = words up to the next flag) | [New Workitem](#new-workitem) |
| `WI#NNN` or `NNN` — the **only** argument | Resume that WI. The `#` is required: `WI006` is free text | [Resume Workitem](#resume-workitem) |
| `[--team \| --me \| --user <name>] WI#NNN` | How a typed number is read, with resume, `--work`, `--commit`, `--status`, `--lint`, `--group`, `--test` and the people commands (`--assign`, `--reassign`, …): plain = your personal number (falls back to the project number), `--team` = the project number, `--user` = that person's, `--me` = yours explicitly | [WI Numbers and Identity](#wi-numbers-and-identity) |
| `--whoami [--set <name>]` | Show / store your username (`~/.workitem/identity.json`; never your git name). Needs no `.workitems/` | [WI Numbers and Identity](#wi-numbers-and-identity) |
| `--remote` | Git hosts set up on this machine: access, key, last test. Needs no `.workitems/` | [Remote](#remote) |
| `--remote key <host> --generate [--alias <name>]` | Step 1: make a key for a host and show it with the page to add it (`--key <path>`: use your own). No repo needed | [Remote](#remote) |
| `--remote setup <address> [--generate \| --key <path> \| --existing] [--alias <name>] [--trust <fingerprint>]` | Give this machine access to a git host and test it; keeps an access that already works | [Remote](#remote) |
| `--remote test [host]` / `--remote key [host]` | Test one host or all (exit 1 if any fails) / print the public key and where to add it | [Remote](#remote) |
| `--login` | Reserved for the portal; explains how identity is set until then | [WI Numbers and Identity](#wi-numbers-and-identity) |
| `--assign <user> WI#NNN` / `--add-coworker <user> WI#NNN` / `--add-reviewer <user> WI#NNN` | Add a person to a WI with their next personal number (a v1.0.0 WI is upgraded to the v1.1.0 header first) | [People on a WI](#people-on-a-wi) |
| `--unassign <user> WI#NNN` / `--reassign <from> <to> WI#NNN` | Remove a person (never the owner) / swap one person for another in the same role | [People on a WI](#people-on-a-wi) |
| `--upgrade [--dry-run]` | Move every v1.0.0 WI to the v1.1.0 identity header (ledger synced first, each file linted, one `.workitems/` commit); `--dry-run` lists the changes and writes nothing. A monorepo upgrades every project | [Upgrading WIs to the identity header](#upgrading-wis-to-the-identity-header) |
| `--next-id [title]` | Take the next WI number for a WI drafted in the terminal: writes the ledger's `created` row and prints line 1, the owner line and the schema to use. The number is spent even if the draft is dropped | [Ledger](#ledger) |
| `<free text…>` | Ask "Did you mean a new WI?" — never auto-routed | [Free-Text Input](#free-text-input) |
| `--project [name]` | Select the project in a monorepo (remembered per clone) | [Project Selection](#project-selection) |
| `--work WI#NNN` / `--work --done` / `--work` | Mark the WI being implemented (required before project edits) / clear it / show it | [Guard](#guard) |
| `--unguard [minutes] --reason "<why>"` / `--unguard --end` | **User only.** Lift the edit rule (default 30, max 1440 min), logged; end early | [Guard](#guard) |
| `--commit <WI#NNN \| NNN> [--message <msg>]` | Lint and commit a WI to the `.workitems/` git | [Commit Workitem](#commit-workitem) |
| `--status` | All WIs in a table, plus the active WI and overrides | [Status](#status) |
| `--status <WI#NNN \| NNN>` | One WI: items, checks, groups | [Status](#status) |
| `--status <group>` | WIs linked to a group/branch | [Status](#status) |
| `--status --refresh` | Rebuild `status.json` from the files | [Status](#status) |
| `--group <WI#NNN> <name>` | Add a WI to a group (exactly two arguments) | [Grouping](#grouping) |
| `--lint [WI#NNN \| <file path>] [--fix]` | Validate one WI, one file (inside or outside `.workitems/`) or all; `--fix` applies safe fixes first | [Lint Workitem](#lint-workitem) |
| `--rebase` | Re-scan the project graph and conventions | [Rebase Project Graph](#rebase-project-graph) |
| `--revise` | Catch up with project changes since the last revise (incl. work outside the WI flow) | [Revise](#revise) |
| `--doc` | List KB docs, stale docs, undocumented dependencies | [Knowledge Base](#knowledge-base) |
| `--doc <name> [--kind <k>] [--title "<t>"]` | Create a KB doc (then research and write it) | [Knowledge Base](#knowledge-base) |
| `--doc --group <name> [--describe "<d>"] [<slug>…]` | Define a doc group / tag docs with it | [Knowledge Base](#knowledge-base) |
| `--doc --revise [<selector \| slug>…] [--bump patch\|minor\|major]` | Next draft of docs; no selector → lists the choices | [Knowledge Base](#knowledge-base) |
| `--doc --diff <slug> [from] [to]` | Compare two drafts of a doc | [Knowledge Base](#knowledge-base) |
| `--connect [--port <n>] [--no-open] [--foreground]` | Open the project in the shared web view (default port 4560) | [Connect](#connect) |
| `--connect --list` / `--connect --stop` | Server state, lifetime values and registered projects / stop the shared server | [Connect](#connect) |
| `--connect --keep-alive <HH:MM-HH:MM\|off>` / `--idle-stop <hours\|0>` / `--hibernate-after <seconds>` | Set one server lifetime value in your config | [Lifetime](#lifetime) |
| `--connect --lifetime-reset [keep-alive\|idle-stop\|hibernate-after]` | Drop your value(s) so the preset applies again | [Lifetime](#lifetime) |
| `--connect --port80 <on\|off>` | Listen on port 80 so `http://workitem.localhost/` needs no port (default on; next server start) | [Named URL](#named-url) |
| `--connect --hosts <add\|remove\|status>` | Optional hosts file entry for browsers that can't resolve `workitem.localhost` | [Named URL](#named-url) |
| `--connect --reset-token` | New connect token (a running server restarts on its port; open pages reload once) | [Security](#security) |
| `--plan [<session>]` | List planning sessions from the web view / show one | [Connect](#connect) |
| `--plan --confirm <session>` / `--plan --discard <session>` | Turn a session's drafts into WIs and commit / delete the session | [Connect](#connect) |
| `--feedback [--wi <WI#NNN>] --rating <1-5> --comment "<text>"` | Record feedback (ask the user for rating and comment first) | [Feedback Collection](#feedback-collection) |
| `--summary` | Project graph summary | [Project Summary](#project-summary) |
| `--tools` / `--tools --install <name>` / `--tools --uninstall <name>` / `--tools --detect` | Show / install and link / unlink / detect project tools | [Tools Manager](#tools-manager) |
| `--test [WI#NNN]` | Placeholder | [Test Workitem](#test-workitem) |

---

## Guardrails

### Guardrail 1: Session Cleanup

On every `/workitem` invocation (except `--init`, `--version`, `--lint`):

1. Check if the current session has an active workitem context.
2. If a WI reference is given (e.g., `WI#042`) and it relates to the current context, take an **implicit smart decision**:
   - Related work (e.g., moving from API to UI of the same feature) → auto-compact.
3. If no relation or no context exists, prompt the user:
   - **Clear** — runs `/clear` to start fresh
   - **Compact** — runs `/compact` to carry forward a rich summary
4. Let the user choose. Do NOT proceed without their input unless the implicit decision applies.

### Guardrail 2: Git State Check

Before entering **Implementation mode**, check the project git state:

1. Run `git status` (read-only).
2. If there are staged or unstaged changes to project code files (`.ts`, `.js`, `.sql`, `.py`, etc. — based on detected project type):
   - **STRICTLY** ask the user to commit those changes first.
   - Do NOT proceed until the working tree is clean for project code files.
3. If there are only non-code files changed (docs, configs that are safe):
   - Warn the user and ask for a "go ahead" before proceeding.
4. If the working tree is clean, proceed silently.

### Guardrail 3: Git Read-Only

**STRICTLY** do NOT execute any persistent git commands on the project repository:

- **FORBIDDEN**: `git commit`, `push`, `pull`, `merge`, `rebase`, `reset`, `checkout`, `switch`, `stash` (except `stash list/show`), `tag` (creating), `branch` (creating/deleting/moving), `cherry-pick`, `revert`, `restore`, `clean`, `am`, `rm`, `mv` — the same list the guard hook enforces.
- **ALLOWED**: `git status`, `git diff`, `git log`, `git show`, `git branch` / `git branch --list`, `git tag --list`, `git remote -v`, `git fetch`.
- When the user needs one of the forbidden commands, tell them to run it (in Claude Code: `! git …`).

This guardrail applies to the **project** repository only. The `.workitems/` internal git repository is managed separately via `/workitem --commit`.

**Enforced** by the guard hook (see [Guard](#guard)): git commands that write to the project repo are refused before they run; `git -C .workitems …` passes.

### Guardrail 4: Scope Enforcement (Implementation Mode)

During implementation, **ANY** change outside the workitem's defined scope MUST be deferred:

1. If a change is needed outside the WI's scope:
   - **STOP** immediately.
   - Add a `// TODO [WI#NNN]: description` comment in the code at the point of need.
   - Use interfaces, abstractions, or stubs to keep the current WI unblocked.
   - Create a placeholder deferred WI (header + summary + the specific task).
   - Add an entry to `todos.json` with file path and function name.
   - Log the deferral in the current WI's Logs section.
2. If the out-of-scope change is a **blocker**:
   - Prompt the user: "This is blocking. Create deferred WI now, or complete remaining tasks in current WI first?"
3. **No exceptions.** Even small changes to shared code must be deferred and logged.

### Guardrail 5: WI Size Limits

- Max **5-7 work-items** per WI file
- Max **3-5 tasks** per work-item
- Max **3 sub-items** per task

If a breakdown exceeds these limits, split into multiple WI files.

### Guardrail 6: No Implementation Without a Workitem

No project code is written, changed or generated until a WI is drafted, reviewed and confirmed by the user — this gate is the reason the skill exists.

1. Enter planning only through `--new` or a **Yes** to "Did you mean a new WI?" ([Free-Text Input](#free-text-input)) — never because an input "looks like" a task.
2. Follow Planning → Debate → Drafting ("Shall I convert this to workitems now?") → Review (explicit go-ahead) → Implementation.
3. If the user describes work and you feel the urge to start coding, stop and say: "Let me create a workitem for this first so we can plan and track the implementation."
4. If the user says "just do it" / "skip the WI": warn — "Working without a workitem means no scope tracking, no guardrails, no dependency checks. Are you sure?" If they insist, the edit rule must be lifted by **them** (`workitem --unguard [minutes] --reason "<why>"`, see [Guard](#guard)); log that no WI was created.

**Enforced** by the guard hook: project files cannot be edited until `workitem --work WI#NNN` marks a WI as being implemented.

**Asking the user.** Wherever this spec says to ask a Yes/No or pick-one question, present it as a choice (in Claude Code: the AskUserQuestion tool; `multiSelect` for pick-several, e.g. which docs to revise).

---

## Modes

Modes are fluid — transitions happen naturally with announcements only at critical jumps. Users can skip modes with a warning and go-ahead prompt.

### 1. Planning / Discussion

- User describes their work, feature, or task.
- Tool assesses based on project graph, user inputs, docs, designs.
- Iterative discussion to clarify scope and requirements.
- Tool reads `project-graph.json` and `conventions.json` for context, and the latest `doc/architecture-decisions/` when it exists. A plan that goes against a recorded decision says which one and asks the user ([Architecture decisions](#architecture-decisions)).

### 2. Debate

- Triggered organically when the tool detects ambiguity, multiple approaches, or critical decisions.
- Tool presents options, user chooses.
- Debate is summarized and recorded in `Annexure/Debate Log` of the WI.

### 3. Drafting

When the discussion reaches a conclusive stage:

1. Tool prompts: "Shall I convert this to workitems now?"
2. Tool assesses size against [Guardrail 5](#guardrail-5-wi-size-limits).
3. If within limits → single WI file. Take each WI's number with `workitem --next-id <title>` and use the header lines it prints ([Ledger](#ledger)).
4. If exceeds → splits into feature WI + child WIs, each respecting limits.
5. **Self-review pass**: tool re-reads its own output and checks:
   - Size limits
   - Dependency consistency
   - Conventions alignment
   - Completeness (no vague tasks)
   - Auto-fixes issues, re-drafts if needed.
6. **Lint pass**: runs `--lint` on the draft.
7. Computes execution order from dependency table + discussion. Wires `prev`/`next` links.
8. **Silent auto-link** to current git branch (see [Grouping](#grouping)) unless the branch is restricted or HEAD is detached.
9. **Silent aux commit** of `group.json` + `status.json` updates inside `.workitems/` git (the WI markdown itself stays staged for the user-driven `--commit`).
10. Presents file links to user: "Review and confirm."

### 4. Review

- User reviews the drafted WI(s).
- User may discuss specific WIs — "lets discuss WI#042" — leading to further refinement.
- User may request condensing or splitting.
- If splitting: original WI is **deferred** (task-level), new WIs are created. Deferral is logged.
- User confirms to proceed.

### 5. Implementation

1. **Re-run Guardrails 2 & 3** — git state must be clean.
   - Then run `workitem --work WI#NNN`: it marks the WI as being implemented, which the guard hook requires before any project file can be edited (see [Guard](#guard)).
2. Check dependency table — all dependencies for the current task must be marked complete.
3. Work through tasks in execution order (`prev`/`next` chain).
4. **Scope enforcement** — [Guardrail 4](#guardrail-4-scope-enforcement-implementation-mode) is active.
5. On each work-item completion:
   - Mark checkbox `- [x]` in the WI file.
   - Add a log entry.
6. Follow `conventions.json` for all code — naming, patterns, module structure, error handling.
7. Run linter after meaningful changes before updating project graph.

### 6. Validation

- Run completion checks (lint, build, sanity).
- Review the implementation against the WI's defined scope.
- For feature WIs with child WIs: may require E2E / integration testing.
- Some checks automated, some may require user intervention.

### 7. Closure

- **Architecture decisions:** answer the completion check "Architecture decisions recorded in the KB, or none made".
  1. Look for decisions in the WI: its Debate Log, its Logs, and where the result differs from the plan.
  2. None found → tick the check and log "No architecture decision made". Don't ask.
  3. Some found → list them and ask the user which to record (`multiSelect`). Then run `--doc --revise architecture-decisions` (first time: `--doc architecture-decisions`), add or change the rows, show the user the change, and tick the check.
  4. An older WI without this check gets the same treatment; `--work --done` prints a reminder when a finished WI has no such check or it is open. It never blocks.
- Add completion note to the WI.
- Final log entry.
- Mark all completion checks.
- Run `workitem --work --done` (a completed WI also stops counting as active on its own).
- Assess for feedback prompting (see [Feedback Collection](#feedback-collection)).

---

## Init Flow

`/workitem --init`

### First-time setup:

1. Check if `.workitems/` exists.
   - **If exists**: enter [Repair Mode](#repair-mode).
   - **If not**: proceed with fresh setup.
2. Detect project structure:
   - Single repo or monorepo.
   - If monorepo: identify packages/projects.
3. For each project (or single project):
   - Detect language, framework, runtime.
   - Detect project type: client, service, API.
   - Scan and build `project-graph.json` (modules, key files, relationships, layers, entry points, external dependencies).
   - Auto-detect coding conventions → `conventions.json`.
     - If inconsistent patterns found: flag to user, ask them to pick.
   - Detect test framework and tooling.
4. Create files:
   - `meta.json` — `{ "counter": 0 }`
   - `conventions.json`
   - `project-graph.json`
   - `feedback.md`
5. Run `git init` inside `.workitems/`.
6. Add `.workitems` to project's `.gitignore` (if not already present).
7. Show progress throughout each step.

### Repair Mode:

When `.workitems/` already exists:

1. Validate each expected piece: `meta.json`, `conventions.json`, `project-graph.json`, `feedback.md`, internal git.
2. Report what's missing or broken.
3. Repair only the broken/missing parts.
4. Leave healthy parts untouched.
4a. Always sync the [Ledger](#ledger): backfill a `created` row for every WI without one, then derive `meta.json`'s counter (never lowered). Needs a stored username; without one the ledger is not started. A fresh init starts an empty ledger the same way.
5. Init is **idempotent** — safe to run multiple times.

### Storage Structure:

**Single repo:**
```
.workitems/
├── meta.json
├── ledger.jsonl              # WI numbers and who is on each WI — see Ledger
├── feedback.md
├── project-graph.json
├── conventions.json
├── todos.json
├── doc/                      # knowledge base — see Knowledge Base
│   ├── meta.json
│   ├── index.json
│   └── <slug>/<x.y.z>[-latest].kb.md
└── [yyyymmdd]/
    └── NNN_name.md
```

**Monorepo:**
```
.workitems/
├── [project-a]/
│   ├── meta.json
│   ├── ledger.jsonl
│   ├── feedback.md
│   ├── project-graph.json
│   ├── conventions.json
│   ├── todos.json
│   └── [yyyymmdd]/NNN_name.md
└── [project-b]/
    └── ...
```

---

## Project Selection

`/workitem --project [name]`

- In a monorepo, selects the project the other commands work on.
- If `[name]` is provided: select it. The choice is stored in `.workitems/active-project.json` (`{ name, setAt }`, per clone, git-ignored like `active.json`) and stays until another project is selected, across sessions.
- If omitted: show the current project and the list to pick from.
- With one project, it is used without selecting. With several and none selected, per-project commands stop with "Select a project first"; a stored name whose folder is gone is an error that lists the projects.
- `--init` (repair) and `--upgrade` still cover every project.
- In a single repo: this is implicit, no prompt needed.

---

## New Workitem

`/workitem --new [title]`

The explicit entry point into Planning mode. (Bare `/workitem` no longer enters planning implicitly — it shows subcommand help and points to `--new`.)

1. Run [Guardrail 1: Session Cleanup](#guardrail-1-session-cleanup).
2. Check `.workitems/meta.json` exists. If not, prompt: "Run `/workitem --init` first."
3. If monorepo and no project context set, run [Project Selection](#project-selection).
4. **Resolve the title.** Title = all words after `--new` up to the next flag; trimmed, surrounding quotes stripped, collapsed to a single line.
   - **Supplied** → use it. Prompt: **"Describe the task."**
   - **Missing** → Yes/No switch: **"Infer title from task description?"**
     - **Yes** → prompt **"Describe the task."**, then infer a concise title (≤ ~8 words) from the description and show it as `Title (inferred): …`.
     - **No** → prompt **"Title:"** (re-prompt on empty input), then prompt **"Describe the task."**
5. Enter **Planning mode** with the resolved title carried through Drafting:
   - Used verbatim as `{{title}}` in the WI template (no rewording of user-supplied titles).
   - Used as the slug source for the file name `NNN_<slug>.md` (falls back to `NNN_untitled.md` if the title has no ASCII letters/digits).
   - On a split, the title goes to the parent/feature WI; child WIs get derived titles.
   - The user may still change the title during Review.
6. **Store the task description verbatim** in `## Annexure/Task Description`:
   - Always the first annexure section; every line prefixed with `> ` (blank lines → `>`), so markdown inside the description (e.g. a `## ` line) cannot be mistaken for a WI section.
   - No rewording, trimming, or summarising. The header `> summary` remains the concise objective statement — the two are separate.
   - Additions made later in planning are appended, never rewritten.
   - On a split, only the parent/feature WI carries it.
   - It is a WI-level annexure: exempt from the "annexure section ↔ `annexure` tag" lint pairing.
7. Tool may prompt to start with one of the existing WIs if appropriate — user confirmation required.

---

## Free-Text Input

`/workitem we need to work on a task…`

Any input whose first word is not a `--flag` and which is not a lone WI token (`WI#NNN` / `NNN`) is free text.

1. **Never auto-route.** Nothing inside free text drives routing — a leading number (`42 things to fix`) is not a resume, and a `--flag` inside the text (`fix the --status output`) is not a command.
2. Ask (Yes/No): **"Did you mean a new WI?"**, quoting the text.
3. **Yes** → [New Workitem](#new-workitem) with **no title**; the free text is the **task description**:
   - Ask **"Infer title from task description?"** (Yes → infer; No → prompt **"Title:"**).
   - Skip the "Describe the task." prompt — the description is already given. Store it verbatim in `Annexure/Task Description`.
4. **No** → show subcommand help and stop.
5. Free text is handled in the skill, not passed through the shell to the CLI. (The CLI mirrors the behaviour for direct use: it prints the same question.)

---

## Resume Workitem

`/workitem WI#NNN` — resume triggers only when `WI#NNN` / `NNN` is the **entire** input, optionally after one number scope: `--team WI#NNN`, `--me WI#NNN`, `--user <name> WI#NNN` ([WI Numbers and Identity](#wi-numbers-and-identity)).

1. Run [Guardrail 1: Session Cleanup](#guardrail-1-session-cleanup).
2. Lookup `WI#NNN` — the number the user typed is **their personal number** ([WI Numbers and Identity](#wi-numbers-and-identity)):
   - Run `workitem WI#NNN` once; it prints the project number (`Resolved: WI#123 · [sanan] WI#007`, or a fallback note).
   - If it reports two matches: ask the user which one (AskUserQuestion), then continue with that project number.
   - From here on use the **project number** with `--team` on every command, and glob `.workitems/*/NNN_*.md` (single repo) or `.workitems/[project]/*/NNN_*.md` (monorepo) with it — file names and file contents use project numbers.
   - If multiple files match: show interactive picker.
   - If no match: report "WI#NNN not found."
3. Read the WI file and assess current status from checkboxes and logs.
4. Enter the appropriate mode based on status:
   - All tasks unchecked, no implementation logs → **Review** or **Implementation** (ask user).
   - Some tasks checked → **Implementation** (continue where left off).
   - All tasks checked, completion checks pending → **Validation**.
5. Re-run [Guardrail 2](#guardrail-2-git-state-check) if entering Implementation mode.

---

## WI Numbers and Identity

In a team project every WI has a **project number** (the file name, line 1 of the file) and, per linked person, a **personal number** (their `[user] [WI#NNN]` person line, [Identity header (v1.1.0)](#identity-header-v110)).

**Identity.** `~/.workitem/identity.json` (`WORKITEM_HOME` moves it) holds `{ username, userId?, setAt }` — the username the user will have on the portal; never taken from git `user.name`. `workitem --whoami` shows it; `workitem --whoami --set <name>` stores it (letters, digits, `.`, `_`, `-`; starts with a letter or digit). New usernames are lowercase, here and when someone new is added to a WI, because the name will become a folder and a branch; a name already stored, or already in the project's ledger, keeps its capitals. A human at a terminal running `--whoami` with nothing stored is asked once. `--login` is reserved for the portal (Chapter 5) and only explains this.

- **When to ask (agent):** at `--init` and at the first `--new` the CLI says "No username is stored yet". Ask the user for their username once (a plain question, not AskUserQuestion), then run `workitem --whoami --set <name>`. The CLI checks the name, so this is not free text passed through the shell.

**Resolution.** A typed `WI#NNN` means:

| Form | Means |
| --- | --- |
| `WI#NNN` | My personal number. If I have none, the project number, with a note. With no identity stored: the project number |
| `--team WI#NNN` | The project number |
| `--user <name> WI#NNN` | That person's personal number |
| `--me WI#NNN` | My personal number, explicitly (= `--user <myself>`) |

With a command, the scope flag can stand before the command, before the number or after it: `--commit --team WI#042`, `--commit WI#042 --team` and `--team --commit WI#042` mean the same. The number itself always comes after the command; `--team WI#042 --commit` is refused with the order to use.

- A file without person lines (v1.0.0, solo) uses its project number as everyone's personal number, so solo projects behave as before.
- **Ambiguous:** when the plain form finds my personal `WI#NNN` and project `WI#NNN` and they are different WIs, commands that change things (`--work`, `--commit`, `--group`, `--lint --fix`) refuse until `--team` or `--me` is given; read commands (resume, `--status`, `--lint`) show both.
- Output names a WI by both numbers when they differ: `WI#123 · [sanan] WI#007`.
- **The agent works from file contents, which use project numbers:** resolve what the user typed once ([Resume Workitem](#resume-workitem)), then always pass `--team` with the project number.
- The connect web view and its URLs use project numbers only.

Code that needs to know who is using the tool calls `currentUser()` (`utils/identity.js`): `{ username, userId, source }` or null. `source` is `"whoami"` until the cloud service can sign people in.

### People on a WI

`--assign`, `--add-coworker`, `--add-reviewer` `<user> WI#NNN` add a person; `--unassign <user> WI#NNN` removes one; `--reassign <from> <to> WI#NNN` swaps one person for another in the same role. The WI number is read like any other (personal by default; the agent passes `--team`), and these commands change things, so an ambiguous number is refused.

Each change, in one step:
1. Refusals first, before anything is written: no stored username (the change must say who made it), no ledger (run `--init`), an invalid username, a user already on the WI (use `--reassign`/`--unassign`), removing someone not on it, and removing or changing the **owner** (never allowed).
2. A v1.0.0 WI is upgraded to the v1.1.0 header (`WI#NNN`, the owner line from the ledger's `created` row, version 1.1.0) and a Logs row says so — the same helper WI#005's bulk upgrade uses.
3. A ledger event (`assigned`, `co-worker-added`, `reviewer-added`, `unassigned`) with `by` = the stored username. An added person gets their next personal number in this project.
4. The header's person lines, kept in order: owner, assignees, co-workers, reviewers (`since` = today, IST).
5. A Logs row ("assignee reassigned from ana to raj (their WI#004) by sanan").
6. One `.workitems/` commit of the WI file and the ledger.

A removed person's personal number stays in the ledger and still finds the WI, with the note "no longer on this WI". `--lint` checks the header against the ledger; the Logs table is free text and is not compared. The connect WI page shows the people, their history from the ledger, and a resume command with the viewer's own number (`/workitem --team WI#NNN` when they are not on the WI).

### Ledger

`.workitems/ledger.jsonl` (`.workitems/<project>/ledger.jsonl` in a monorepo) — one JSON object per line, append-only, never edited, committed with the aux files:

```json
{"event":"created","wi":"WI#019","user":"sanan","userId":"","personal":"WI#019","by":"sanan","at":"2026-12-21T15:02:00+05:30"}
```

- Events: `created`, `assigned`, `co-worker-added`, `reviewer-added`, `unassigned`. `userId` stays empty until the portal. The people on a WI = replay of its events in order.
- **Project number** = highest seen (ledger, files on disk, `meta.json` counter) + 1. **Personal number** = the user's highest personal number in this project + 1. Nothing is ever reused; `meta.json`'s counter is derived (written after each allocation, for display).
- Started by `--init` (repair backfills existing WIs: owner = the file's owner line, else the stored username with personal = project number; `at` = the WI's header time). Before that, numbers come from the counter as before and new WIs stay v1.0.0.
- **Who allocates:** terminal drafting runs `workitem --next-id [title]` and uses the printed line 1, owner line and schema — never edit `meta.json` by hand. Planning confirm (web and `--plan --confirm`) allocates the same way and rewrites the draft's header.
- Allocation across clones (push race, offline reserved blocks, `merge=union`) comes with WI#018.

---

## Commit Workitem

`/workitem --commit <WI#NNN | NNN> [--message <msg>]`

1. Run `--lint` on the WI first. If errors, abort and show lint report.
2. Run `git status` inside `.workitems/` to show what's changed.
3. Stage the relevant WI file(s) and supporting files (`meta.json`, `ledger.jsonl`, `todos.json`, etc.).
4. Show the user what will be committed.
5. Commit to the `.workitems/` internal git with a descriptive message.
6. The tool writes only to the `.workitems/` git — here, and in automatic commits (aux files, planning confirm, docs, KB Lab, `--unguard`). It never writes to the project git.

---

## Rebase Project Graph

`/workitem --rebase`

1. Read the current `project-graph.json`.
2. Scan the project codebase for changes since the graph was last updated.
3. Diff the current state against the graph.
4. Patch differences:
   - New modules/files → add to graph.
   - Removed modules/files → remove from graph.
   - Changed relationships → update.
5. If structural changes detected (new package in monorepo, new framework):
   - Flag to user: "New package `packages/admin` detected. Run `/workitem --init` to add it."
   - Do NOT auto-fix structural changes.
6. Update `conventions.json` if new patterns detected.

---

## Revise

`/workitem --revise` — catch up with everything that changed since the last revise, including work done outside the workitem flow (another agent, manual commits).

1. Rebase the project graph (same as `--rebase`).
2. Using read-only git on the project repo, list commits and changed files since the baseline in `meta.json → revise.sha`. A commit whose message has no `WI#NNN` is marked `!` (unattributed). First run: show recent commits and set the baseline.
3. List uncommitted changes (excluding `.workitems/`).
4. Knowledge base impact: stale docs, dependencies without a doc.
5. Record the new baseline: `meta.json → revise: { sha, at }`.

Agent follow-up:
- Read each unattributed commit (`git show`) and summarise what changed and why it matters to existing WIs and docs.
- Offer, do not run: `--doc --revise stale`, `--doc <name>` for new dependencies, `--new` for follow-up work.
- Never modify the project repo (Guardrail 3).

`--revise` combined with `--doc` revises docs instead — see [Knowledge Base](#knowledge-base).

---

## Knowledge Base

`.workitems/doc/` holds knowledge-base (KB) modules the agent writes for the project. Purpose: the agent **identifies the technologies and subjects the project depends on and learns them fresh from current sources**, instead of relying on pre-trained knowledge, and records what it learned so later work (and `connect`) can use it.

### What gets a doc
Every critical: library / framework, internal service, external service, business case, case study, project rule. `kind` is one of: `library`, `framework`, `service-internal`, `service-external`, `business-case`, `case-study`, `project-rule`, `other`.

### Layout and versions

```
doc/
├── meta.json             # { schema, staleAfterDays: 90, groups: { <name>: { description, createdAt } } }
├── index.json            # generated on every doc write — slug -> title, kind, groups, latest, versions, updated, path
└── react/
    ├── 0.0.1.kb.md       # earlier draft, kept for comparison
    └── 0.0.2-latest.kb.md
```

- A doc is a folder of drafts `x.y.z.kb.md`. Exactly one carries `-latest`.
- A new doc starts at `0.0.1-latest`. Each revise copies the latest to the next version (`--bump patch|minor|major`, default patch) and moves `-latest`. Old drafts are never edited.
- Slug: lower-case name, `@scope/pkg` → `scope-pkg`.

### KB file (minimum template — `templates/v1.0.0/kb.md`)

````
# <Title>

```json kb-meta
{
  "slug": "react", "title": "React", "kind": "library", "groups": ["frontend"],
  "version": "0.0.2", "created": "<IST>", "updated": "<IST>",
  "subject": { "name": "react", "version": "18.3.1" },
  "basedOn": "0.0.1"
}
```

> One-paragraph summary.

## Sources        (table: # | Resource | Link | Accessed)
## Knowledge
## Project Usage  (how this project uses it — file references)
## Pitfalls
## Changelog      (table: Version | Date | Change)
````

- `subject` is set for libraries/frameworks: the package name and the version the knowledge covers. It drives staleness checks.
- `groups` are tags; the meta block is the source of truth for a doc's groups. Group definitions live in `doc/meta.json`.

### Writing a doc (agent)
1. `--doc <name> --kind <k>` scaffolds the file.
2. Find the version the project uses (manifest, lockfile, `node_modules`).
3. Research from current, primary sources: official docs, release notes / changelog for that version, API references, service contracts. Use WebSearch / WebFetch. For internal subjects, read the code and existing WIs.
4. Fill every section. Every non-obvious claim must trace to a `Sources` row. Record access dates.
5. Set `subject.version` and the summary. Commit happens automatically for scaffold/revise; content edits are committed with the next aux commit or `--commit`.

### Architecture decisions

Every project has one doc for its decisions: `doc/architecture-decisions/` (kind `project-rule`, template `templates/v1.0.0/kb-decisions.md`). It is read before planning and updated when a WI closes.

- **One row per decision:** number, decision, why, what was not chosen, source. One table per topic, headed Built (in the code) or Planned (agreed, not written yet); undecided points go under Open.
- **What belongs here:** a decision that limits later work, such as structure, storage, formats or security, or a rejected way that someone may suggest again. The full discussion stays in the WI's Debate Log; the row links to it.
- `(user)` marks a decision the user made in a discussion.
- Numbers are never reused. A replaced decision keeps its row and names the one that replaced it.
- A reason that isn't written down anywhere is "unknown", never a guess.
- When a WI builds a planned decision, move the row to Built.

### Commands

| Command | Behaviour |
| --- | --- |
| `--doc` | List docs (kind, latest draft, updated, groups, flags: stale / template problems), groups, project dependencies with no doc |
| `--doc <name> [--kind k] [--title "t"]` | Create the doc (refuses if it exists — use revise) |
| `--doc architecture-decisions` | Create the project's decisions doc, from its own template |
| `--doc --group <name> [--describe "d"]` | Define or update a group (the user's own name and definition) |
| `--doc --group <name> <slug>...` | Tag docs with the group (creates the group if needed) |
| `--doc --revise` | Print the option list; agent asks the user which to revise (multi-select) |
| `--doc --revise <selector>... [--bump l]` | Create the next draft for every matching doc |
| `--doc --diff <slug> [from] [to]` | Diff two drafts (default: previous vs latest) |

Revise selectors (combinable): `all`, `stale`, `dependencies` (docs whose subject is a current project dependency), `kind:<k>` or plural aliases (`libraries`, `frameworks`, `services`, `internal-services`, `external-services`, `business-cases`, `case-studies`, `rules`), `group:<name>` or a bare group name, or a doc slug.

### KB Lab (web view: Docs → KB Lab)
Learn a subject with the agent in the browser and save it as a KB doc.

- **New subject:** name, kind and an optional brief (what the doc should cover). The draft starts from the KB template.
- **Revise in Lab** (button on every doc page): the draft starts as a copy of the doc's latest version; the *Changes* tab shows the diff against it.
- **The agent** researches current, primary sources (official docs, release notes for the version the project uses, type definitions, advisories) with WebSearch/WebFetch, checks how the project uses the subject, and writes `draft.kb.md`. Every claim should trace to a Sources row. It adds one Changelog row with the version `next`.
- **Save to KB** is enabled when the draft has a kb-meta block, Sources and Knowledge sections, at least one source and a real summary. The server (not the agent) writes `doc/<slug>/0.0.1-latest.kb.md` (new) or the next version (`--bump patch|minor|major` in the page; the previous draft loses `-latest`), sets version, dates and `basedOn`, turns the `next` Changelog row into the real version, rebuilds `doc/index.json` and commits. A revision is refused if the doc has moved on since the lab started.
- **Sessions** live in `doc/.lab/<yyyymmdd-xxxxxx>/` (git-ignored), resumable, with their cost shown. *Discard* deletes one.
- **Agent sandbox:** `claude -p --restricted --tools Read,Glob,Grep,Edit,Write,WebSearch,WebFetch` inside the session folder: writes only its draft (`Edit(./**)`), reads the project, `.workitems/` and the tool's spec, may search and fetch the web. No commands, no MCP, Claude settings files ignored. Web access is enabled in the Lab only.

### Staleness
A doc is stale when `updated` is older than `staleAfterDays` (default 90, set in `doc/meta.json`), or when the project's installed version of `subject.name` differs from `subject.version` in major or minor.

---

## Connect

One shared local server for every project on the machine. `/workitem --connect` registers the current project, starts the server in the background if it is not running, and opens `http://workitem.localhost/?projId=<project id>` (see [Named URL](#named-url) for when a port or `localhost` is used instead).

| Command | Behaviour |
| --- | --- |
| `--connect [--port n] [--no-open]` | Register this folder's project(s), start the server if needed (default port 4560, next free port if taken), open the page. Monorepo root: registers every project and opens the project list |
| `--connect --list` | Server state (active / hibernating), each lifetime value with its source (preset / user / env), the earliest stop time, and all registered projects (missing folders flagged) |
| `--connect --stop` | Stop the shared server now (normally not needed — see Lifetime). Token and port are kept |
| `--connect --foreground` | Run the server in this terminal (debugging) |
| `--connect --keep-alive <HH:MM-HH:MM\|off>` | Daily window (local time, may cross midnight) in which the server never stops |
| `--connect --idle-stop <hours\|0>` | Hours idle outside the window before the server stops (`0` = never) |
| `--connect --hibernate-after <seconds>` | Seconds with no page before the server hibernates (at least 10) |
| `--connect --lifetime-reset [key]` | Remove your value for `keep-alive`, `idle-stop` or `hibernate-after` (no key: all) so the preset applies again |
| `--connect --port80 <on\|off>` | Whether the server listens on port 80 for the named URL (default on). Applies when the server next starts |
| `--connect --hosts <add\|remove\|status>` | Add, remove or check the optional hosts file entry for `workitem.localhost` |
| `--connect --reset-token` | Rotate the connect token (see Security) |

### Named URL

The portal answers at `http://workitem.localhost/`. The name needs no DNS or hosts entry in Chrome, Edge and Firefox, and `.localhost` is reserved for local use, so it can't clash with a real site.

| Name expected to resolve | Port 80 listener | `--connect` opens |
| --- | --- | --- |
| yes | up | `http://workitem.localhost/` |
| yes | not used | `http://workitem.localhost:<port>/` |
| no | any | `http://localhost:<port>/`, with a tip about `--hosts add` |

- `http://localhost:<port>/` always works; `--connect` prints it as the fallback. A server started by an older version is opened there until it restarts.
- **Port 80:** after the main port is up, the server also listens on `127.0.0.1:80`. It first tries to connect there and leaves the port alone if anything answers. A busy or denied port is never fatal: `connect.json` records `httpPort` (null when not used) and `httpPortReason`, and `--connect --list` prints the reason and the fix. macOS and Linux may refuse port 80 to normal users; the server is never run as root.
- **`--port80 off`** frees port 80 for another local server. It is saved as `port80` in `connect-settings.json`; lifetime changes and resets keep it. `WORKITEM_CONNECT_HTTP_PORT` (tests) overrides it: another port number, or `0` for no listener.
- **Name expected to resolve:** always on Windows and Linux; on macOS only when the system resolver returns a loopback address, since Safari may rely on it.
- **`--hosts`** is opt-in and only needed when a browser can't resolve the name. It manages one marked block in the system hosts file, saves the previous version as `hosts.workitem-backup` beside it, and refuses to add when another line already maps the name. It never elevates: without permission it changes nothing and prints the command to run as administrator or with `sudo`. **Agent:** run `add` or `remove` only when the user asks for it, and pass on the admin command it prints instead of elevating.
- Browsers keep data per address, so open tabs, unsent drafts and page settings on `localhost:<port>` don't carry over to the named URL.

### Lifetime
- Each open page holds one presence stream (`GET /api/presence`, server-sent events). An open stream or a running API request (e.g. a chat answer) counts as activity.
- **Hibernate, don't exit.** After `hibernate-after` seconds (preset **30**) with no open page and no running request, the server **hibernates**: it closes its file watchers and drops the transcript cache, but keeps listening with the same token. The next page or `/api` call wakes it (`active` again; watchers come back when a page subscribes) — no reload.
- **Stop only after a long idle.** The process exits once it has been idle for `idle-stop` hours (preset **8**, `0` = never) **outside** the optional daily **keep-alive window** (e.g. 09:00–19:00, local time, may cross midnight). Inside the window it never stops (hibernation still happens); idle time inside the window does not count toward stopping. `--stop`, a reboot or a tool update still stop it.
- **Why a long hard-stop and not "until the last tab closes":** sleeping laptops, browser sleeping tabs / Memory Saver and network blips also close the presence stream, and the server cannot tell a sleeping tab from a closed one. Hibernation is cheap, so a long idle-stop is the closest safe version.
- A freshly started server waits 60 seconds for its first page (browser start-up) before hibernating or stopping.
- Closing the last tab, quitting the browser or the machine sleeping all close the stream, so no beacon or heartbeat is needed (both are unreliable: beacons are often not sent when a tab is killed, and timers are throttled in background tabs). Hibernation does not need one either.
- **Timers:** one `unref()`'d lifecycle tick (every 5s, `connect/server/lifecycle.js`) handles hibernate, idle-stop, the window and the config re-read; deadlines are wall-clock times compared on each tick, so they stay right after the machine sleeps. No hour-long `setTimeout`.
- `/healthz` and the presence `hello` event report `state` (`active` / `hibernating`) and `stopsAt` (null inside the window, while a page is open, or when idle-stop is 0); the page footer shows "Server: active · stays alive until 19:00" or "· stops after 8h idle".
- **Lifetime config = preset + your config, merged:**

  | Layer | Where | Written by |
  | --- | --- | --- |
  | Preset | `connect/server/lifetime-preset.json` (`hibernateSeconds`, `idleStopHours`, `keepAlive`) | releases only — never at runtime |
  | User config | `~/.workitem/connect-settings.json` — **only the keys you changed** | `--keep-alive` / `--idle-stop` / `--hibernate-after` / `--lifetime-reset`, or page Settings ⚙ › Server lifetime (`GET`/`POST /api/connect/settings`) |
  | Env | `WORKITEM_CONNECT_IDLE_SECONDS` (hibernate, `0` = never), `WORKITEM_CONNECT_IDLE_STOP_HOURS` | the shell (tests, debugging) |

  Effective value = preset, overridden key by key by the user config, then by env. A running server re-reads it every minute (immediately after a Settings save), so no restart is needed. Because the user file stays sparse, a release that changes a preset reaches every key you never set, and an update never overwrites what you did set. Invalid keys in the user file are ignored with a warning in `connect.log`. Settings apply to the shared server — all projects and browsers.
- **The page reconnects by itself** (`keepPresence` in `connect/client/lib/api.js`): while the stream is down the banner says "Reconnecting…" and the browser retries; when the stream closes for good the page polls `/healthz` (2s, 4s … 30s) and reopens presence as soon as the server is back with the same token — no reload, nothing lost. Waking a hibernating server needs no user action. Only after 30s without a server does the banner say "Server stopped — run `workitem --connect`; this tab reconnects by itself". Token and port persist (see Security), so a restarted server answers the old tab at the same URL; if the token really changed (`--reset-token`) the page saves unsent text, says "Server restarted with a new key — reloading, your text is kept" and reloads once.
- **Version check:** the server remembers the version it started with and compares it with the version installed on disk (`/healthz`). If the tool was updated while it was running, pages show "The connect server is running vX, but vY is installed" instead of failing on missing routes. Installing a new version (`install.js`, also run by `npm run release`) stops a connect server that runs from the installed skill before the swap and starts it again after (servers running from another copy are left alone); open pages reload themselves.
- Sessions should not run `--connect --stop` routinely: the server is shared, so one project's stop closes the page for all of them.

### Project identity and the global registry
- Every project has a **project id** and a **name** in `.workitems/meta.json` (`projectId`, `projectName`). The id looks like `<slug>-<6 hex>` (e.g. `shop-api-0fe185`), never changes, and is what the URL carries (`?projId=`). The name is for display and can change.
- `--init` assigns the id (new projects and repair mode) and fixes it: missing or malformed id → new id; a copied folder whose id is still used by the original → new id; a moved project → registry path updated. `--init --name "<name>"` sets the name; in a monorepo use `--name "<project>=<name>[,<project>=<name>]"`.
- The global workitem home (`~/.workitem/`, override with `WORKITEM_HOME`) links ids to folders: `projects.json` (registry), `connect.json` (running server pid and ports), `connect-session.json` (token and last port, kept across restarts), `connect-settings.json` (your lifetime values and `port80`), `connect.log`.
- `--connect` only registers projects that already have an id; it never rewrites `meta.json`.

### What it shows

**Home** (no project in the URL):

| Page | Content |
| --- | --- |
| Projects (`#/`) | Every registered project (name, id, folder, last opened), then **Workitem**: what the tool is, the flow, what it offers (Scratch links to its section in the Guide), main commands with copy buttons, *Read more* and *Ask about Workitem* |
| Remotes (`#/remotes`) | The git hosts this machine can reach ([Remote](#remote)): kind of access, last test, *Test*, public key with *Copy* and the page to add it. *New key* makes a key first, *Connect a repo* checks the access and leads through what is missing. Needed only to share workitems |
| Guide (`#/doc`) | This spec (its § Commands is the command reference), with a contents list; `#/doc?section=scratch` opens a section |
| Ask the agent (`#/ask`, `#/ask/<scratch>`) | A general saved chat ([Scratch](#scratch)) that can also answer questions about Workitem from this spec. The *Ask about Workitem* buttons open it |

**Project** (`?projId=<id>`):

| Page | Content | Source |
| --- | --- | --- |
| Overview | WI counts, status bar (click → filtered list), active WIs with next task, recently changed, blocked work, stale docs, project meta, conventions, todos, feedback | `meta.json`, `project-graph.json`, `conventions.json`, `todos.json`, `feedback.md` |
| Workitems | Sortable, filterable list (status, group, text; kept in the URL) with next task, blocked count, last changed | WI files, `group.json` |
| WI page | **Rich view** or **Document view** (switch; remembered, or `?view=rich\|doc` in the URL). Actions: copy resume command, open in editor, ask about this. Tiles: items, checks, next task, blocked, tokens spent, last changed | WI file, `todos.json`, `group.json`, transcripts |
| Docs | Filter by kind, group, stale; source count; doc page has draft selector, line diff, copy revise command, open in editor, ask about this | `doc/` |
| Search | All words must match; every WI file and the latest draft of every doc | WI files, `doc/` |
| Project graph | Module dependency graph, WI execution chains (prev/next), external dependencies | `project-graph.json`, WI headers |
| Token usage | Tokens by WI, by day and by session; chart or table | Claude Code transcripts in `~/.claude/projects/<encoded project path>/` |
| Ask the agent (`#/chat`, `#/chat/<scratch>`) | Saved chats about past work and project knowledge ([Scratch](#scratch)); `#/chat?ask=<text>` starts a new one with that text | local `claude -p` |

### Rich WI view
Built from the WI format itself (the linter's parsers, `connect/server/wi-structure.js`):
- Work-items as collapsible groups with progress; sub-items indented by level; kind, priority and annexure badges.
- Each open item is **done**, **open** or **blocked**. Blocked = depends on an unfinished item that is not its own ancestor (a dependency on one's parent means "part of", not "wait for"); blocking passes down to the item's children. The **next task** is the first open item with no open children.
- Dependency table with states, annexures (first one open), completion checklist, logs as a timeline, deferred TODOs for this WI (`todos.json`, with editor links), completion note.
- Links: `#wi-…` anchors scroll within the page (they never change the route); relative links open the project file in the editor (`vscode://file/…`); `WI#NNN` links open that WI.
- All tables scroll horizontally inside their card and use alternating row shading.

### Branding and themes
- Logo, app icon and favicons live in `connect/client/public/brand/` and `connect/client/favicon.ico`; they are cut from the logo sprite by `tools/brand/build-brand-assets.ps1` + `tools/brand/build-favicon.js`.
- The header and footer show the app icon with "Workitem" as live text styled like the logo (dark "Work", purple "item"), so it reads on every theme. Home and the Guide use the full logo (a light-text version on dark backgrounds).
- Themes: **Light**, **Dark**, **Brand** (the logo's purples: `#4e09cf`, `#923ffb`, lavender `#b794ff`, surfaces `#140a33`–`#29155f`). The ◐ button cycles light → dark → brand; Settings also offers "Match system".

### Live refresh, settings, shortcuts
- **Live refresh:** while a page for a project is open, the server watches that project's `.workitems/` (changes inside `.git/` are ignored) and pushes `changed` on the page's presence stream (debounced). The page re-renders in place, keeping scroll position and expanded sections. Chat, search and pages where you are typing show an **Updated — refresh** button instead. **↻** (or `r`) refreshes by hand.
- **Settings (⚙, per browser):** editor for "Open in editor" and project-file links — VS Code, VS Code Insiders, Cursor, Windsurf, Zed, JetBrains, or *copy the path*; live refresh on/off; collapse the left navigation on/off; theme; text size.
- **Text size** (A−, A, A+ in Settings): 14, 15, 16, 18 or 20 px for body text, 15 by default; all other text keeps its proportion to it. It changes the page at once, is shared by all projects in this browser and is applied before first paint. Text in charts and the project graph keeps its size. In `styles.css` every text size is `calc(<px at 14> * var(--text-size) / 14)`.
- **How a chat scrolls** (scratches, planning and Lab conversations; `connect/client/lib/chat-scroll.js`): a sent message goes to the top and the answer grows below it; of a message taller than half the view, the last lines are shown. Nothing moves while you read. **↓ More below** shows while there is text below the visible part and goes to its end. A chat opens at its last question, or at its end when the last answer fits.
- **Left navigation:** every link has an icon. The toggle at the bottom of the nav (or `[`) collapses it to an icon rail (labels become tooltips and stay readable by screen readers) and expands it again; the choice is kept per browser and applied before first paint. Below 900px wide the nav is always the rail, and the toggle opens the full nav as an overlay that closes on a link click, Esc or a click outside (not saved).
- **Keyboard (`?` lists them):** `/` search · `g o` overview · `g w` workitems · `g d` docs · `g p` graph · `g t` tokens · `g a` ask · `g h` home · `g g` guide · `r` refresh · `[` collapse/expand the left nav · `Esc` close a dialog or the nav overlay. In the `@` mention picker: `↑`/`↓` move · `Enter` or `Tab` pick · `Esc` close; `Enter` doesn't send while the picker is open. The list of `/` commands in a scratch or a plan has the same keys.
- **Docs "Mentioned in":** WIs whose text mentions the doc's slug, title or package name as a whole word (case-insensitive).
- **Unsent text autosave** (`connect/client/lib/drafts.js`): every chat box (scratches, planning and Lab conversations) and the new-plan description and new-Lab brief are saved while you type (500 ms debounce, and when the tab is hidden or closed) under a stable key `connect-draft:<projId|home|scratch>:<view>:<field>[:<session or scratch id>]`, so every scratch has its own. After a refresh the text comes back into an empty field with "Restored unsent text · Discard" (a prefilled "Ask about this" question wins). A draft is cleared once the server accepts the message (or the plan/Lab session is created); if a send fails, the text goes back into the box. Drafts older than 7 days are pruned; text over 100 KB is not saved.
- **Message composer** (`connect/client/lib/composer.js`): the input of every chat box and of the new-plan description. In a chat, Enter sends and Shift+Enter adds a new line; in the plan description Enter adds a new line and the button submits. Attachments and mentions plug into it (next section).
- **One tab per project:** `--connect` opens the page with `&launch=<nonce>`. The new tab asks on `BroadcastChannel("workitem-connect")` for a tab with the same project (or the home page); an open tab answers within 500 ms, reconnects its presence, flashes its title and focuses itself where the browser allows, and the new tab closes itself. If the browser refuses to close it, it shows "Already open in another tab" with **Use this tab instead**. With no answer the new tab drops `launch` from its URL and carries on (`connect/client/lib/handoff.js`).

### Copy, navigation, attachments and mentions

| Feature | Where | State |
| --- | --- | --- |
| **Click to copy** | A copy button on every rendered code block and outermost quote: chats, WI rich and document views, docs, guide, plan drafts, KB Lab. "Copy message" on chat messages copies the markdown source | available |
| **Collapsible navigation** | The left nav of the project and home pages, with an icon per link ([Live refresh, settings, shortcuts](#live-refresh-settings-shortcuts)) | available |
| **Attachments** | Every scratch, the plan chat and the new-plan description: files (Attach button, paste a screenshot, drag and drop) and `http(s)` links, shown as removable chips. The agent gets the files' paths and reads them; links are references only, it has no web access | available |
| **`@` mentions** | The same inputs: `@` opens a picker of registered projects, this project's WIs, docs and plans (open ones first; in a scratch also the plans of its attached projects), and scratches with their topics; `@<project>/` lists that project's. Tokens: `@WI#NNN`, `@doc:<slug>`, `@project:<projId>`, `@plan:<session>` (a planning session), `@<projId>/WI#NNN`, `@<projId>/doc:<slug>`, `@<projId>/plan:<session>`, `@scratch:<id>`, `@scratch:<id>#<topic id>` (project numbers; typed by hand works too; not inside code). What a scratch or plan mention gives: [Mention a chat or a plan](#mention-a-chat-or-a-plan). The server gives the agent the paths, and read access to another project's `.workitems/` (never its code) for that turn; a planning session keeps it, and in a scratch `@project:<projId>` attaches the project. Sent mentions show as links | available |

Files are uploaded as soon as they are added (on the new-plan form: when planning starts).

### Planning (`#/plan`)
Plan a new WI with the agent in the page: **Plan → Debate → Draft → Review → Confirm**.

- **From a chat:** `/plan` in a scratch starts a plan from its topics, or adds to an open one ([From a chat to a plan](#from-a-chat-to-a-plan)). What was approved there waits in `session.json` (`waiting`) and is sent once, when the plan is opened; until then Confirm is refused. `sources/<scratch>.md` in the session folder holds the messages behind it, and `sources` in `session.json` which ones the plan has. The agent is told not to cite them.
- **To a chat:** `/scratch [title]` in the message box opens a chat to think something through, with the unsent text of the box, and `/plan` there comes back ([From a plan to a chat, and back](#from-a-plan-to-a-chat-and-back)). Meanwhile the plan shows "Paused: thinking in …" (`paused` in `session.json`). It is a notice, not a lock: messages, drafts and Confirm keep working.
- **Name:** every plan has one: the title you typed; without it, that of the first workitem it became, of its first draft, or the first line of the description. Only what you type is stored as `title` in `session.json`; the draft's title is `draftTitle`, stored when the agent's turn ends.
- **Rename** with the pencil next to the name, at any time until the plan is confirmed, also while the agent is answering. `Enter` saves, `Esc` cancels, an empty field goes back to the automatic name. A draft with another title gets the new one with your next message to the agent; the page says so until then. Confirm takes the titles of the drafts.
- **Start:** title (optional) and task description. The description is sent as the first message and kept verbatim for `Annexure/Task Description`.
- **Attachments:** files and links added to the description or the chat are listed in the draft's `Annexure/Attachments`, never merged into the verbatim Task Description. Confirm copies the files a draft links to into `[yyyymmdd]/NNN_assets/`, rewrites the links and commits them with the WI; *Discard* deletes them.
- **Debate:** the agent offers approaches as a `wi-options` block (cards with pros/cons and a recommendation) and quick questions as `wi-question` blocks (buttons). A click is sent as the user's reply. Only the latest unanswered block is clickable.
- **Draft:** *Draft now* asks the agent to write `D1.md`, `D2.md`… (split by size limits). The right-hand panel shows each draft in the rich or document view, updated live as the agent writes, with lint results. The linter's safe auto-fixes run before linting; *Ask the agent to fix* sends remaining errors back.
- **Confirm:** enabled when every draft lints clean. The server — not the agent — assigns WI numbers (never at or below an existing WI file), rewrites placeholder ids `#9001…`/`WI#9001…` and the date, writes `[yyyymmdd]/NNN_title.md`, applies lint fixes, adds a Logs row, updates `status.json`, links the WIs to the current branch (unless restricted) and commits them (with `.workitems/.gitignore`) to the `.workitems/` repo.
- **From the terminal:** `workitem --plan` lists sessions, `workitem --plan <session>` shows the drafts, lint and the WI numbers they would get, and `workitem --plan --confirm <session>` does exactly what the page's Confirm does (same code). `--plan --discard <session>` deletes a session. `<session>` may be the last 6 characters of its id.
- **Agent lock:** while the agent is writing, the session folder holds `.agent.lock` (with the server's pid). Confirm and Discard — from the page or the CLI — are refused until it is gone (a lock from a dead process is cleared automatically).
- **Sessions** live in `.workitems/drafts/<yyyymmdd-xxxxxx>/` (`session.json` + drafts), git-ignored. They can be resumed; *Discard* deletes one. Each shows its cost.
- **Agent sandbox:** `claude -p --restricted` run *inside* the session folder: writes only there (`Edit(./**)`); reads the project, `.workitems/` and the tool's spec/templates via `--add-dir`; no commands, no web, no MCP; user/project/local Claude settings ignored. Project code and real WI files are never writable by the agent.
- Today a session plans a WI (`kind: "wi"`); epics, stories and a kanban board are planned as further kinds.

### Token attribution
Usage is counted once per API response (transcripts repeat a response across lines). Within a session, a response counts toward the `WI#NNN` most recently mentioned in a user message or the agent's text; before any mention it is unattributed. This is a heuristic and the page says so. The page counts the sessions that ran in the project's folder; chats, plans and the KB Lab run in their own folders and show their own cost instead.

### Chat
Every chat is a saved scratch: what the user sees is in [Scratch](#scratch). How it runs (`connect/server/scratch.js`):
- Each turn runs `claude -p --output-format stream-json` in the scratch's own folder with `--allowedTools Read,Glob,Grep`, Bash/Write/Edit/web tools disallowed, and `--strict-mcp-config` (no MCP servers). `--add-dir` gives read access to the current project's folder and to the `.workitems/` of every attached project; on Home, to the tool's folder. The system prompt names them and describes the `.workitems/` layout.
- The server saves the user's message before the agent starts and the answer when it ends. Follow-ups resume the same Claude Code session (`--resume`), whose id stays on the server.
- Claude Code deletes old sessions (after 30 days by default). When resuming fails because the session is missing, the server starts a new one once, in the same request, with the summaries of the chat's topics, the latest messages (up to 20, or 30,000 characters) and the path of `messages.jsonl`; the chat shows "Continued in a new agent session". Other errors are shown as they are.
- One turn at a time per scratch (`.agent.lock`): a second tab gets "The agent is still working", and deleting is refused meanwhile. Closing the page or *Stop* ends the agent; what was answered so far is saved as "Stopped".
- Routes, the same for Home and project pages (`?projId=` is the page's project): `GET`/`POST /api/scratch`, `GET`/`POST`/`DELETE /api/scratch/:id` (`POST`: `title`, `keep`), `POST …/projects`, `DELETE …/projects/:projId`, `POST …/message`, `…/attachments`; for marks `POST …/marks` (`label`, `after`: a message id), `POST`/`DELETE …/marks/:line`, `POST …/topics/:topic` (`label`) and `POST …/topics/:topic/summary`; for `/plan` `POST …/plan-text` (the summary; creates nothing), `POST …/plans` (a new plan or an update), `POST …/plans/link` and `DELETE …/plans/:projId/:session` (`connect/server/scratch-plan.js`). `/scratch` in a plan is `POST /api/plan/:id/scratch` (`title`, or `scratch` to reopen one). `POST /api/plan/:id` (`title`) renames a plan.
- A mentioned scratch is copied, without its skipped parts, to `mentioned/` in the folder of the chat or planning session that mentions it (`connect/server/scratch-mention.js`), again with every mention. The agent gets the path of the copy.
- For a linked plan the scratch keeps the brief and what its agent has seen of the plan (number of messages, hashes of the drafts). The next message tells the agent what is new.
- Topic summaries (`connect/server/summary.js`) are separate runs with `--tools ""` and `--no-session-persistence`; a very long topic is read in parts. They go on when the page is closed.
- Uses the user's Claude Code login; each answer is billed like any Claude Code request. Override the binary with `WORKITEM_CLAUDE_BIN`.

### Security
- Binds to `127.0.0.1` only: the main port, plus port 80 for the [named URL](#named-url) when it is free (same handler, token and checks). Rejects requests whose `Host` is not localhost or exactly `workitem.localhost` — no wildcard, so other `*.localhost` names get 403 (DNS rebinding).
- Every agent the web view starts (chats, planning, KB Lab) runs `claude -p --restricted`: your user/project/local Claude settings are ignored (so the project's `Write(.workitems/*)` / `Bash(...)` allow rules don't apply), command-running tools are removed, and file tools are confined to its working folders. The chats get only Read/Glob/Grep; planning additionally gets `Edit` inside its own draft folder.
- Every `/api` call needs the connect token injected into the page; other sites cannot read the page, so they cannot call the API.
- The token **persists** in `~/.workitem/connect-session.json` (user-only permissions, same trust level as `projects.json`) with the last port, so a restart keeps open tabs working. This does not widen exposure: the server still binds to 127.0.0.1 and checks `Host`. `--connect --reset-token` revokes it: a new token, a running server restarts on the same port, open pages reload once. `--connect --stop` keeps it.
- Project routes need `?projId=`; unknown ids get 404, moved/deleted projects 410.
- Read-only: no endpoint writes to `.workitems/` or the project, except planning (its session folder, also from a scratch with `/plan` or a scratch mention, and the WI files on Confirm) and the KB Lab. The remote routes below change only the git config of `.workitems/` clones.
- **Remotes** (`GET /api/remotes`, `POST /api/remotes/key`, `/setup` and `/test`) belong to the machine, not to a project. They reach the network, write `~/.workitem/remotes.json` and `~/.workitem/.ssh/`, and set or remove `core.sshCommand` in the `.workitems/` gits of registered projects. They run the same code as `--remote`, without a shell and without prompts, one setup at a time (409 otherwise). An answer holds the public key and the path of the private key, never its content. Agents get no access to `~/.workitem/.ssh/`.
- **Attachment uploads** are the only routes that store a user's files: `POST /api/plan/:id/attachments` and `POST /api/scratch/:id/attachments` (`DELETE …/:attId` removes one that wasn't sent, `GET …/:attId` shows one). Plan uploads go to `.workitems/drafts/<session>/attachments/`; chat uploads to `~/.workitem/scratchpads/<id>/attachments/`, never into the project, deleted with the scratch. Limits: 10 MB per file, 10 files and 25 MB per message, and an allow-list of image, text, data and source types. They need the same token and `Host` checks as every route. Files are sent back with `nosniff`; only images are shown in the page, everything else is a download. `GET /api/workitems/:id/assets/:file` serves only names that the WI's `NNN_assets/` folder lists.
- **Scratches** are plain files in the user's `~/.workitem/scratchpads/`, on this machine only. Ids are checked before they become a path. An agent never gets the folder of another scratch, only a copy of what was mentioned, without the skipped parts; in planning that copy is in the session folder in `.workitems/drafts/`, and the agent is told not to name or link it.
- Unsent-text drafts stay in the browser's `localStorage` — never sent to the server — and are pruned after 7 days.

### Code layout
```
connect/
├── server/            # node:http, no dependencies; runs under Node or Bun
│   ├── hub.js         # shared server entry point (started detached by --connect)
│   ├── lifecycle.js   # active → hibernating → stopping; keep-alive window maths
│   ├── lifetime-preset.json # shipped lifetime preset (merged with utils/connect-settings.js)
│   ├── connect-session.js   # persisted token + last port
│   ├── index.js       # static files, token + host checks, projId resolution, route dispatch, port fallback
│   ├── remotes.js     # git hosts of this machine (Remotes page), over utils/remote-setup.js
│   ├── routes.js      # API table — add routes here (e.g. cross-agent messaging, GUI planning)
│   ├── data.js        # read-only views over .workitems/
│   ├── tokens.js      # transcript parsing
│   ├── chat.js        # runs claude -p and streams it (server-sent events)
│   ├── scratch.js     # saved chats: storage, lifespan, projects, messages
│   ├── marks.js       # marks in a scratch: lines, sections, topics
│   ├── summary.js     # topic summaries (an agent run without tools)
│   ├── scratch-plan.js # /plan: from a scratch's topics to a new or linked plan; /scratch: from a plan to a scratch
│   ├── scratch-mention.js # @scratch: names, the copy for the agent, the picker's list
│   ├── attachments.js # uploads for scratches and planning: limits, storage, prompt block
│   ├── mentions.js    # @ mentions: picker search, tokens → file paths for the agent
│   ├── wi-structure.js # WI file → structured data for the rich view
│   └── tool.js        # the tool itself: version, command reference, guide, what a Home chat knows about it
└── client/            # native ES modules, no build step
    ├── index.html, styles.css, app.js (hash router)
    ├── lib/           # api, dom helpers (copy, editor links), markdown + diff, charts, chat panel, scratch (chat pages and their list), marks, plan card, composer + attachments + mentions + commands
    └── views/         # one module per page
```
Run state (pid, port) is kept in the global workitem home, not in `.workitems/`. Registry helpers: `utils/registry.js`.

---

## Scratch

A scratch is a chat that is saved. Every chat in the web view is one: **Ask the agent** on Home and in a project. It survives a reload, a closed tab and a server restart, and can be continued at any time.

Think in it, mark the parts worth keeping, and turn them into a plan: **Think → Plan → Debate → Draft → Review → Implement**. Nothing becomes a plan or a workitem without your approval.

### Recent and Scratchpads

| List | Kept | How a chat gets there |
| --- | --- | --- |
| Recent | 7 days after the last message | Every new chat |
| Scratchpads | Until you delete it | *Keep*, a named mark, `/plan`, a mention in another chat or a plan (`@scratch`), or opened from a plan with `/scratch` |

- The list icon below the chat shows or hides both lists (remembered per browser; `Esc` closes them). Click a chat to continue it. Each one can be renamed, kept or not, and deleted; a filter finds one by its title or a topic. Its topics are listed with it, and a click on one opens the chat there.
- *Stop keeping* moves a chat back to Recent with a new 7 days. A chat with named marks is always kept: remove them first.
- The title is taken from the first message. *New chat* starts an empty one and deletes nothing; a chat is saved from its first message on.
- "Ask about this" on a workitem or doc page starts a new scratch, short-lived like any other.
- In one tab, *Ask the agent* returns to the last chat. Leaving the page during an answer and coming back in the same tab keeps showing it; closing the tab stops the agent and keeps what was answered so far.

### Projects

| Chat | The agent can read |
| --- | --- |
| Started in a project | That project: `.workitems/` and code. It is attached automatically |
| Started on Home | Workitem's own spec. A general chat, without a project |

- **Attach another project** by mentioning it: `@project:<projId>`, picked from the `@` list. The agent can then read its `.workitems/`, not its code, from that message on. The header shows the attached projects; each can be removed from the next message on, except the current one and those of a linked plan.
- **The current project** is the project of the page a message is sent from. Writing in a chat from another project's page attaches that project and makes it the current one; only opening the chat changes nothing. The agent reads the code of the current project only.
- **Switch** with `/project` or the project switcher at the top of the page: the page moves to that project and stays in the chat, with your unsent text. From the next message on, the agent can open the new project's code instead of the old one's, and the chat notes "Now in …". What it already read, it still knows. Switching is refused while the agent is answering.
- Home lists every scratch with its projects, or "General", and opens it in its last current project. A project's page lists the ones it is attached to.
- A project that was moved or deleted is left out, and the chat says so.
- `@WI#012`, `@doc:react` and `@plan:<session>` mean the current project's item. They are saved with their project (`@shop-api-0fe185/WI#012`), so they keep their meaning when the chat goes on in another project.

### Marks

A mark is a line below an answer that closes the section above it, up to the previous mark. With a label it names the section, without one it skips it. A name used again adds that section to the same topic. Marks never change the messages.

| To | Do |
| --- | --- |
| Name what was said since the last mark | `/mark login` |
| Skip it | `/mark` |
| Mark at an earlier point | *+ Mark* below an answer (hover, or reach it with `Tab`); leave the field empty to skip. Inside a named section, the part below keeps its name |
| Change a label, move or remove a mark | Click its label; drag its handle, or use `↑` and `↓` on it, up to the marks before and after; `✕` |
| Rename a topic | The pencil in **Topics**. All its sections change |
| Use a topic elsewhere | *Copy* next to its name, in **Topics** or on its mark: it copies `@scratch:<id>#<topic id>`, to paste in another chat or a plan ([Mention a chat or a plan](#mention-a-chat-or-a-plan)) |
| Plan a topic | *Plan*, next to *Copy*: the same as `/plan <label>` ([From a chat to a plan](#from-a-chat-to-a-plan)) |

- Example: the first two questions were small talk, the next three are worth keeping. Use *+ Mark* below the second answer and leave it empty, then `/mark login`: 1–2 are skipped, 3–5 are "login".
- Labels are one line of at most 60 characters, without a comma or `@`. Upper and lower case make no difference.
- Removing a mark joins its section to the one below. A topic goes with its last mark.
- **Topics** (the label icon below the chat) lists them with their sections and what isn't marked yet; a click goes there. It opens by itself with the first mark.
- **Summaries** are written on demand, by *Summarise* and *Refresh* in Topics: one agent call that reads only that topic's messages, without tools. A summary says when it is behind its topic. If the agent's session is lost, the new one gets the summaries too.

### Commands

`/` lists them, at the start of a message or anywhere after a space or on a new line. They are not sent to the agent.

- **At the start of a message:** `Enter` runs the command, picked from the list or just typed.
- **Within a message:** pick the command from the list, type what follows it, and press `Enter`. Until then a line below the text says "Enter runs /plan · Esc keeps it as text"; it is also text again once you edit what is before or after it. A command that wasn't picked is sent as text. `Enter` picks while the list is open: to send a message that ends in `/plan`, press `Esc` first.
- **The rest of the message stays** in the box, unsent. When a command is refused, everything stays as typed. `/project` in a chat without messages takes the text to the empty chat of the other project; `/scratch` in a plan moves it to the chat.
- Anything else with a `/`, like `and/or` or `/usr/bin`, is normal text.

| Command | What it does |
| --- | --- |
| `/mark [label]` | Names everything above, back to the previous mark; without a label, skips it |
| `/project <project>` | Goes on in another project, in this chat |
| `/plan [labels] [@plan]` | Turns topics into a plan, or updates one ([below](#from-a-chat-to-a-plan)) |

In a plan's message box, `/scratch [title]` opens a chat linked to that plan ([below](#from-a-plan-to-a-chat-and-back)).

These are not the terminal commands of [Commands](#commands).

### From a chat to a plan

| Typed | What opens |
| --- | --- |
| `/plan` | A list of the topics: tick one or more. The part that isn't marked yet can be ticked too, once you name it |
| `/plan login, pricing` | The summary card with these topics. An unknown label opens the list |
| Nothing: *Plan* next to a topic, or on its mark | The summary card with that topic, like `/plan <label>`. Unsent text stays in the message box |
| `/plan [labels] @plan` | The same, for an open plan picked from the `@` list. The plan is linked to the chat at once, also when nothing is sent |

- **The summary card** has one section per topic; missing and outdated summaries are written first (one agent call each). Edit the text and the title as you like: edits survive a reload, for 7 days. Nothing is created or sent before you press the main button. If the agent fails, try again or write the text yourself.
- **Goes to:** *New plan*, or an open plan this chat started or is linked to. The text follows the choice: everything in the topics for a new plan, only what the plan doesn't have yet for an update. Your edits are kept for each.
- **Start plan:** choose the project; the current one is preselected. The card stays open, so the same topics can start another plan. The plan's agent starts when you open the plan, even days later.
- **Update:** the plan opens and its agent gets the text. Its drafts change only when the agent acts on it. While that agent is working, the update is refused and your text stays.
- **What the plan gets:** the text you approved as its task description, and a copy of the chosen topics' messages for its agent to read. Skipped parts are never copied, and unmarked ones only on the way [back to the plan](#from-a-plan-to-a-chat-and-back) the chat was opened from. Files and links of those messages are listed on the card; untick what should not go along, because they can end up in a shared workitem.
- **Links:** the plan shows "From <chat>: login · pricing". The chat lists its plans in **Topics**, with their state and the WIs they became; `✕` removes a link and leaves the plan as it is. Deleting the chat keeps its plans with everything they got.
- `/plan` keeps the chat until you delete it, and attaches the plan's project. A workitem made from the plan doesn't name the chat.

### From a plan to a chat, and back

`/scratch [title]` in a plan opens a chat in the plan's project; without a title it is called "From <plan title>". If the plan already has linked chats, the list offers to reopen one.

- **Your unsent text goes along:** what else is in the plan's message box becomes the unsent text of the chat, below what may already be there. Attached files stay in the plan. If the text can't be stored (over 100 KB, or no browser storage), it stays in the plan, and so do you: the chat is linked at the top. Deleting the chat deletes the moved text.
- **What the agent knows:** the first message carries a brief: the plan's title, its task description, its last 4 messages and your title. The card at the top of the chat shows it. The agent can also read the plan's drafts, conversation and attachments as they are now, and can't change them. When the plan went on in the meantime, it is told what is new.
- **Back:** *Back to plan* or `/plan` opens the summary card with that plan chosen. It takes everything the plan doesn't have yet, marked or not; skipped parts never go along. `/plan login` takes only that topic. The plan's drafts stay as they are until its agent acts on the update.
- **New plan** is always another choice. The first plan then shows "Led to plan …".
- **A plan linked later** with `/plan @plan` can be read in the same way. The first time you choose the topics; after that `/plan` takes what is new in those, and the card lists other topics with news, not ticked.
- **Several plans:** the one used last is chosen. A confirmed or discarded plan can't be chosen; the card says which workitems it became. If none is open, *New plan* is chosen.
- **"Paused: thinking in …"** on the plan goes away when the plan gets a message or an update, when a new plan is started from the chat, or when the chat is deleted.

### Mention a chat or a plan

- `@scratch:<id>` lets the agent in another chat or a plan read a chat: the summaries of its topics and all messages that are not skipped. `@scratch:<id>#t1` gives one topic. Pick them from the `@` list, where a topic reads "Checkout ideas › login", or paste what *Copy* next to a topic gives. The message shows today's names, also after a rename.
- No summary is written for it. If one is missing or behind, the agent is told to read the messages.
- Sending the message keeps the mentioned chat until you delete it. A mention of a deleted chat or topic is plain text.
- `@plan:<session>` in a normal message only lets the agent read that plan: its description, conversation and drafts, or its workitems once it is confirmed. It makes no link.

### Good to know

- The agent in a scratch is read-only.
- A summary costs one agent call. Marking, switching projects, linking and mentioning cost nothing by themselves.
- Scratches stay on this machine, in `~/.workitem/scratchpads/<slug>-<6 hex>/`: `scratch.json`, `messages.jsonl` (one message per line), `marks.json`, `attachments/` and `mentioned/` (copies of mentioned chats). Nothing is written to a project, except to a plan you start, update or mention a chat in.
- The row below the chat shows how long it is kept and what it has cost so far.

---

## Feedback Collection

`/workitem --feedback [--wi <WI#NNN>]`

- If `--wi WI#NNN` is given: feedback tied to that WI. If omitted: general feedback.
- Ask the user for a rating (1-5) and a comment, then record it with the CLI, which requires both:
  `workitem --feedback [--wi WI#NNN] --rating <1-5> --comment "<text>"`
- The CLI appends it to `feedback.md` in the project's `.workitems/`.

**Auto-prompting signals** (tool nudges for feedback, user can ignore):
- WI went particularly well.
- Small but critical task completed successfully.
- High agility / fast turnaround observed.

**Format in feedback.md:**
```markdown
### YYYY-MM-DD | WI#NNN
**Rating:** N/5
**Feedback:** user's comment

### YYYY-MM-DD | General
**Rating:** N/5
**Feedback:** user's comment
```

---

## Project Summary

`/workitem --summary`

- Render a human-readable summary of `project-graph.json` and `conventions.json` to the terminal.
- Show: project type, modules, layers, key files, external dependencies, conventions.

---

## Lint Workitem

`/workitem --lint [WI#NNN | <file path>...] [--fix]`

- If `WI#NNN` provided: lint that specific WI.
- If a file path is provided (it contains `/` or `\`, or ends in `.md`): lint that file, inside or outside `.workitems/`. A missing file is an error. The ledger checks are skipped.
- If omitted: lint all WIs in the active project, then check `ledger.jsonl` against the files (once the ledger exists): every WI has a `created` row; a v1.1.0 header's people match the ledger's replay; no duplicate project numbers, and no personal number given twice by one user. A `created` row with no file is a warning (the number stays spent).
- Uses the lint parser matching the WI's schema version.
- Every checkbox item in Workitems is checked: it needs its anchor line (`<a id="wi-N-N"></a>`) directly above and a metadata line with a valid `kind` (work-item, sub-workitem, task) and `priority` (high, medium, low). A missing anchor, a missing or invalid kind or priority, is an error.
- With `--fix`, first applies the safe fixes: anchor ids that do not match their number, dependency-table anchor references, `dependent`/`annexure` tags, blank lines inside the header, a missing anchor line (inserted above its item).
- Reports what needs human input (circular deps, size breaches).
- Shows one-liner summary: pass / needs attention.

**Auto-runs:**
- After drafting, before human review.
- Before `--commit`.
- On explicit invocation.

---

## Test Workitem

`/workitem --test [WI#NNN]`

*Placeholder — to be designed.*

---

## Remote

`workitem --remote setup <address>` gives this machine working git access to a host (GitHub, Azure DevOps or another one). It ends at a tested connection; nothing is cloned, pushed or synced. Only needed to share workitems through a git remote.

**In two steps:**

| Step | Command | Result |
| --- | --- | --- |
| 1. Key | `workitem --remote key github.com --generate` | Makes the key and shows it with the page to add it. Connects to nothing. Again: the same key |
| 2. Repo | `workitem --remote setup git@github.com:me/repo.git` | Uses that key, tests the connection and finishes |

`setup` alone does both, and at a terminal it waits while you add the key. One key serves every repo on a host. What `setup` does:

1. **What is there stays.** A key set up for this host (or alias) is used again, and setup never leaves it by itself, because other repos rely on it. Without one, git is tried first with the user's own setup (SSH or HTTPS). If it works, the host is recorded as "existing" and nothing else changes.
2. **Key.** Otherwise: let Workitem generate one (no passphrase, one per host and machine) or use your own by its path. An own key is never copied. `--generate` or `--key <path>` skips step 1 and the question, and so does a key made with `--remote key`. `--existing` goes back to the user's own access for the whole host, if that works; the key file is kept.
3. **Server.** The server's key is checked before the first contact. For GitHub and Azure DevOps it must match a published fingerprint. For another host its fingerprints are shown and the user confirms (`--trust <fingerprint>` without a terminal).
4. **Public key.** If the host doesn't know the key yet, the public key and the page to add it are shown. Add it to your account, not to one repo.
5. **Test** with `git ls-remote`. This proves that you can read the repo; whether you may push is up to the host. An empty repo counts as connected.
6. **Link.** The `.workitems` gits of registered projects that have an SSH remote on this host get `core.sshCommand` in their local git config. Code repos, `~/.ssh` and the global git config are never changed, and neither is a `core.sshCommand` you set yourself.

Running it again continues where it stopped. `setup` exits 0 only when connected. Without a terminal it never waits: it prints the command to run and exits 1.

- **Agent:** ask the user which key to use, then run `setup` with `--generate` or `--key`. Show them the public key and the page. Never confirm a fingerprint for them, and never read or print a private key.
- **Which key:** the host name in the address decides, never the owner or the repo. One name has one key, and ssh offers only that one. A key belongs to an account: one key reaches everything that account can, and two accounts can't share it.
- **Alias:** `--alias work` is for a second account on a host. It gets its own key (`.ssh/github-work`) and its own entry in the config, and the repo's address becomes `git@work:me/repo.git`. An alias has no dots, stands for one host, and exists on this machine only: give others the address with the real host. Your own `~/.ssh/config` is not used for it.
- **HTTPS:** a working login is accepted. Guided setup is SSH only; for GitHub and Azure DevOps the matching SSH address is offered. A name, password or token inside an address is dropped before anything is stored or shown.

| Host | Generated key | Note |
| --- | --- | --- |
| GitHub | ECDSA P-384 | |
| Azure DevOps | RSA 3072 | It supports only RSA, and keys there can expire |
| Other | ECDSA P-384 | Use `--key` if the host needs another type |

**Files** (this machine only, never synced; `WORKITEM_HOME` moves them):

```
~/.workitem/
├── remotes.json      hosts: mode (existing | generated | own), address, key path, last test
└── .ssh/             only your user account can read it
    ├── config        written from remotes.json; changes by hand are lost
    ├── known_hosts
    └── github, github.pub, azure, github-work (an alias), ...
```

**When it fails**, the next step is shown with git's own message below it:

| Reason | What to do |
| --- | --- |
| `key-unknown` | Add the public key on the host (`--remote key`), then `--remote test` |
| `key-expired` | Add or extend the key on the host |
| `key-passphrase` | Add the key to `ssh-agent`. On Windows git uses its own `ssh`, which can't see the Windows agent service; or use `--generate` |
| `key-missing`, `key-invalid` | Give the path of an OpenSSH private key again |
| `key-permissions` | Run the command shown, so that only you can read the key |
| `repo-not-found` | The key may be fine: check the address, and ask for access to the repo. If it belongs to another account, use that account's key: the message names the other keys you have for this host, or give it one with `--alias`. A connection that works for another repo is not changed |
| `server-key-unknown` | Run setup for this host again |
| `server-key-changed` | Stop, and compare the fingerprint with the host's published one before going on |
| `ssh-too-old` | The server answered, but the SSH programs here can't connect to it: install the latest Git |
| `unreachable` | Check the network, VPN or firewall |
| `https-no-access`, `https-key` | Sign in with git first, or use the SSH address |
| `no-git`, `no-ssh` | Install Git (it brings OpenSSH) |

**Lost laptop:** remove its key on the host. Its comment names the user and the machine (`workitem <username>@<machine>`). A generated key has no passphrase, so do this at once.

**Code:** `utils/remote-hosts.js` (addresses, host table), `remote-run.js` (running git and ssh), `remote-ssh.js` (keys, config, server keys), `remote-test.js` (tests, failures), `remote-link.js` (`linkClone`, `cloneOptions`), `remote-setup.js` (the steps) `commands/remote.js` (the terminal) and `connect/server/remotes.js` (the Remotes page). The `utils` files return results and never print or ask.

---

## Status

`/workitem --status [arg] [--refresh]`

Surfaces WI status from `.workitems/status.json` (an index keyed by `WI#NNN` → `{status, progress, file, updatedAt}`), so users don't pay the cost of re-parsing every markdown file.

**Routing (pattern-based on `arg`):**
- _no arg_ → tabular list of all WIs (`ID | Type | Status | Prog | Title`).
- `WI#NNN` or a plain number → detail view of that WI (header + per-item checkbox state + completion checks + groups it belongs to).
- anything else → group lookup. Lists WIs in `group.json[<arg>]`. Errors cleanly if the group does not exist.

**Refresh:**
- `--refresh` forces a full rescan of WI files and rewrites `status.json`. Also prunes dead `group.json` entries pointing to deleted WIs.
- If `status.json` is empty but WI files exist on disk, the first `--status` call auto-refreshes once.

**Index freshness:**
The status index is updated event-driven: on WI creation, on `--commit` (post-success), on deferral, on `--group` (touch). Manual markdown edits without `--commit` will drift — run `--status --refresh` to reconcile.

**Numeric ambiguity:** a group literally named `42` is unreachable via the pattern routing. Document and accept.

---

## Guard

Guardrails 3 and the "no implementation without a workitem" rule are **enforced** by a Claude Code `PreToolUse` hook, `hooks/guard.js`, which `--init` installs (and repair restores) in the project's `.claude/settings.local.json` — per developer, never committed.

| Rule | Blocks | Allows |
| --- | --- | --- |
| No project code without a WI | `Write`/`Edit`/`MultiEdit`/`NotebookEdit` on files inside the project, outside `.workitems/`, while no WI is active and no override runs | `.workitems/` files (planning writes WIs); files outside the project; any edit while a WI is active |
| Project git is read-only | `git commit/push/pull/merge/rebase/reset/checkout/switch/stash/tag/branch (writing forms)/cherry-pick/revert/restore/clean/am/rm/mv` on the project repo (follows `cd`, `-C`, `--git-dir`, `bash -c`) | read-only git; any git on the `.workitems/` repo; other repos |
| Guard files are the CLI's | direct edits of `.workitems/active.json` / `guard-log.jsonl`; an agent running `--unguard` | — |

- **Active WI**: `workitem --work WI#NNN` writes `.workitems/active.json` (`{ id, title, file, by, since }`, git-ignored). `--work --done` clears it; `--work` shows it; `--status` shows it under the table. A marker whose WI is complete no longer counts.
- **Override**: `workitem --unguard [minutes] --reason "<why>"` (default 30, max 1440 minutes) lifts the edit rule only — git stays read-only. Each override is appended to `.workitems/guard-log.jsonl` (who, when, why, until) and committed; `--unguard --end` ends it early; `--status` shows the running override or the last three. Only the user runs it (e.g. `! workitem --unguard 10 --reason "typo"`); when the agent is blocked, tell the user this option exists instead of working around the hook.
- If the hook itself fails it lets the call through with a warning, so a broken guard never locks anyone out.

---

## Grouping

WIs can be grouped by feature, branch, or arbitrary label. A WI may belong to multiple non-conflicting groups. The mapping lives in `.workitems/group.json`:

```json
{
  "feature/calculator": ["WI#042", "WI#043"],
  "payments-v2": ["WI#042"]
}
```

### Auto-link on draft (silent)

After a new WI file is written:

1. Detect the current git branch via `git rev-parse --abbrev-ref HEAD`.
2. Read `meta.json.restrictedBranches` (defaults: `main`, `master`).
3. **Skip silently** if:
   - Outside a git repo
   - HEAD is detached
   - Branch is in the restricted list
4. Otherwise add WI → branch group in `group.json` and append a Logs row in the WI markdown: `auto-linked to group <branch>`.
5. **Deferred WIs inherit groups** from the parent WI in addition to (or instead of) the current branch link.

### Manual grouping

`/workitem --group <WI#NNN> <group-name>`

- **STRICT** 2 positional args — neither may start with `-`. Reject usage error otherwise.
- Validates the WI exists, trims the group name (case preserved), idempotently adds the pair to `group.json`.
- Appends a Logs row to the WI markdown: `manually grouped to <name>`.
- Manual `--group` is allowed on restricted branch names (explicit user intent overrides auto-link policy).

### Restricting branches

At init: `--init --restrict <csv> --unrestrict <csv>`.

- Defaults: `["main", "master"]`.
- Resolution: defaults → union with `--restrict` → subtract `--unrestrict`. Empty final list is valid (= always auto-link).
- Stored in `meta.json.restrictedBranches`. Editable manually after init or via a follow-up `--init --restrict`/`--unrestrict` (repair-mode honors the flags).
- Plain string matching only — no globs. Case-sensitive.

---

## Tools Manager

`/workitem --tools`

Manages development tools for the project. Tools are installed system-wide and linked to projects.

**Architecture:**
- `~/.workitem/tools/registry.json` — global registry of tools found on the system
- `.workitems/tools.json` — per-project: which tools this project enforces
- `tools/catalog.json` — master catalog of all known tools with detection, install, and invocation info

**Subcommands:**
- `--tools` — show numbered list of tools grouped by category, with install status
- `--tools --install <name>` — if not on system, install globally first; then link to project
- `--tools --uninstall <name>` — unlink tool from project (does not remove from system)
- `--tools --detect` — scan system for all known tools, update global registry

**Tool categories:** browser, unit-testing, api-testing, load-testing, linting, ui-development, performance, database, infrastructure, dev-runtime

**Project type filtering:** only shows tools applicable to the project type (client, service, api) as detected in `project-graph.json`.

**During implementation:** read `.workitems/tools.json` to know which tools are available. Use them for testing, linting, viewport checks. Do not guess — only use what's enforced.

---

## Version Management

`/workitem --version [--list | --current]`

- Show the tool and schema version, where the install came from (`release.json`: version, source, install date) and either "vX.Y.Z available — run /workitem --update" or "You are on the latest version", then list the versions with their notes.
- The newest published version comes from `~/.workitem/update-check.json`, refreshed when older than 24 hours with a short timeout; offline it falls back to the cache silently. A `local:` install (from `npm run release`) does not check.
- `--list`: versions with dates and notes. `--current`: the version number only (never checks the network).

### Update

`/workitem --update [--check | --to <X.Y.Z> | --rollback] [--source <url>]` — works without `.workitems/`.

**Agent:** run `--update --check` first and show the result; install only after the user says yes (an install replaces `~/.claude/skills/workitem/`). After an install or rollback, tell the user to start a new Claude Code session.

| Form | What it does |
| --- | --- |
| `--update` | Install the newest published version |
| `--update --check` | Installed vs newest version and the notes of every version in between; changes nothing |
| `--update --to <X.Y.Z>` | Install that version; a downgrade is allowed and said so |
| `--update --rollback` | Put `~/.workitem/previous-install/` back (runs the installed `scripts/install.js --restore`) |
| `--source <url>` | Update from `<url>`; switches a `local:` install to the distribution repo |

1. **Source:** `source` in the installed `release.json`. A `local:` source, or running from the source repo, is refused unless `--source` is given.
2. **Newest:** `git ls-remote --tags <source>`; the highest `vX.Y.Z` wins, not the `latest` tag (an old clone can hold a stale one). If `latest` points elsewhere, the output says so. Offline, refused access and no tags give a clear message. Git never prompts for credentials (`GIT_TERMINAL_PROMPT=0`).
3. **Fetch and verify:** `git clone --depth 1 --branch vX.Y.Z` into a new temp folder; `bundle.json` must name the same version and every file must match its sha256, otherwise nothing is installed.
4. **Install:** the fetched bundle's own `install.js --source <source>` (staging, swap, previous install kept, connect restarted), so installer fixes ship with the version that needs them. The temp folder is removed in every case.
5. **Report:** old → new version and the notes in between.

Only `~/.claude/skills/workitem/` and `~/.workitem/` (staging, previous install, update check) are written — never a project or its `.workitems/`.

**Uninstall:** `node ~/.claude/skills/workitem/scripts/install.js --uninstall` stops a connect server running from the install and removes the skill and `~/.workitem/previous-install/`; it keeps the rest of `~/.workitem/` (project registry, planning sessions) and every project's `.workitems/`.

### Distribution

The tool reaches other machines through the public `workitem-distribution` git repo. Each version there is one commit tagged `vX.Y.Z`; the tag `latest` moves to the newest. Its README lists every release and the install commands.

**Install (any machine, macOS or Windows; needs Claude Code, git and Node 18+ — the installer checks the Node version first):**

```
git clone --depth 1 --branch latest https://github.com/sanank/workitem-distribution.git workitem-install
node workitem-install/install.js            # --dry-run lists the changes first
```

- A specific version: `--branch vX.Y.Z`.
- The installer installs only the files listed in `bundle.json`, after checking each one's sha256. It stages them in `~/.workitem/install-staging/` and swaps them into `~/.claude/skills/workitem/`. The version it replaces goes to `~/.workitem/previous-install/` (one version back; never inside `~/.claude/skills/`, where Claude Code would load a second skill). On Windows it retries a busy folder, then copies over it.
- Upgrade: `/workitem --update` (see [Update](#update)), or clone again and run the installer.
- Go back one version: `/workitem --update --rollback`, or `node ~/.claude/skills/workitem/scripts/install.js --restore`.
- A connect server running from the installed skill is stopped before the swap and started again from the new files.
- `~/.claude/skills/workitem/release.json` records the install: `{ version, commit, builtAt, installedAt, source }`. `source` is the distribution repo URL, or `local:<repo path>` for a maintainer install.

**Maintainer flow (source repo):** a merge to `main` that bumps the version is a release. After the tests pass, `.github/workflows/release.yml` tags the source `vX.Y.Z` and runs `publish.js --if-new --push` (it needs the `DIST_DEPLOY_KEY` secret: a write deploy key on the distribution repo). A merge without a bump publishes nothing; the pull request's release check warns when shipped files changed without one. The commands below do the same steps by hand.

| Step | Command | What it does |
| --- | --- | --- |
| Build | `npm run build` | Writes `dist/workitem-<version>/` (git-ignored, cleared each build) from `distribution/manifest.json`: `SKILL.md` (paths patched), `scripts/…`, `install.js` (also `scripts/install.js`), `bundle.json` (version, commit, notes, sha256 per file). Fails on a missing file, an unresolved `require`/`import`, an npm dependency, private content (settings, `.workitems/`, `.env*`, `*.local.json`, this machine's paths), a version mismatch between `commands/version.js` and `package.json`, or a failing smoke test (`cli.js --version`, lint on `example.md`) |
| Release | `npm run release` | On `main`, clean tree, tests pass → build → install on this machine with the bundle's own `install.js` → tag `vX.Y.Z`. `npm run release:dry` builds and runs the installer with `--dry-run` |
| Publish | `npm run publish:dist [-- --push]` | Needs the clone at `.workitem-distribution/` (git-ignored; `WORKITEM_DIST_DIR` overrides) and a source HEAD tagged `vX.Y.Z`. Builds from HEAD (LF on every OS), replaces the clone's content, writes `.gitattributes` (`* -text`) and the README, commits `Release vX.Y.Z`, tags `vX.Y.Z` and moves `latest`. Pushes only with `--push`; otherwise prints the push commands. `--if-new` exits 0 when the version is already published (CI) |

`latest` is force-moved on every publish; existing clones see the new target after `git fetch --tags --force`.

---

## Deferral Flow

When scope enforcement triggers deferral during implementation:

1. Tool stops the out-of-scope work.
2. Adds `// TODO [WI#NNN]: description` at the relevant code location.
3. Uses interfaces/stubs to keep current WI functional.
4. Creates a **placeholder deferred WI**:
   - Header with `[deferred-from: WI#current]` link.
   - Summary describing the deferred work.
   - Minimal workitems section with the specific task.
5. Adds entry to `todos.json`:
   ```json
   { "file": "src/path/file.ts", "fn": "functionName", "description": "what needs to be done" }
   ```
6. Logs the deferral in the current WI's Logs table.
7. Marks the deferred task as complete (`- [x]`) in the current WI — responsibility has moved.
8. Updates the current WI's header with `[deferred-to: WI#NNN]`.
9. **Inherits groups** from the parent WI: the deferred WI is added (via `--group`) to each group its parent belongs to. Auto-link to current branch also runs as usual.
10. Continues with remaining in-scope tasks.

---

## WI Document Schema

Two format versions are in use. The schema-version line in the header says which one a file follows, and the linter applies that version's rules (one linter, `lint/v1.0.0/linter.js`, for both).

| Version | Template | Schema | Header starts with |
| --- | --- | --- | --- |
| 1.0.0 | `templates/v1.0.0/workitem.md` | `schemas/v1.0.0.json` | `#NNN` |
| 1.1.0 | `templates/v1.1.0/workitem.md` | `schemas/v1.1.0.json` | `WI#NNN`, then one person line per person on the WI ([Identity header](#identity-header-v110)) |

New WIs are written as v1.1.0, with the creator's owner line, once a username is stored and the project has a [Ledger](#ledger); otherwise as v1.0.0. Both versions are read, shown and linted everywhere. Everything below the header is the same in both versions.

**Header fields** (only show what's applicable):
- ID (v1.1.0: followed by the person lines), datetime (IST), type, prev/next links, schema version
- Deferred links (if applicable)
- Reference links (if applicable)
- Title, summary (blockquote)

**Sections** (in order):
1. `## Workitems` — dotted numbering, checkboxes, anchors, metadata tags
2. `## Dependency Table` — only if dependencies exist
3. `## Annexure/[Name]` — as many as needed. `Annexure/Task Description` (verbatim user description, from `--new`) comes first when present.
4. `## Completion Checks` — plain checkboxes
5. `## Logs` — two-column table (datetime IST, summary)
6. `## Completion Note` — free-form closure text

**Workitem hierarchy:**
- `work-item` (N) → `sub-workitem` (N.N) → `task` (N.N.N)
- Strict dotted numbering under parent
- Anchor format: `<a id="wi-N-N-N"></a>`

**Tags:**
- `kind`: work-item | sub-workitem | task (required)
- `priority`: high | medium | low (required)
- `dependent`: only if item appears in Dependency Table
- `annexure`: only if item links to an Annexure section

### Identity header (v1.1.0)

Team — project WI#123 is sanan's 7th WI in this project, ana's 4th and raj's 12th:

```
WI#123
[sanan] [WI#007] - [role: owner]
[ana] [WI#004] - [role: assignee | since: 2026-11-18]
[raj] [WI#012] - [role: co-worker | since: 2026-11-19]
2026-11-17 10:30 IST
[workitem]
[prev: WI#122] | [next: WI#124]
1.1.0
```

Solo — the owner's number is the project number:

```
WI#123
[sanan] [WI#123] - [role: owner]
2026-11-17 10:30 IST
[workitem]
[prev: WI#122] | [next: WI#124]
1.1.0
```

Full examples: `templates/v1.1.0/example.md` (team) and `templates/v1.1.0/example-solo.md`. Output names a v1.1.0 WI by both numbers, `WI#123 · [sanan] WI#007` (`--status`, the connect WI page).

- **Line 1 — project number** `WI#NNN`: sequential per project, given at creation, never changed or reused. File names, cross-references, groups and the team use it. The v1.0.0 form `#NNN` is valid only in v1.0.0 files.
- **Person lines** — right after line 1, one per person currently on the WI: `[<username>] [WI#<personal number>] - [<key>: <value> | …]`
  - `username` — the person's portal username (until the portal exists, the username stored in `~/.workitem/`); letters, digits, `.`, `_`, `-`, starting with a letter or digit. Never the git `user.name`.
  - `personal number` — that person's own number in this project, also written `WI#NNN`. It only has meaning together with its user.
  - meta — one or more `key: value` pairs separated by ` | `. Keys are lowercase (`a-z`, digits, `-`); unknown keys are allowed and kept, for forward compatibility.
    - `role` (required): `owner` | `assignee` | `co-worker` | `reviewer`.
    - `since` (optional): `YYYY-MM-DD`, the day the person joined the WI; the owner's defaults to the WI's creation date.
- **Rules**: at least one person line; exactly one `owner`, always the first line (the creator; never changes); each username at most once; then assignees, co-workers, reviewers in that order.
- **Solo**: the owner's personal number repeats the project number (`[sanan] [WI#123] - [role: owner]`). No special grammar, and joining a team later needs no rewrite.
- **References**: a bare `WI#NNN` anywhere in a file (prev/next, deferred, logs, text) is always a project number.
- The header lists the people on the WI now; who joined or left, and when, is kept in the Logs table.

### Upgrading WIs to the identity header

v1.0.0 files keep working; upgrading gives them the identity header so personal numbers and people commands use them directly. `--version` and `--init` say how many v1.0.0 WIs a project has.

1. **Preview:** `workitem --upgrade --dry-run` — lists, per file, `#NNN → WI#NNN`, the owner line it will get and the version change, and whether the ledger would be started or backfilled. Nothing is written.
2. **Upgrade:** `workitem --upgrade` — needs a stored username (`--whoami --set`); syncs the [Ledger](#ledger) first, then for each v1.0.0 file: line 1 `#NNN` → `WI#NNN`, the owner line `[user] [WI#ppp] - [role: owner]` from the ledger's `created` row (solo: `ppp` = the project number), version `1.0.0` → `1.1.0`, and a Logs row. Nothing else in the file changes. Files that already have person lines are skipped, so running it twice changes nothing.
3. **Safety:** every upgraded file is linted; a file that fails is put back as it was and reported. The ledger sync is committed on its own first (append-only, never rolled back); the upgraded files are then one `.workitems/` commit.
4. **Roll back:** `git -C .workitems revert <the upgrade commit>` (the user runs it). The files return to v1.0.0 and the ledger keeps its rows, so `--lint` stays clean.

A people command (`--assign` …) upgrades a single v1.0.0 WI the same way on its first change.
