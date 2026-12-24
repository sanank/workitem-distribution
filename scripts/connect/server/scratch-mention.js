/**
 * connect — @scratch:<id> and @scratch:<id>#<topic> in a message
 *
 * The agent never gets the scratch's folder: messages.jsonl also holds the skipped parts. It
 * gets a copy without them, written into the folder it runs in (mentioned/<id>.md) and made
 * again with every message that mentions the scratch. Loaded by mentions.js.
 */

const fs = require("fs");
const path = require("path");
const marks = require("./marks");
const scratch = require("./scratch");

/** Today's names: { title, label (of the topic, or null), project (its current one) }, or null when it is gone. */
function find(id, topic) {
  const s = scratch.brief(id);
  if (!s) return null;
  const t = topic && s.topics.find((x) => x.id === topic);
  if (topic && !t) return null;
  return { title: s.title || "Untitled chat", label: t ? t.label : null, project: s.currentProject };
}

function summaryState(t) {
  if (!t.summary) return "no summary yet: read the messages";
  if (t.summary.state === "current") return "summary up to date";
  return t.summary.state === "newer" ? `the summary misses the last ${t.summary.newer} messages: read those too` : "the summary is out of date: read the messages";
}

/**
 * Write the copy into dir/mentioned/ and keep the scratch, so the mention doesn't break after
 * 7 days. Returns { path, note }: note says how far the summaries can be trusted.
 */
function copyTo(dir, id, topic) {
  const { title } = find(id, topic);
  const own = scratch.dirOf(id);
  const messages = scratch.readMessages(id);
  const v = marks.view(own, messages);
  const topics = v.topics.filter((t) => !topic || t.id === topic);
  const texts = (ids) => messages.filter((m) => ids.includes(m.id)).map((m) => scratch.messageText(m)).join("\n\n");
  const open = topic ? [] : marks.fresh(own, messages, marks.REST, null);

  const parts = [
    `# ${title}`,
    "A saved chat of the user. Parts the user skipped are left out. A bare WI#012 belongs to the project named with its message.",
    ...topics.map((t) => `## Summary: ${t.label} (${summaryState(t)})${t.summary ? `\n\n${t.summary.text}` : ""}`),
    ...topics.map((t) => `## Messages: ${t.label}\n\n${texts(marks.fresh(own, messages, t.id, null))}`),
    ...(open.length ? [`## Messages without a topic\n\n${texts(open)}`] : []),
  ];
  const file = path.join(dir, "mentioned", `${id}${topic ? `-${topic}` : ""}.md`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${parts.join("\n\n")}\n`);
  scratch.keep(id);
  const note = [...topics.map((t) => `${t.label}: ${summaryState(t)}`), ...(open.length ? [`${open.length} messages without a topic`] : [])].join("; ");
  return { path: file, note: note || "it has no messages yet" };
}

/** For the picker: every scratch and each of its topics. First those with projId attached, then kept ones, then by last use. */
function entries(projId) {
  const here = (s) => s.projects.includes(projId);
  return scratch
    .index()
    .sort((a, b) => here(b) - here(a) || !b.expiresAt - !a.expiresAt || String(b.updatedAt).localeCompare(String(a.updatedAt)))
    .flatMap((s) => [null, ...s.topics].map((t) => ({ id: s.id, title: s.title, topic: t && t.id, label: t && t.label, projects: s.projects })));
}

module.exports = { find, copyTo, entries };
