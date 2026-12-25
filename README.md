# Workitem

A Claude Code skill (`/workitem`) for planning, tracking and implementing features, tasks and bugs with guardrails. This repo holds the released versions only; each version is one commit, tagged `vX.Y.Z`, and the tag `latest` points at the newest.

**Latest: v1.15.0** (2026-12-25)

## Install

Needs [Claude Code](https://claude.com/claude-code), [Git](https://git-scm.com/) and [Node.js](https://nodejs.org/) 18 or newer (the installer checks the Node version first). The same commands work in a macOS/Linux terminal and in Windows PowerShell:

```
git clone --depth 1 --branch latest https://github.com/sanank/workitem-distribution.git workitem-install
node workitem-install/install.js
```

The installer puts the skill in `~/.claude/skills/workitem/` and keeps the version it replaces in `~/.workitem/previous-install/`. The `workitem-install` folder can be deleted afterwards. Open a new Claude Code session and run `/workitem --version`. Then, in a project: `/workitem --init`.

- **A specific version:** use its tag, e.g. `--branch v1.15.0`.
- **See what would change first:** `node workitem-install/install.js --dry-run`
- **Go back one version:** `node ~/.claude/skills/workitem/scripts/install.js --restore`
- **Upgrade:** in Claude Code, `/workitem --update` (`--update --check` shows what is new first). Or delete the `workitem-install` folder and run the two commands again.
- **Uninstall:** `node ~/.claude/skills/workitem/scripts/install.js --uninstall` removes the skill and the previous install; your projects' `.workitems/` and `~/.workitem/` (project registry) stay.

The installed `~/.claude/skills/workitem/release.json` records the version, the commit it was built from and where it was installed from.

## Open the portal by name

`/workitem --connect` opens the web portal at `http://workitem.localhost/`. While the server runs you can type that address in any tab. `http://localhost:<port>/` keeps working too; `/workitem --connect --list` shows both.

| Problem | What to do |
| --- | --- |
| Port 80 is busy or not allowed | Use `http://workitem.localhost:<port>/`. `/workitem --connect --list` says why port 80 is not used and how to fix it |
| Another local server needs port 80 | `/workitem --connect --port80 off`, then restart the server (`/workitem --connect --stop`, then `/workitem --connect`) |
| Nothing answers at the address | The server has stopped; a URL can't start it. Run `/workitem --connect` |
| The browser can't find `workitem.localhost` | `/workitem --connect --hosts add` adds it to the system hosts file. This needs admin rights: without them it changes nothing and shows the command to run in an administrator terminal (Windows) or with `sudo`. `--hosts remove` undoes it |

The browser treats the new address as a separate site: open tabs, unsent drafts and the theme on `localhost:<port>` don't carry over.

## Share over git (optional)

Workitem works fully on one machine. To prepare a machine for sharing through a git host, open *Remotes* on the portal's Home page, or run `/workitem --remote setup <SSH address of a repo>`. It uses the git access you have, or makes a key of its own and shows where to add it. Your `~/.ssh` and global git config are not changed.

## Releases

| Version | Date | Notes |
| --- | --- | --- |
| **v1.15.0** (latest) | 2026-12-25 | Remote setup: give this machine tested git access to GitHub, Azure DevOps or another host over SSH, as the base for sharing workitems later. workitem --remote uses the access you have, a key it generates or your own key; a second account on a host gets an alias with its own key. Your ~/.ssh and global git config are never changed. Tried with GitHub; Azure DevOps is not confirmed yet (WI#039). The same on the new Remotes page of the web view: test a host, make a key, copy the public key, connect a repo step by step (WI#040). Closing a WI now asks which architecture decisions to record in the knowledge base (WI#058) |
| v1.14.0 | 2026-12-25 | Easier to read and to write in the web view: a text size setting (A−, A, A+; 14 to 20 px, 15 by default), a chat that keeps your question and the start of its answer in view with "More below" to the end, and Copy and Plan buttons on every topic (WI#038). Every plan has a name and can be renamed until it is confirmed; slash commands work anywhere in a message and leave the rest of the text in the box, and /scratch in a plan takes it along to the chat (WI#056). Fixes: the description of a started plan no longer comes back as unsent text, and "Paused" goes away when a plan is confirmed (WI#057) |
| v1.13.0 | 2026-12-24 | Scratch: every chat in the web view is saved on this machine and survives a reload, a closed tab and a server restart; it is kept for 7 days, or until you delete it. One chat can use several projects (WI#032). /mark names or skips parts of a chat, and topics get summaries on demand (WI#033). /plan turns topics into a plan, or updates one, through a summary you edit and approve; skipped parts never go along (WI#034). /scratch in a plan opens a linked chat to think something through, and /plan there takes the result back; @scratch and @plan let the agent read a chat or a plan (WI#035). Home and the Guide explain it (WI#031) |
| v1.12.1 | 2026-12-24 | Fixes: --help or -h with any command prints the help and runs nothing; the guard allows the listing forms of git branch and ignores output redirections; the "Restored unsent text" hint goes away once the text is sent; connect.json is never seen half-written; --commit includes ledger.jsonl (WI#030) |
| v1.12.0 | 2026-12-24 | Connect chats and planning: attach files and http(s) links in the project chat, tool chat, plan chat and the new-plan description, with a button, by pasting a screenshot or by drag and drop. The agent reads the files, links are references only, and Confirm copies the files a draft links to into NNN_assets/ next to the WI, where the rich view shows images inline (WI#014). Type @ to mention projects, WIs and docs, also of another project, whose .workitems/ (never its code) the agent can then read (WI#015). All message boxes share one composer, and the chat box has the focus when a chat page opens (WI#011) |
| v1.11.1 | 2026-12-24 | --team, --me and --user <name> work before the WI number for every command that takes one (--commit --team WI#042), as well as before the command or after the number; a number placed before the command is refused with the order to use (WI#027) |
| v1.11.0 | 2026-12-23 | The portal opens by name at http://workitem.localhost/. The connect server also listens on 127.0.0.1:80 when it is free; otherwise the name works with the port, and localhost:<port> always works. --connect --port80 <on\|off> controls port 80, --connect --hosts <add\|remove\|status> manages an optional hosts file entry, and --connect --list says why port 80 is not used. Open tabs, unsent drafts and the theme on localhost:<port> don't carry over to the new address (WI#022). |
| v1.10.0 | 2026-12-23 | Connect server lifetime and page resilience: with no page open the server hibernates (releases file watchers and caches, same token, wakes on the next page or API call) and stops only after a long idle (preset 8h, 0 = never) outside an optional daily keep-alive window; the values are a shipped preset plus your own sparse config, set with --connect --keep-alive, --idle-stop, --hibernate-after or --lifetime-reset, or in Settings ⚙ › Server lifetime; the token and port persist across restarts and --connect --reset-token rotates the token; --connect --list shows the server state and the source of each value (WI#020); the page reconnects by itself without a reload (it reloads only for a new token), unsent text in chat boxes and the new-plan and new-Lab forms is saved in the browser and restored after a refresh, and --connect reuses the tab already open for a project (WI#021) |
| v1.9.0 | 2026-12-23 | Connect UI: click-to-copy on every code block and quote (WI rich and document views, docs, guide, plan drafts, KB Lab, all chats) and "Copy message" on chat messages (WI#012); collapsible left nav with an icon on every link — the toggle or [ collapses it to an icon rail (saved per browser, applied before first paint, labels kept for screen readers), and below 900px it is always the rail with the full nav as an overlay (WI#013) |
| v1.8.1 | 2026-12-22 | Fixes: --lint <file path> lints that file (inside or outside .workitems/); --project <name> is remembered in a monorepo (.workitems/active-project.json, git-ignored) and used by every per-project command; status.json no longer shows as modified after --commit or --status --refresh (the entry goes into the same commit, an unchanged entry keeps updatedAt); --commit messages always say WI#NNN; the help screen lists --work, --work --done and --unguard; the linter reports invalid or missing kind/priority values and items without an anchor line, and --fix adds the missing anchor (WI#010) |
| v1.8.0 | 2026-12-21 | Upgrade existing WIs: workitem --upgrade moves every v1.0.0 WI to the v1.1.0 identity header (WI#NNN, the owner line from the ledger, version 1.1.0) after syncing the ledger; --upgrade --dry-run lists every change first; already-v1.1.0 files are skipped, every upgraded file is linted, and the upgrade is one .workitems commit (roll back with its git; the ledger keeps its own commit); --version and --init point out v1.0.0 files |
| v1.7.0 | 2026-12-21 | Team WI identity (Chapter 1): v1.1.0 WI header with people and personal numbers (WI#123 · [sanan] WI#007), read, linted and shown everywhere; your username stored per machine (--whoami --set, never your git name); WI numbers you type are personal by default (--team for the project number, --user <name>, --me), with an ambiguity guard; an append-only ledger (.workitems/ledger.jsonl) gives out project and personal numbers, never reused, backfilled by --init and checked by --lint; --next-id for terminal drafting; new WIs are written as v1.1.0 once a username and the ledger exist; --assign / --add-coworker / --add-reviewer / --unassign / --reassign change who is on a WI (a v1.0.0 WI is upgraded on the first change); connect shows people, their history and your own resume command |
| v1.6.0 | 2026-12-18 | Updates: /workitem --update installs the newest published version (--check shows what is new, --to <version> pins or downgrades, --rollback goes back one version), verified by version and sha256 before the bundle's own installer runs; --version shows where the install came from and when an update is available (checked at most once a day, offline-safe); install.js checks for Node 18+ first and can --uninstall |
| v1.5.0 | 2026-11-19 | Tool distribution: npm run build makes a checked, versioned bundle (manifest, require/public-content/version checks, sha256 per file); install.js installs it on macOS and Windows (staging + swap, previous version kept, --restore, --dry-run, connect restarted); releases publish to the public workitem-distribution repo (vX.Y.Z + latest tags, README with every release), automatically when a version bump is merged to main; CI on Windows, macOS and Ubuntu |
| v1.4.0 (not in this repo) | 2026-11-19 | Chapter 0 foundations: test suite + CI (Windows, Ubuntu) and a release test gate; guard hook enforcing no project edits without an active WI (--work, --unguard) and read-only project git; the spec is the single source of truth (Commands reference, thin SKILL.md); dead exchange code removed |
| v1.3.2 (not in this repo) | 2026-11-17 | Label cleanup: "Workitem Connect" title, Connect badge in the footer, "All Projects" in the project switcher |
| v1.3.1 (not in this repo) | 2026-11-17 | Workitem brand (logo, favicons, Brand theme), no console windows on save, out-of-date server warning + restart on release |
| v1.3.0 (not in this repo) | 2026-11-16 | connect: plan WIs in the page (drafts → confirm), --plan CLI, KB Lab (learn/revise docs), restricted agents |
| v1.2.0 (not in this repo) | 2026-11-16 | connect: home page + guide + tool chat, rich WI view, live refresh, editor settings, keyboard shortcuts |
| v1.1.0 (not in this repo) | 2026-11-16 | Knowledge base (--doc), --revise, --connect shared web view, project ids + global registry, CRLF fix |
| v1.0.0 (not in this repo) | 2026-04-13 | Initial release — core WI structure, linting, init, commit, rebase |

---

Generated by `npm run publish:dist` in the Workitem source repo. Do not edit this repo by hand: every release replaces its content.
