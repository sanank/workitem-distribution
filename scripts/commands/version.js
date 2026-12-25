/**
 * /workitem --version Handler v1.0.0
 *
 * Shows the tool version, where the install came from (release.json) and whether a
 * newer version is published (commands/update.js, cached for 24 hours), then lists
 * the versions this install knows.
 *
 * Usage:
 *   node version.js [--current | --list]
 */

const fs = require("fs");
const path = require("path");

// --- Version Registry ---

const VERSIONS = [
  {
    version: "1.0.0",
    date: "2026-04-13",
    status: "previous",
    notes: "Initial release — core WI structure, linting, init, commit, rebase",
  },
  {
    version: "1.1.0",
    date: "2026-11-16",
    status: "previous",
    notes: "Knowledge base (--doc), --revise, --connect shared web view, project ids + global registry, CRLF fix",
  },
  {
    version: "1.2.0",
    date: "2026-11-16",
    status: "previous",
    notes: "connect: home page + guide + tool chat, rich WI view, live refresh, editor settings, keyboard shortcuts",
  },
  {
    version: "1.3.0",
    date: "2026-11-16",
    status: "previous",
    notes: "connect: plan WIs in the page (drafts → confirm), --plan CLI, KB Lab (learn/revise docs), restricted agents",
  },
  {
    version: "1.3.1",
    date: "2026-11-17",
    status: "previous",
    notes: "Workitem brand (logo, favicons, Brand theme), no console windows on save, out-of-date server warning + restart on release",
  },
  {
    version: "1.3.2",
    date: "2026-11-17",
    status: "previous",
    notes: "Label cleanup: \"Workitem Connect\" title, Connect badge in the footer, \"All Projects\" in the project switcher",
  },
  {
    version: "1.4.0",
    date: "2026-11-19",
    status: "previous",
    notes: "Chapter 0 foundations: test suite + CI (Windows, Ubuntu) and a release test gate; guard hook enforcing no project edits without an active WI (--work, --unguard) and read-only project git; the spec is the single source of truth (Commands reference, thin SKILL.md); dead exchange code removed",
  },
  {
    version: "1.5.0",
    date: "2026-11-19",
    status: "previous",
    notes: "Tool distribution: npm run build makes a checked, versioned bundle (manifest, require/public-content/version checks, sha256 per file); install.js installs it on macOS and Windows (staging + swap, previous version kept, --restore, --dry-run, connect restarted); releases publish to the public workitem-distribution repo (vX.Y.Z + latest tags, README with every release), automatically when a version bump is merged to main; CI on Windows, macOS and Ubuntu",
  },
  {
    version: "1.6.0",
    date: "2026-12-18",
    status: "previous",
    notes: "Updates: /workitem --update installs the newest published version (--check shows what is new, --to <version> pins or downgrades, --rollback goes back one version), verified by version and sha256 before the bundle's own installer runs; --version shows where the install came from and when an update is available (checked at most once a day, offline-safe); install.js checks for Node 18+ first and can --uninstall",
  },
  {
    version: "1.7.0",
    date: "2026-12-21",
    status: "previous",
    notes: "Team WI identity (Chapter 1): v1.1.0 WI header with people and personal numbers (WI#123 · [sanan] WI#007), read, linted and shown everywhere; your username stored per machine (--whoami --set, never your git name); WI numbers you type are personal by default (--team for the project number, --user <name>, --me), with an ambiguity guard; an append-only ledger (.workitems/ledger.jsonl) gives out project and personal numbers, never reused, backfilled by --init and checked by --lint; --next-id for terminal drafting; new WIs are written as v1.1.0 once a username and the ledger exist; --assign / --add-coworker / --add-reviewer / --unassign / --reassign change who is on a WI (a v1.0.0 WI is upgraded on the first change); connect shows people, their history and your own resume command",
  },
  {
    version: "1.8.0",
    date: "2026-12-21",
    status: "previous",
    notes: "Upgrade existing WIs: workitem --upgrade moves every v1.0.0 WI to the v1.1.0 identity header (WI#NNN, the owner line from the ledger, version 1.1.0) after syncing the ledger; --upgrade --dry-run lists every change first; already-v1.1.0 files are skipped, every upgraded file is linted, and the upgrade is one .workitems commit (roll back with its git; the ledger keeps its own commit); --version and --init point out v1.0.0 files",
  },
  {
    version: "1.8.1",
    date: "2026-12-22",
    status: "previous",
    notes: "Fixes: --lint <file path> lints that file (inside or outside .workitems/); --project <name> is remembered in a monorepo (.workitems/active-project.json, git-ignored) and used by every per-project command; status.json no longer shows as modified after --commit or --status --refresh (the entry goes into the same commit, an unchanged entry keeps updatedAt); --commit messages always say WI#NNN; the help screen lists --work, --work --done and --unguard; the linter reports invalid or missing kind/priority values and items without an anchor line, and --fix adds the missing anchor (WI#010)",
  },
  {
    version: "1.9.0",
    date: "2026-12-23",
    status: "previous",
    notes: "Connect UI: click-to-copy on every code block and quote (WI rich and document views, docs, guide, plan drafts, KB Lab, all chats) and \"Copy message\" on chat messages (WI#012); collapsible left nav with an icon on every link — the toggle or [ collapses it to an icon rail (saved per browser, applied before first paint, labels kept for screen readers), and below 900px it is always the rail with the full nav as an overlay (WI#013)",
  },
  {
    version: "1.10.0",
    date: "2026-12-23",
    status: "previous",
    notes: "Connect server lifetime and page resilience: with no page open the server hibernates (releases file watchers and caches, same token, wakes on the next page or API call) and stops only after a long idle (preset 8h, 0 = never) outside an optional daily keep-alive window; the values are a shipped preset plus your own sparse config, set with --connect --keep-alive, --idle-stop, --hibernate-after or --lifetime-reset, or in Settings ⚙ › Server lifetime; the token and port persist across restarts and --connect --reset-token rotates the token; --connect --list shows the server state and the source of each value (WI#020); the page reconnects by itself without a reload (it reloads only for a new token), unsent text in chat boxes and the new-plan and new-Lab forms is saved in the browser and restored after a refresh, and --connect reuses the tab already open for a project (WI#021)",
  },
  {
    version: "1.11.0",
    date: "2026-12-23",
    status: "previous",
    notes: "The portal opens by name at http://workitem.localhost/. The connect server also listens on 127.0.0.1:80 when it is free; otherwise the name works with the port, and localhost:<port> always works. --connect --port80 <on|off> controls port 80, --connect --hosts <add|remove|status> manages an optional hosts file entry, and --connect --list says why port 80 is not used. Open tabs, unsent drafts and the theme on localhost:<port> don't carry over to the new address (WI#022).",
  },
  {
    version: "1.11.1",
    date: "2026-12-24",
    status: "previous",
    notes: "--team, --me and --user <name> work before the WI number for every command that takes one (--commit --team WI#042), as well as before the command or after the number; a number placed before the command is refused with the order to use (WI#027)",
  },
  {
    version: "1.12.0",
    date: "2026-12-24",
    status: "previous",
    notes: "Connect chats and planning: attach files and http(s) links in the project chat, tool chat, plan chat and the new-plan description, with a button, by pasting a screenshot or by drag and drop. The agent reads the files, links are references only, and Confirm copies the files a draft links to into NNN_assets/ next to the WI, where the rich view shows images inline (WI#014). Type @ to mention projects, WIs and docs, also of another project, whose .workitems/ (never its code) the agent can then read (WI#015). All message boxes share one composer, and the chat box has the focus when a chat page opens (WI#011)",
  },
  {
    version: "1.12.1",
    date: "2026-12-24",
    status: "previous",
    notes: "Fixes: --help or -h with any command prints the help and runs nothing; the guard allows the listing forms of git branch and ignores output redirections; the \"Restored unsent text\" hint goes away once the text is sent; connect.json is never seen half-written; --commit includes ledger.jsonl (WI#030)",
  },
  {
    version: "1.13.0",
    date: "2026-12-24",
    status: "previous",
    notes: "Scratch: every chat in the web view is saved on this machine and survives a reload, a closed tab and a server restart; it is kept for 7 days, or until you delete it. One chat can use several projects (WI#032). /mark names or skips parts of a chat, and topics get summaries on demand (WI#033). /plan turns topics into a plan, or updates one, through a summary you edit and approve; skipped parts never go along (WI#034). /scratch in a plan opens a linked chat to think something through, and /plan there takes the result back; @scratch and @plan let the agent read a chat or a plan (WI#035). Home and the Guide explain it (WI#031)",
  },
  {
    version: "1.14.0",
    date: "2026-12-25",
    status: "previous",
    notes: "Easier to read and to write in the web view: a text size setting (A−, A, A+; 14 to 20 px, 15 by default), a chat that keeps your question and the start of its answer in view with \"More below\" to the end, and Copy and Plan buttons on every topic (WI#038). Every plan has a name and can be renamed until it is confirmed; slash commands work anywhere in a message and leave the rest of the text in the box, and /scratch in a plan takes it along to the chat (WI#056). Fixes: the description of a started plan no longer comes back as unsent text, and \"Paused\" goes away when a plan is confirmed (WI#057)",
  },
  {
    version: "1.15.0",
    date: "2026-12-25",
    status: "current",
    notes: "Remote setup: give this machine tested git access to GitHub, Azure DevOps or another host over SSH, as the base for sharing workitems later. workitem --remote uses the access you have, a key it generates or your own key; a second account on a host gets an alias with its own key. Your ~/.ssh and global git config are never changed. Tried with GitHub; Azure DevOps is not confirmed yet (WI#039). The same on the new Remotes page of the web view: test a host, make a key, copy the public key, connect a repo step by step (WI#040). Closing a WI now asks which architecture decisions to record in the knowledge base (WI#058)",
  },
];

const CURRENT_VERSION = "1.15.0";

// WI file schema version — separate from the tool version. 1.1.0 (tool 1.7.0)
// added the identity header; v1.0.0 files are still read and linted.
const SCHEMA_VERSION = "1.1.0";

function getCurrentVersion() {
  return CURRENT_VERSION;
}

function getLatestVersion() {
  return VERSIONS[VERSIONS.length - 1].version;
}

/** True when this version is the newest in its own list (a newer published one is only known to --update). */
function isLatest() {
  return CURRENT_VERSION === getLatestVersion();
}

/** The "Installed: …" and update lines: release.json of the running install + the cached update check. */
function installLines({ check = true } = {}) {
  const { runningRelease, availableUpdate, compareVersions } = require("./update");
  const release = runningRelease();
  const lines = [];
  if (!release) {
    lines.push("Installed: running from the source repo (no release.json)");
    return lines;
  }
  const when = release.installedAt ? ` on ${String(release.installedAt).slice(0, 10)}` : "";
  lines.push(`Installed: v${release.version}${release.source ? ` from ${release.source}` : ""}${when}`);
  if (!check) return lines;
  if (!release.source || String(release.source).startsWith("local:")) {
    lines.push("Updates:   installed from the source repo — use npm run release there");
    return lines;
  }
  const avail = availableUpdate();
  if (!avail) lines.push("Updates:   could not check (offline?) — run /workitem --update --check");
  else if (compareVersions(avail.newest, CURRENT_VERSION) > 0) lines.push(`v${avail.newest} available — run /workitem --update`);
  else lines.push("You are on the latest version.");
  return lines;
}

function showVersion(mode) {
  switch (mode) {
    case "current":
      console.log(CURRENT_VERSION);
      break;

    case "list":
      console.log("Available versions:\n");
      for (const v of VERSIONS) {
        const marker = v.version === CURRENT_VERSION ? " <-- current" : "";
        console.log(`  ${v.version}  (${v.date})${marker}`);
        console.log(`    ${v.notes}`);
        console.log();
      }
      break;

    default:
      console.log(`Workitem Tool v${CURRENT_VERSION}`);
      console.log(`Schema: v${SCHEMA_VERSION}`);
      console.log();

      for (const line of installLines()) console.log(line);

      console.log();
      console.log("Available versions:");
      for (const v of VERSIONS) {
        const marker = v.version === CURRENT_VERSION ? " <--" : "";
        console.log(`  ${v.version}${marker}  ${v.notes}`);
      }
      break;
  }
}

// --- CLI ---

if (require.main === module) {
  const args = process.argv.slice(2);

  if (args.includes("--current")) {
    showVersion("current");
  } else if (args.includes("--list")) {
    showVersion("list");
  } else {
    showVersion("full");
  }
}

module.exports = { getCurrentVersion, getLatestVersion, isLatest, showVersion, installLines, VERSIONS, CURRENT_VERSION, SCHEMA_VERSION };
