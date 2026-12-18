/**
 * /workitem --plan Handler v1.0.0
 *
 * Terminal access to planning sessions started in the connect web view
 * (.workitems/drafts/<session>/). Uses the same server-side code as the
 * page's Confirm button, so a draft becomes exactly the same WI either way.
 *
 * Usage (via cli.js):
 *   workitem --plan                       List planning sessions
 *   workitem --plan <session>             Show a session: drafts, lint, what Confirm would create
 *   workitem --plan --confirm <session>   Turn the session's drafts into WI(s) and commit them
 *   workitem --plan --discard <session>   Delete a session and its drafts
 *
 * <session> may be the full id (20261116-e68e0a) or its last 6 characters.
 */

const path = require("path");
const plan = require("../connect/server/plan");

const pad = (n) => String(n).padStart(3, "0");

function resolveId(ctx, given) {
  const sessions = plan.listSessions(ctx);
  const exact = sessions.find((s) => s.id === given);
  if (exact) return exact.id;
  const matches = sessions.filter((s) => s.id.endsWith(given));
  if (matches.length === 1) return matches[0].id;
  if (matches.length > 1) {
    console.log(`'${given}' matches several sessions: ${matches.map((s) => s.id).join(", ")}`);
  } else {
    console.log(`No planning session '${given}'. Run: workitem --plan`);
  }
  process.exit(1);
}

function list(ctx) {
  const sessions = plan.listSessions(ctx);
  if (!sessions.length) {
    console.log("No planning sessions. Start one in the web view: workitem --connect → Plan.");
    return;
  }
  console.log("Planning sessions\n");
  console.log(`  ${"Session".padEnd(17)} ${"Phase".padEnd(10)} ${"Drafts".padEnd(7)} ${"Cost".padEnd(7)} Title`);
  for (const s of sessions) {
    const made = s.confirmed && s.confirmed.length ? `  → ${s.confirmed.map((c) => `WI#${pad(c.id)}`).join(", ")}` : "";
    console.log(`  ${s.id.padEnd(17)} ${s.phase.padEnd(10)} ${String(s.drafts).padEnd(7)} ${("$" + (s.costUsd || 0).toFixed(2)).padEnd(7)} ${s.title || "(untitled)"}${made}`);
  }
  console.log("\nShow one: workitem --plan <session>   Create the WI(s): workitem --plan --confirm <session>");
}

function show(ctx, id) {
  const s = plan.getSession(ctx, id);
  console.log(`${s.title || "(untitled)"}  [${s.phase}]  ${s.id}`);
  console.log(`Messages: ${s.messages.length}   Cost: $${(s.costUsd || 0).toFixed(2)}${s.busy ? "   (agent is working)" : ""}`);
  if (s.status === "confirmed") {
    console.log(`\nConfirmed: ${(s.confirmed || []).map((c) => `WI#${pad(c.id)} ${c.title} (${c.file})`).join(", ")}`);
    return;
  }
  if (!s.drafts.length) {
    console.log("\nNo drafts yet — ask the agent to draft in the web view (Plan → Draft now).");
    return;
  }
  console.log("\nDrafts:");
  s.drafts.forEach((d, i) => {
    const lint = d.lint.errors.length ? `${d.lint.errors.length} lint error(s)` : d.lint.warnings.length ? `${d.lint.warnings.length} warning(s)` : "lint ok";
    console.log(`  ${d.name}  ${d.title}  — ${d.structure.items.length} items, ${lint}  → would be WI#${pad((s.nextId || 1) + i)}`);
    for (const e of d.lint.errors) console.log(`      [error] ${e}`);
    for (const w of d.lint.warnings) console.log(`      [warn]  ${w}`);
    console.log(`      ${path.relative(process.cwd(), d.absPath)}`);
  });
  const errors = s.drafts.some((d) => d.lint.errors.length);
  const branch = s.branch && !(s.restrictedBranches || []).includes(s.branch) ? `, linked to branch ${s.branch}` : "";
  console.log(errors ? "\nFix the lint errors first (ask the agent in the web view, or edit the draft)." : `\nReady: workitem --plan --confirm ${s.id}   (commits to .workitems/${branch})`);
}

function confirm(ctx, id) {
  try {
    const r = plan.confirm(ctx, id);
    for (const c of r.created) console.log(`Created WI#${pad(c.id)}  ${c.title}  → ${c.file}`);
    if (r.branch) console.log(`Linked to branch: ${r.branch}`);
    if (r.commit && r.commit.committed) console.log(`Committed to .workitems/: ${r.commit.hash}`);
    else if (r.commit) console.log(`Not committed (${r.commit.reason}${r.commit.error ? ": " + r.commit.error.trim() : ""})`);
  } catch (e) {
    console.log(`Cannot confirm: ${e.message}`);
    process.exit(e.status === 409 ? 3 : 2);
  }
}

function discard(ctx, id) {
  try {
    plan.discard(ctx, id);
    console.log(`Discarded planning session ${id}.`);
  } catch (e) {
    console.log(`Cannot discard: ${e.message}`);
    process.exit(2);
  }
}

/** flags: { planId, confirm, discard } */
function planCommand(projectRoot, wiRoot, flags = {}) {
  const ctx = { projectRoot, wiRoot };
  if (!flags.planId) {
    if (flags.confirm || flags.discard) {
      console.log("Usage: workitem --plan --confirm <session> | --discard <session>");
      process.exit(1);
    }
    return list(ctx);
  }
  const id = resolveId(ctx, flags.planId);
  if (flags.confirm) return confirm(ctx, id);
  if (flags.discard) return discard(ctx, id);
  return show(ctx, id);
}

module.exports = { planCommand };
