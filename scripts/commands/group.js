/**
 * /workitem --group Handler v1.0.0
 *
 * Manually link a workitem to a group. A WI can belong to multiple groups.
 *
 * Usage:
 *   node group.js <wi-root> <wi-id> <group-name>
 *
 * Strict positional: exactly 3 args (wi-root injected by CLI, plus 2 user-supplied).
 */

const path = require("path");
const {
  lookupWI,
  addToGroup,
  appendLogRow,
  normalizeWIKey,
} = require("../utils/wi-utils");

function group(wiRoot, wiId, groupName) {
  const name = String(groupName || "").trim();
  if (!name) {
    console.log("Error: group name cannot be empty.");
    process.exit(2);
  }

  const matches = lookupWI(wiRoot, wiId);
  if (matches.length === 0) {
    console.log(`Error: WI#${wiId} not found.`);
    process.exit(2);
  }
  if (matches.length > 1) {
    console.log(`Multiple matches for WI#${wiId}:`);
    matches.forEach((m, i) => console.log(`  ${i + 1}. ${path.relative(wiRoot, m)}`));
    console.log("\nResolve ambiguity before grouping.");
    process.exit(2);
  }

  const wiFile = matches[0];
  const key = normalizeWIKey(wiId);
  const result = addToGroup(wiRoot, wiId, name);

  if (!result.added) {
    console.log(`${key} already in group '${name}' — no change.`);
    return { added: false, key, name, wiFile };
  }

  const logged = appendLogRow(wiFile, `manually grouped to ${name}`);
  if (!logged) {
    console.log(`Warning: could not append Logs row to ${path.basename(wiFile)} (section missing).`);
  }

  console.log(`${key} -> group '${name}'`);

  // Silent aux commit (wired in WI 3.5 — try/catch in case utility missing during partial deploys)
  try {
    const { commitAuxFiles } = require("./commit");
    if (typeof commitAuxFiles === "function") {
      commitAuxFiles(wiRoot, `auto: group ${key} -> ${name}`);
    }
  } catch {}

  return { added: true, key, name, wiFile };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.length !== 3) {
    console.log("Usage: node group.js <wi-root> <wi-id> <group-name>");
    process.exit(1);
  }
  group(path.resolve(args[0]), args[1], args[2]);
}

module.exports = { group };
