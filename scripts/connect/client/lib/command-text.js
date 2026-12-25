// Recognising a slash command. No DOM needed, so the tests can load it.

/**
 * The command a message is, or null: { command, arg }. Only a known command at the very start
 * counts; "/usr/bin", "/unknown" and "see /mark" are normal text.
 * @param {string} text
 * @param {{ name: string }[]} commands
 */
export function parseCommand(text, commands) {
  const m = /^\/([a-z]+)(?:\s+([\s\S]*))?$/.exec(text.trimEnd());
  const command = m && commands.find((c) => c.name === m[1]);
  return command ? { command, arg: (m[2] || "").trim() } : null;
}

/**
 * The command being typed at the caret: { start, end, typed }, or null. A "/" at the start or
 * after white space, then only lower-case letters; "and/or", "/usr/bin" and "https://" don't count.
 * end: the caret, or the end of a command's whole name when the caret is inside it.
 * @param {string[]} names  the commands there are
 */
export function commandAt(text, caret, names) {
  const m = /(?:^|\s)\/([a-z]*)$/.exec(text.slice(0, caret));
  if (!m) return null;
  const rest = /^\S*/.exec(text.slice(caret))[0]; // existing text may follow the caret directly
  if (rest.includes("/")) return null;
  return { start: caret - m[1].length - 1, end: names.includes(m[1] + rest) ? caret + rest.length : caret, typed: m[1] };
}

/**
 * A command that was picked within a message: { arg, rest: { text, caret } }, or null once the
 * text before or after it was edited. rest: the message without it, and where it was.
 * @param {{ name: string, before: string, after: string }} picked  the text around it when it was picked
 */
export function followCommand(text, { name, before, after }) {
  if (text.length < before.length + after.length || !text.startsWith(before) || !text.endsWith(after)) return null;
  const m = /^\/([a-z]+)(?:\s+([\s\S]*))?$/.exec(text.slice(before.length, text.length - after.length));
  if (!m || m[1] !== name) return null;
  // There was a space, or nothing, before the command: one space is enough
  return { arg: (m[2] || "").trim(), rest: { text: before + after.replace(/^ /, ""), caret: before.length } };
}

/**
 * What follows /plan: topic labels, separated by commas, and at most one @plan, in any order.
 * parse: parseMentions of lib/mentions.js.
 * Returns { labels, plan: { project, id } | null, error }.
 */
export function parsePlanArg(arg, parse) {
  const found = parse(arg);
  const plans = found.filter((m) => m.plan);
  let rest = arg;
  for (const m of [...plans].reverse()) rest = `${rest.slice(0, m.index)},${rest.slice(m.index + m.token.length)}`;
  const error = plans.length > 1 ? "Name one plan at a time." : /(^|[\s,(])@/.test(rest) ? "Choose a plan from the @ list." : null;
  const labels = rest.split(",").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  const unique = labels.filter((l, i) => labels.findIndex((x) => x.toLowerCase() === l.toLowerCase()) === i);
  return { labels: unique, plan: plans[0] ? { project: plans[0].project, id: plans[0].plan } : null, error };
}
