/**
 * /workitem --feedback Handler v1.0.0
 *
 * Collects feedback (rating + comment) and appends to feedback.md.
 * Can be tied to a specific WI or general.
 *
 * Usage:
 *   node feedback.js <wi-root> [--wi <id>] --rating <1-5> --comment "<text>"
 *   node feedback.js <wi-root> --list
 */

const fs = require("fs");
const path = require("path");

function formatDateTime() {
  const now = new Date();
  const istOffset = 5.5 * 60 * 60 * 1000;
  const ist = new Date(now.getTime() + istOffset);

  const year = ist.getUTCFullYear();
  const month = String(ist.getUTCMonth() + 1).padStart(2, "0");
  const day = String(ist.getUTCDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
}

function addFeedback(wiRoot, options) {
  const feedbackPath = path.join(wiRoot, "feedback.md");

  if (!fs.existsSync(feedbackPath)) {
    fs.writeFileSync(feedbackPath, "# Feedback\n\n");
  }

  const { wiId, rating, comment } = options;
  const date = formatDateTime();
  const scope = wiId ? `WI#${wiId}` : "General";

  const entry = [
    `### ${date} | ${scope}`,
    `**Rating:** ${rating}/5`,
    `**Feedback:** ${comment}`,
    "",
    "",
  ].join("\n");

  fs.appendFileSync(feedbackPath, entry);

  console.log(`Feedback recorded: ${scope} — ${rating}/5`);
  return { date, scope, rating, comment };
}

function listFeedback(wiRoot, filterWiId) {
  const feedbackPath = path.join(wiRoot, "feedback.md");

  if (!fs.existsSync(feedbackPath)) {
    console.log("No feedback file found.");
    return [];
  }

  const content = fs.readFileSync(feedbackPath, "utf-8");
  const entries = [];
  const blocks = content.split(/^### /m).filter((b) => b.trim());

  for (const block of blocks) {
    const lines = block.trim().split("\n");
    const headerMatch = lines[0].match(/^([\d-]+)\s*\|\s*(.+)$/);
    if (!headerMatch) continue;

    const date = headerMatch[1];
    const scope = headerMatch[2].trim();
    const ratingMatch = lines.find((l) => l.startsWith("**Rating:**"));
    const commentMatch = lines.find((l) => l.startsWith("**Feedback:**"));

    const rating = ratingMatch
      ? parseInt(ratingMatch.match(/(\d)/)?.[1] || "0", 10)
      : 0;
    const comment = commentMatch
      ? commentMatch.replace("**Feedback:** ", "")
      : "";

    if (filterWiId && !scope.includes(`WI#${filterWiId}`)) continue;

    entries.push({ date, scope, rating, comment });
  }

  if (entries.length === 0) {
    console.log("No feedback entries found.");
  } else {
    console.log(`Feedback entries: ${entries.length}\n`);
    for (const e of entries) {
      console.log(`  ${e.date} | ${e.scope} | ${e.rating}/5`);
      console.log(`    ${e.comment}`);
      console.log();
    }
  }

  return entries;
}

function getFeedbackStats(wiRoot) {
  const feedbackPath = path.join(wiRoot, "feedback.md");
  if (!fs.existsSync(feedbackPath)) return null;

  const entries = listFeedback(wiRoot);
  if (entries.length === 0) return null;

  const avg =
    entries.reduce((sum, e) => sum + e.rating, 0) / entries.length;

  return {
    total: entries.length,
    averageRating: Math.round(avg * 10) / 10,
  };
}

// --- CLI ---

if (require.main === module) {
  const args = process.argv.slice(2);
  const wiRoot = args[0];

  if (!wiRoot) {
    console.log("Usage:");
    console.log('  node feedback.js <wi-root> --rating <1-5> --comment "<text>" [--wi <id>]');
    console.log("  node feedback.js <wi-root> --list [--wi <id>]");
    process.exit(1);
  }

  if (args.includes("--list")) {
    const wiIdx = args.indexOf("--wi");
    const wiId = wiIdx !== -1 ? args[wiIdx + 1] : null;
    listFeedback(path.resolve(wiRoot), wiId);
  } else {
    const ratingIdx = args.indexOf("--rating");
    const commentIdx = args.indexOf("--comment");
    const wiIdx = args.indexOf("--wi");

    const rating = ratingIdx !== -1 ? parseInt(args[ratingIdx + 1], 10) : null;
    const comment = commentIdx !== -1 ? args[commentIdx + 1] : null;
    const wiId = wiIdx !== -1 ? args[wiIdx + 1] : null;

    if (!rating || !comment) {
      console.log("Error: --rating and --comment are required.");
      process.exit(1);
    }

    if (rating < 1 || rating > 5) {
      console.log("Error: Rating must be between 1 and 5.");
      process.exit(1);
    }

    addFeedback(path.resolve(wiRoot), { wiId, rating, comment });
  }
}

module.exports = { addFeedback, listFeedback, getFeedbackStats };
