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
| _(no arguments)_ | Show command help and suggest `--new`. Never enters planning | — |
| `--new [title]` | Plan a new WI (title = words up to the next flag) | [New Workitem](#new-workitem) |
| `WI#NNN` or `NNN` — the **only** argument | Resume that WI. The `#` is required: `WI006` is free text | [Resume Workitem](#resume-workitem) |
| `<free text…>` | Ask "Did you mean a new WI?" — never auto-routed | [Free-Text Input](#free-text-input) |
| `--project [name]` | Select the project in a monorepo | [Project Selection](#project-selection) |
| `--work WI#NNN` / `--work --done` / `--work` | Mark the WI being implemented (required before project edits) / clear it / show it | [Guard](#guard) |
| `--unguard [minutes] --reason "<why>"` / `--unguard --end` | **User only.** Lift the edit rule (default 30, max 1440 min), logged; end early | [Guard](#guard) |
| `--commit <WI#NNN \| NNN> [--message <msg>]` | Lint and commit a WI to the `.workitems/` git | [Commit Workitem](#commit-workitem) |
| `--status` | All WIs in a table, plus the active WI and overrides | [Status](#status) |
| `--status <WI#NNN \| NNN>` | One WI: items, checks, groups | [Status](#status) |
| `--status <group>` | WIs linked to a group/branch | [Status](#status) |
| `--status --refresh` | Rebuild `status.json` from the files | [Status](#status) |
| `--group <WI#NNN> <name>` | Add a WI to a group (exactly two arguments) | [Grouping](#grouping) |
| `--lint [WI#NNN] [--fix]` | Validate one WI or all; `--fix` applies safe fixes first. A file outside `.workitems/`: `node "$TOOL_DIR/lint/v1.0.0/linter.js" <file> [--fix]` | [Lint Workitem](#lint-workitem) |
| `--rebase` | Re-scan the project graph and conventions | [Rebase Project Graph](#rebase-project-graph) |
| `--revise` | Catch up with project changes since the last revise (incl. work outside the WI flow) | [Revise](#revise) |
| `--doc` | List KB docs, stale docs, undocumented dependencies | [Knowledge Base](#knowledge-base) |
| `--doc <name> [--kind <k>] [--title "<t>"]` | Create a KB doc (then research and write it) | [Knowledge Base](#knowledge-base) |
| `--doc --group <name> [--describe "<d>"] [<slug>…]` | Define a doc group / tag docs with it | [Knowledge Base](#knowledge-base) |
| `--doc --revise [<selector \| slug>…] [--bump patch\|minor\|major]` | Next draft of docs; no selector → lists the choices | [Knowledge Base](#knowledge-base) |
| `--doc --diff <slug> [from] [to]` | Compare two drafts of a doc | [Knowledge Base](#knowledge-base) |
| `--connect [--port <n>] [--no-open] [--foreground]` | Open the project in the shared web view (default port 4560) | [Connect](#connect) |
| `--connect --list` / `--connect --stop` | Server status and registered projects / stop the shared server | [Connect](#connect) |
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
- Tool reads `project-graph.json` and `conventions.json` for context.

### 2. Debate

- Triggered organically when the tool detects ambiguity, multiple approaches, or critical decisions.
- Tool presents options, user chooses.
- Debate is summarized and recorded in `Annexure/Debate Log` of the WI.

### 3. Drafting

When the discussion reaches a conclusive stage:

1. Tool prompts: "Shall I convert this to workitems now?"
2. Tool assesses size against [Guardrail 5](#guardrail-5-wi-size-limits).
3. If within limits → single WI file.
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
5. Init is **idempotent** — safe to run multiple times.

### Storage Structure:

**Single repo:**
```
.workitems/
├── meta.json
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

- In a monorepo, sets the active project context for the session.
- If `[name]` is provided: set directly.
- If omitted: show interactive picker listing available projects.
- Once set, all subsequent `/workitem` commands operate within that project.
- User can switch mid-session by running `--project` again.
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

`/workitem WI#NNN` — resume triggers only when `WI#NNN` / `NNN` is the **entire** input.

1. Run [Guardrail 1: Session Cleanup](#guardrail-1-session-cleanup).
2. Lookup `WI#NNN`:
   - Glob `.workitems/*/NNN_*.md` (single repo) or `.workitems/[project]/*/NNN_*.md` (monorepo).
   - If multiple matches: show interactive picker.
   - If no match: report "WI#NNN not found."
3. Read the WI file and assess current status from checkboxes and logs.
4. Enter the appropriate mode based on status:
   - All tasks unchecked, no implementation logs → **Review** or **Implementation** (ask user).
   - Some tasks checked → **Implementation** (continue where left off).
   - All tasks checked, completion checks pending → **Validation**.
5. Re-run [Guardrail 2](#guardrail-2-git-state-check) if entering Implementation mode.

---

## Commit Workitem

`/workitem --commit <WI#NNN | NNN> [--message <msg>]`

1. Run `--lint` on the WI first. If errors, abort and show lint report.
2. Run `git status` inside `.workitems/` to show what's changed.
3. Stage the relevant WI file(s) and supporting files (`meta.json`, `todos.json`, etc.).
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

### Commands

| Command | Behaviour |
| --- | --- |
| `--doc` | List docs (kind, latest draft, updated, groups, flags: stale / template problems), groups, project dependencies with no doc |
| `--doc <name> [--kind k] [--title "t"]` | Create the doc (refuses if it exists — use revise) |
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

One shared local server for every project on the machine. `/workitem --connect` registers the current project, starts the server in the background if it is not running, and opens `http://localhost:<port>/?projId=<project id>`.

| Command | Behaviour |
| --- | --- |
| `--connect [--port n] [--no-open]` | Register this folder's project(s), start the server if needed (default port 4560, next free port if taken), open the page. Monorepo root: registers every project and opens the project list |
| `--connect --list` | Server status and all registered projects (missing folders flagged) |
| `--connect --stop` | Stop the shared server now (normally not needed — see Lifetime) |
| `--connect --foreground` | Run the server in this terminal (debugging) |

### Lifetime
- Each open page holds one presence stream (`GET /api/presence`, server-sent events). An open stream or a running API request (e.g. a chat answer) counts as activity.
- The server stops itself after **30 seconds** with no open page and no running request. A freshly started server waits 60 seconds for its first page (browser start-up). `WORKITEM_CONNECT_IDLE_SECONDS` changes the limit; `0` turns idle shutdown off.
- Closing the last tab, quitting the browser or the machine sleeping all close the stream, so no beacon or heartbeat is needed (both are unreliable: beacons are often not sent when a tab is killed, and timers are throttled in background tabs).
- If the server goes away while a page is open, the page shows a banner: run `workitem --connect` again, then reload.
- **Version check:** the server remembers the version it started with and compares it with the version installed on disk (`/healthz`). If the tool was updated while it was running, pages show "The connect server is running vX, but vY is installed" instead of failing on missing routes. Installing a new version (`install.js`, also run by `npm run release`) stops a connect server that runs from the installed skill before the swap and starts it again after (servers running from another copy are left alone); open pages reload themselves.
- Sessions should not run `--connect --stop` routinely: the server is shared, so one project's stop closes the page for all of them.

### Project identity and the global registry
- Every project has a **project id** and a **name** in `.workitems/meta.json` (`projectId`, `projectName`). The id looks like `<slug>-<6 hex>` (e.g. `shop-api-0fe185`), never changes, and is what the URL carries (`?projId=`). The name is for display and can change.
- `--init` assigns the id (new projects and repair mode) and fixes it: missing or malformed id → new id; a copied folder whose id is still used by the original → new id; a moved project → registry path updated. `--init --name "<name>"` sets the name; in a monorepo use `--name "<project>=<name>[,<project>=<name>]"`.
- The global workitem home (`~/.workitem/`, override with `WORKITEM_HOME`) links ids to folders: `projects.json` (registry), `connect.json` (running server pid/port), `connect.log`.
- `--connect` only registers projects that already have an id; it never rewrites `meta.json`.

### What it shows

**Home** (no project in the URL):

| Page | Content |
| --- | --- |
| Projects (`#/`) | Every registered project (name, id, folder, last opened), then **Workitem**: what the tool is, the flow, main commands with copy buttons, *Read more* and *Ask about Workitem* |
| Guide (`#/doc`) | This spec (its § Commands is the command reference), with a contents list |
| Ask about Workitem (`#/ask`) | Chat about the tool itself; runs `claude -p` in the tool folder with read-only tools |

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
| Ask the agent | Chat about past work and project knowledge; `#/chat?ask=<text>` pre-fills it | local `claude -p` |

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
- **Settings (⚙, per browser):** editor for "Open in editor" and project-file links — VS Code, VS Code Insiders, Cursor, Windsurf, Zed, JetBrains, or *copy the path*; live refresh on/off.
- **Keyboard (`?` lists them):** `/` search · `g o` overview · `g w` workitems · `g d` docs · `g p` graph · `g t` tokens · `g a` ask · `g h` home · `g g` guide · `r` refresh.
- **Docs "Mentioned in":** WIs whose text mentions the doc's slug, title or package name as a whole word (case-insensitive).

### Planning (`#/plan`)
Plan a new WI with the agent in the page: **Plan → Debate → Draft → Review → Confirm**.

- **Start:** title (optional) and task description. The description is sent as the first message and kept verbatim for `Annexure/Task Description`.
- **Debate:** the agent offers approaches as a `wi-options` block (cards with pros/cons and a recommendation) and quick questions as `wi-question` blocks (buttons). A click is sent as the user's reply. Only the latest unanswered block is clickable.
- **Draft:** *Draft now* asks the agent to write `D1.md`, `D2.md`… (split by size limits). The right-hand panel shows each draft in the rich or document view, updated live as the agent writes, with lint results. The linter's safe auto-fixes run before linting; *Ask the agent to fix* sends remaining errors back.
- **Confirm:** enabled when every draft lints clean. The server — not the agent — assigns WI numbers (never at or below an existing WI file), rewrites placeholder ids `#9001…`/`WI#9001…` and the date, writes `[yyyymmdd]/NNN_title.md`, applies lint fixes, adds a Logs row, updates `status.json`, links the WIs to the current branch (unless restricted) and commits them (with `.workitems/.gitignore`) to the `.workitems/` repo.
- **From the terminal:** `workitem --plan` lists sessions, `workitem --plan <session>` shows the drafts, lint and the WI numbers they would get, and `workitem --plan --confirm <session>` does exactly what the page's Confirm does (same code). `--plan --discard <session>` deletes a session. `<session>` may be the last 6 characters of its id.
- **Agent lock:** while the agent is writing, the session folder holds `.agent.lock` (with the server's pid). Confirm and Discard — from the page or the CLI — are refused until it is gone (a lock from a dead process is cleared automatically).
- **Sessions** live in `.workitems/drafts/<yyyymmdd-xxxxxx>/` (`session.json` + drafts), git-ignored. They can be resumed; *Discard* deletes one. Each shows its cost.
- **Agent sandbox:** `claude -p --restricted` run *inside* the session folder: writes only there (`Edit(./**)`); reads the project, `.workitems/` and the tool's spec/templates via `--add-dir`; no commands, no web, no MCP; user/project/local Claude settings ignored. Project code and real WI files are never writable by the agent.
- Today a session plans a WI (`kind: "wi"`); epics, stories and a kanban board are planned as further kinds.

### Token attribution
Usage is counted once per API response (transcripts repeat a response across lines). Within a session, a response counts toward the `WI#NNN` most recently mentioned in a user message or the agent's text; before any mention it is unattributed. This is a heuristic and the page says so.

### Chat
- Runs `claude -p --output-format stream-json` in the project root with `--allowedTools Read,Glob,Grep`, Bash/Write/Edit/web tools disallowed, and `--strict-mcp-config` (no MCP servers). A system prompt describes the `.workitems/` layout.
- Follow-ups resume the same Claude Code session (`--resume`). "New chat" starts a fresh one.
- Uses the user's Claude Code login; each answer is billed like any Claude Code request. Override the binary with `WORKITEM_CLAUDE_BIN`.

### Security
- Binds to `127.0.0.1`; rejects requests whose `Host` is not localhost (DNS rebinding).
- Every agent the web view starts (project chat, tool chat, planning) runs `claude -p --restricted`: your user/project/local Claude settings are ignored (so the project's `Write(.workitems/*)` / `Bash(...)` allow rules don't apply), command-running tools are removed, and file tools are confined to its working folders. The chats get only Read/Glob/Grep; planning additionally gets `Edit` inside its own draft folder.
- Every `/api` call needs a random per-run token injected into the page; other sites cannot read the page, so they cannot call the API.
- Project routes need `?projId=`; unknown ids get 404, moved/deleted projects 410.
- Read-only: no endpoint writes to `.workitems/` or the project.

### Code layout
```
connect/
├── server/            # node:http, no dependencies; runs under Node or Bun
│   ├── hub.js         # shared server entry point (started detached by --connect)
│   ├── index.js       # static files, token + host checks, projId resolution, route dispatch, port fallback
│   ├── routes.js      # API table — add routes here (e.g. cross-agent messaging, GUI planning)
│   ├── data.js        # read-only views over .workitems/
│   ├── tokens.js      # transcript parsing
│   ├── chat.js        # claude -p bridge (server-sent events); project chat and tool chat
│   ├── wi-structure.js # WI file → structured data for the rich view
│   └── tool.js        # the tool itself: version, command reference, guide, tool-chat settings
└── client/            # native ES modules, no build step
    ├── index.html, styles.css, app.js (hash router)
    ├── lib/           # api, dom helpers (copy, editor links), markdown + diff, charts, chat panel
    └── views/         # one module per page
```
Run state (pid, port) is kept in the global workitem home, not in `.workitems/`. Registry helpers: `utils/registry.js`.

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

`/workitem --lint [WI#NNN] [--fix]`

- If `WI#NNN` provided: lint that specific WI.
- If omitted: lint all WIs in the active project.
- Uses the lint parser matching the WI's schema version.
- With `--fix`, first applies the safe fixes: anchor ids that do not match their number, dependency-table anchor references, `dependent`/`annexure` tags, blank lines inside the header.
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

Each WI follows the **v1.0.0** schema. See `templates/v1.0.0/workitem.md` for the template and `schemas/v1.0.0.json` for the validation schema.

**Header fields** (only show what's applicable):
- ID, datetime (IST), type, prev/next links, schema version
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
