/**
 * connect — marks: a scratch divided into topics
 *
 * marks.json, next to the scratch's messages.jsonl (which is never changed):
 *   { nextTopic, nextLine,
 *     topics: [{ id: "t1", label, summary: { text, covers: [["m5", "m10"]], at } | null }],
 *     lines:  [{ id: "l1", after: "m4", topic: "t1" | null, at }] }
 *
 * A line closes the section above it, up to the previous line. With a topic it names that
 * section, without one the section is skipped. The messages after the last line are the open
 * part. Several sections can share a topic. Topic and line ids are never reused.
 */

const fs = require("fs");
const path = require("path");
const { readJson, writeJsonAtomic } = require("./session-store");

const LABEL_CHARS = 60;
const fail = (status, message) => Object.assign(new Error(message), { status });
const file = (dir) => path.join(dir, "marks.json");
const same = (a, b) => a.toLowerCase() === b.toLowerCase();

function read(dir) {
  const d = readJson(file(dir));
  if (!d && fs.existsSync(file(dir))) throw fail(500, `The marks of this chat can't be read: ${file(dir)}`); // don't overwrite them
  return { nextTopic: 1, nextLine: 1, topics: [], lines: [], ...d };
}

function write(dir, d) {
  d.topics = d.topics.filter((t) => d.lines.some((l) => l.topic === t.id)); // its last section is gone
  writeJsonAtomic(file(dir), d);
}

/** Only messages with an id count; notes have none. */
const counted = (messages) => messages.filter((m) => m.id);

/** The sections the lines make: { closed: [{ line, ids }], open: ids }, in chat order. */
function sections(d, messages) {
  const ids = counted(messages).map((m) => m.id);
  const lines = d.lines.map((line) => ({ line, at: ids.indexOf(line.after) })).filter((x) => x.at >= 0).sort((a, b) => a.at - b.at);
  let from = 0;
  const closed = lines.map(({ line, at }) => {
    const own = ids.slice(from, at + 1);
    from = at + 1;
    return { line, ids: own };
  });
  return { closed, open: ids.slice(from) };
}

/** A label as it is stored, or null for a blank one (skip). */
function checkLabel(label) {
  const text = String(label ?? "").trim();
  if (!text) return null;
  if (/[\r\n]/.test(text)) throw fail(400, "A label is one line.");
  if ([...text].length > LABEL_CHARS) throw fail(400, `A label has at most ${LABEL_CHARS} characters.`);
  if (/[,@]/.test(text)) throw fail(400, "A label can't contain a comma or @.");
  return text;
}

/** The id of the topic with this label; a new topic when there is none. */
function topicFor(d, label) {
  if (!label) return null;
  let t = d.topics.find((x) => same(x.label, label));
  if (!t) d.topics.push((t = { id: `t${d.nextTopic++}`, label, summary: null }));
  return t.id;
}

/** A line goes after an answer, or after the last question when it got none. */
function checkPlace(after, messages) {
  const all = counted(messages);
  const m = all.find((x) => x.id === after);
  if (!m) throw fail(400, "This message is not in the chat.");
  if (m.role !== "agent" && m !== all[all.length - 1]) throw fail(400, "A mark goes after an answer of the agent.");
}

function lineOf(d, id) {
  const line = d.lines.find((l) => l.id === id);
  if (!line) throw fail(404, "This mark no longer exists.");
  return line;
}

/**
 * Add a line. after: a message id; without it, the end of the chat. Where a line exists
 * already, that one gets the label. Returns true for a named mark.
 */
function add(dir, messages, { after, label } = {}) {
  const d = read(dir);
  const text = checkLabel(label);
  if (after === undefined) {
    const { open } = sections(d, messages);
    if (!open.length) throw fail(409, "Nothing new to mark.");
    after = open[open.length - 1];
  }
  checkPlace(after, messages);
  let line = d.lines.find((l) => l.after === after);
  if (!line) d.lines.push((line = { id: `l${d.nextLine++}`, after, topic: null, at: new Date().toISOString() }));
  line.topic = topicFor(d, text);
  write(dir, d);
  return !!text;
}

/** Move a line (after) and/or change its label ("" or null: skip). Returns true when it was given a name. */
function change(dir, messages, id, body = {}) {
  const d = read(dir);
  const line = lineOf(d, id);
  const text = body.label === undefined ? null : checkLabel(body.label);
  if (body.after !== undefined) {
    checkPlace(body.after, messages);
    const ids = counted(messages).map((m) => m.id);
    const { closed } = sections(d, messages);
    const i = closed.findIndex((s) => s.line === line);
    const to = ids.indexOf(body.after);
    const before = i > 0 ? ids.indexOf(closed[i - 1].line.after) : -1;
    const next = closed[i + 1] ? ids.indexOf(closed[i + 1].line.after) : ids.length;
    if (to <= before || to >= next) throw fail(409, "A mark can only move between the marks before and after it.");
    line.after = body.after;
  }
  if (body.label !== undefined) line.topic = topicFor(d, text);
  write(dir, d);
  return !!text;
}

/** Its section joins the one below, or the open part. */
function remove(dir, id) {
  const d = read(dir);
  const line = lineOf(d, id);
  d.lines = d.lines.filter((l) => l !== line);
  write(dir, d);
}

function topicOf(d, id) {
  const t = d.topics.find((x) => x.id === id);
  if (!t) throw fail(404, "This topic no longer exists.");
  return t;
}

/** Rename a topic, so all its sections. */
function rename(dir, id, label) {
  const d = read(dir);
  const t = topicOf(d, id);
  const text = checkLabel(label);
  if (!text) throw fail(400, "A topic needs a name.");
  if (d.topics.some((x) => x !== t && same(x.label, text))) throw fail(409, `There is already a topic "${text}".`);
  t.label = text;
  write(dir, d);
}

// --- Summaries ---

/** Neighbouring messages as [first, last] pairs. */
function ranges(ids, all) {
  const out = [];
  for (const id of ids) {
    const last = out[out.length - 1];
    if (last && all.indexOf(id) === all.indexOf(last[1]) + 1) last[1] = id;
    else out.push([id, id]);
  }
  return out;
}

const expand = (covers, all) => covers.flatMap(([a, b]) => all.slice(all.indexOf(a), all.indexOf(b) + 1));

const topicIds = (d, messages, id) => sections(d, messages).closed.filter((s) => s.line.topic === id).flatMap((s) => s.ids);

/**
 * How a summary compares with its topic now: { state, newer: ids }.
 * state: "none", "current", "newer" (only messages at the end were added) or "changed".
 */
function summaryState(topic, ids, all) {
  if (!topic.summary) return { state: "none", newer: [] };
  const covered = expand(topic.summary.covers, all);
  const newer = ids.filter((id) => !covered.includes(id));
  const kept = covered.every((id) => ids.includes(id));
  if (kept && !newer.length) return { state: "current", newer };
  const later = newer.every((id) => all.indexOf(id) > all.indexOf(covered[covered.length - 1]));
  return kept && later ? { state: "newer", newer } : { state: "changed", newer: [] };
}

// --- For plans (scratch-plan.js) ---

const allIds = (messages) => counted(messages).map((m) => m.id);

/** Message ids as ranges, in chat order, and back. Unknown ids and malformed ranges are left out. */
function toRanges(ids, messages) {
  const all = allIds(messages);
  return ranges(all.filter((id) => ids.includes(id)), all);
}
function fromRanges(list, messages) {
  const all = allIds(messages);
  const valid = (Array.isArray(list) ? list : []).filter((r) => Array.isArray(r) && r.length === 2 && r.every((id) => all.includes(id)));
  return [...new Set(expand(valid, all))];
}

/** Stands for the open part where a topic id is expected. */
const REST = "rest";

/**
 * The messages of a topic (or REST) that a plan doesn't have yet. source: the plan's entry for
 * this scratch, { topics: [{ id, carried }], rest } (ranges; rest: sent while they had no topic),
 * or null for all of them.
 */
function fresh(dir, messages, topic, source) {
  const { topics = [], rest = [] } = source || {};
  const had = fromRanges([...(rest || []), ...topics.filter((t) => topic === REST || t.id === topic).flatMap((t) => t.carried)], messages);
  const d = read(dir);
  const ids = topic === REST ? sections(d, messages).open : topicIds(d, messages, topic);
  return ids.filter((id) => !had.includes(id));
}

/** { text, covers, at } of a topic, or null. */
const savedSummary = (dir, topic) => (read(dir).topics.find((t) => t.id === topic) || { summary: null }).summary;

// --- Writing summaries ---

/** What a summary run needs: the label, the messages to read, and the old text when it only has to be extended. */
function summaryJob(dir, messages, id) {
  const d = read(dir);
  const t = topicOf(d, id);
  const all = counted(messages).map((m) => m.id);
  const ids = topicIds(d, messages, id);
  const { state, newer } = summaryState(t, ids, all);
  const wanted = state === "newer" ? newer : ids;
  return { label: t.label, old: state === "newer" ? t.summary.text : null, messages: messages.filter((m) => wanted.includes(m.id)), covers: ranges(ids, all) };
}

/** Save it, unless the topic was removed meanwhile. */
function saveSummary(dir, id, text, covers) {
  const d = read(dir);
  const t = d.topics.find((x) => x.id === id);
  if (!t) return;
  t.summary = { text, covers, at: new Date().toISOString() };
  write(dir, d);
}

// --- For the page ---

const names = (dir) => {
  try {
    return read(dir).topics.map(({ id, label }) => ({ id, label }));
  } catch {
    return []; // the list of chats still opens
  }
};

/** Sections, open part and topics. A section: { line, topic, at, from, to, count }. */
function view(dir, messages) {
  const d = read(dir);
  const all = counted(messages).map((m) => m.id);
  const { closed, open } = sections(d, messages);
  const span = (ids) => ({ from: ids[0] || null, to: ids[ids.length - 1] || null, count: ids.length });
  const list = closed.map(({ line, ids }) => ({ line: line.id, topic: line.topic, at: line.at, ...span(ids) }));
  return {
    sections: list,
    open: span(open),
    // In the order they first appear in the chat
    topics: [...new Set(list.map((s) => s.topic).filter(Boolean))].map((id) => {
      const t = d.topics.find((x) => x.id === id);
      const ids = topicIds(d, messages, id);
      const { state, newer } = summaryState(t, ids, all);
      return { id, label: t.label, count: ids.length, summary: t.summary ? { text: t.summary.text, at: t.summary.at, state, newer: newer.length } : null };
    }),
  };
}

module.exports = { read, sections, checkLabel, add, change, remove, rename, REST, toRanges, fromRanges, fresh, savedSummary, summaryJob, saveSummary, names, view };
