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
