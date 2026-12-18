/**
 * /workitem --version Handler v1.0.0
 *
 * Shows current tool version, lists available versions,
 * warns if not on latest.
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
    status: "current",
    notes: "Tool distribution: npm run build makes a checked, versioned bundle (manifest, require/public-content/version checks, sha256 per file); install.js installs it on macOS and Windows (staging + swap, previous version kept, --restore, --dry-run, connect restarted); releases publish to the public workitem-distribution repo (vX.Y.Z + latest tags, README with every release), automatically when a version bump is merged to main; CI on Windows, macOS and Ubuntu",
  },
];

const CURRENT_VERSION = "1.5.0";

// WI file schema version — separate from the tool version. WI files did not
// change format in 1.1.0, so lint/templates/schemas stay at v1.0.0.
const SCHEMA_VERSION = "1.0.0";

function getCurrentVersion() {
  return CURRENT_VERSION;
}

function getLatestVersion() {
  return VERSIONS[VERSIONS.length - 1].version;
}

function isLatest() {
  return CURRENT_VERSION === getLatestVersion();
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

      if (!isLatest()) {
        const latest = getLatestVersion();
        console.log(`Warning: You are on v${CURRENT_VERSION}. Latest is v${latest}.`);
        console.log("Consider upgrading for the latest features and fixes.");
      } else {
        console.log("You are on the latest version.");
      }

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

module.exports = { getCurrentVersion, getLatestVersion, isLatest, VERSIONS, CURRENT_VERSION, SCHEMA_VERSION };
