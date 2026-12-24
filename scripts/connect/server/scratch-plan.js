/**
 * connect — from a scratch to a plan (/plan)
 *
 * text() writes the summary the user edits and approves; nothing is created by it. start()
 * gives the approved text to a new plan or to one the scratch is linked to:
 *   - the chosen messages go to the plan's sources/<scratch id>.md, skipped ones never
 *   - the text becomes the plan's waiting message, sent when the plan is opened (plan.js)
 *   - the plan records which messages it has ("carried"), so an update brings only new ones
 *
 * branch() is the other way: /scratch in a plan opens a scratch that starts with a brief of the
 * plan. /plan there takes back everything new, also what has no topic (marks.REST).
 *
 * The scratch keeps { project, plan, title, parent, lastUsedAt } per plan, and for a parent plan
 * what its agent has seen of it. The plan's state is always read from the plan itself.
 */

const { getProject } = require("../../utils/registry");
const { sessionTitle } = require("./session-store");
const attachments = require("./attachments");
const marks = require("./marks");
const plan = require("./plan");
const scratch = require("./scratch");

const AT_ONCE = 3; // summaries written at the same time
const BRIEF = { messages: 4, chars: 8000 }; // the plan's latest messages; at most so much of each

const fail = (status, message) => Object.assign(new Error(message), { status });

function projectCtx(id, message) {
  const p = getProject(id);
  if (!p || !p.available) throw fail(400, message);
  return { id: p.id, name: p.name, projectRoot: p.projectRoot, wiRoot: p.wiRoot };
}

/** An open plan as { ctx, id, session }; throws when it is gone or closed. */
function openPlan(ref) {
  const ctx = projectCtx(ref && ref.project, "The project of this plan is not registered, or is no longer in its folder.");
  const session = plan.peek(ctx, ref.id);
  if (!session) throw fail(410, "This plan was discarded. You can start a new one.");
  if (session.status !== "open") throw fail(409, "This plan was already confirmed. You can start a new one.");
  return { ctx, id: session.id, session };
}

const sourceOf = (session, id) => ((session && session.sources) || []).find((s) => s.scratch === id);
const carriedOf = (source, topic) => (source ? (topic === marks.REST ? source.rest : (source.topics.find((t) => t.id === topic) || {}).carried) : null) || [];
/** The topics, and the open part like one more; it is called by the chat's title. */
const withRest = (v, title) => [...v.topics, ...(v.open.count ? [{ id: marks.REST, label: title || "This chat", count: v.open.count, summary: null }] : [])];

/** The attachments and links of some messages. */
function extrasOf(messages) {
  const files = messages.flatMap((m) => m.attachments || []);
  return { files: [...new Map(files.map((f) => [f.id, f])).values()], links: [...new Set(messages.flatMap((m) => m.links || []))] };
}

/** Run fn for every item, at most `limit` at a time; results in order. */
async function pool(items, limit, fn) {
  const out = [];
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/**
 * The summary for the card. body: { topics: [topic ids, or "rest" for the open part], plan: { project, id } | null }.
 * For a new plan: each topic's own summary, refreshed when it is missing or out of date. For
 * a linked plan: only the messages it doesn't have yet; topics without any are left out.
 * Resolves with { parts: [{ topic, label, text, covers, count, error }], files, links }; a
 * failed run leaves its part without text, so the user can try again or write it.
 */
async function text(id, body) {
  const chat = scratch.brief(id);
  if (!chat) throw fail(404, "This chat no longer exists.");
  const target = body && body.plan ? openPlan(body.plan) : null;
  const dir = scratch.dirOf(id);
  const messages = scratch.readMessages(id);
  const wanted = (body && body.topics) || [];
  const topics = withRest(marks.view(dir, messages), chat.title).filter((t) => wanted.includes(t.id));
  if (!topics.length) throw fail(400, "Choose at least one topic.");
  const source = target && sourceOf(target.session, id);

  const jobs = topics
    .map((t) => ({ topic: t, ids: marks.fresh(dir, messages, t.id, source) }))
    .filter((j) => j.ids.length);
  const parts = await pool(jobs, AT_ONCE, async ({ topic, ids }) => {
    const part = { topic: topic.id, label: topic.label, text: "", covers: marks.toRanges(ids, messages), count: ids.length, error: null };
    try {
      if (ids.length < topic.count || topic.id === marks.REST) {
        const job = { label: topic.label, old: null, known: target && target.session.description, messages: messages.filter((m) => ids.includes(m.id)) };
        part.text = await scratch.runSummary(id, `${topic.id}>${target ? target.id : "new"}`, job);
      } else {
        if (!topic.summary || topic.summary.state !== "current") await scratch.summariseTopic(id, topic.id);
        const saved = marks.savedSummary(dir, topic.id);
        if (saved) Object.assign(part, { text: saved.text, covers: saved.covers }); // the chat may have gone on meanwhile
      }
    } catch (e) {
      part.error = e.message;
    }
    return part;
  });
  const covered = new Set(parts.flatMap((p) => marks.fromRanges(p.covers, messages)));
  return { parts, ...extrasOf(messages.filter((m) => covered.has(m.id))) };
}

/** The messages as the plan's own copy. files: the attachments that go with them. */
function asMarkdown(sections, files) {
  const kept = new Set(files.map((f) => f.id));
  const one = (m) => scratch.messageText(m, (m.attachments || []).filter((a) => kept.has(a.id)).map((a) => `attachments/${a.id}-${a.name}`));
  return sections.map((s) => [`## ${s.label} (added ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC)`, ...s.messages.map(one)].join("\n\n")).join("\n\n");
}

/**
 * Give the approved text to a plan. body: { text, title, topics: [{ id, covers }], leaveOut:
 * [attachment ids and links], and project (a new plan) or plan: { project, id } (an update) }.
 * Returns { plan: { project, id }, …the scratch }.
 */
function start(id, body = {}) {
  const approved = String(body.text || "").trim();
  if (!approved) throw fail(400, "The summary is empty.");
  const list = scratch.get(id);
  if (!list) throw fail(404, "This chat no longer exists.");
  const target = body.plan ? openPlan(body.plan) : null;
  const ctx = target ? target.ctx : projectCtx(body.project, "Choose the project of the plan.");
  const dir = scratch.dirOf(id);
  const { messages } = list;
  const source = target && sourceOf(target.session, id);

  // Only what the text covers, still belongs to its topic and is new for this plan
  const covers = new Map((Array.isArray(body.topics) ? body.topics : []).map((t) => [t && t.id, t && t.covers]));
  const sections = withRest(list.marks, list.title)
    .filter((t) => covers.has(t.id))
    .map((t) => {
      const covered = marks.fromRanges(covers.get(t.id), messages);
      const ids = marks.fresh(dir, messages, t.id, source).filter((x) => covered.includes(x));
      return { id: t.id, label: t.label, ids, messages: messages.filter((m) => ids.includes(m.id)) };
    })
    .filter((s) => s.ids.length);
  if (!sections.length) throw fail(409, target ? "This plan already has these messages." : "The topics have changed since this summary was written. Write it again.");

  const out = new Set(Array.isArray(body.leaveOut) ? body.leaveOut : []);
  const extras = extrasOf(sections.flatMap((s) => s.messages));
  const stored = attachments.list(scratch.attachmentsDir(id));
  const files = extras.files.filter((f) => !out.has(f.id)).flatMap((f) => stored.find((x) => x.id === f.id) || []);
  const links = extras.links.filter((l) => !out.has(l));

  // What the plan has of this scratch from now on
  const topics = new Map(((source && source.topics) || []).map((t) => [t.id, t]));
  let rest = carriedOf(source, marks.REST);
  for (const s of sections) {
    const carried = marks.toRanges([...marks.fromRanges(carriedOf(source, s.id), messages), ...s.ids], messages);
    if (s.id === marks.REST) rest = carried;
    else topics.set(s.id, { id: s.id, label: s.label, carried });
  }
  const load = { source: { scratch: id, title: list.title, topics: [...topics.values()], ...(rest.length ? { rest } : {}) }, markdown: asMarkdown(sections, files), files, links };

  let planId;
  if (target) {
    planId = target.id;
    plan.carry(ctx, planId, { ...load, text: `More from the chat this plan is linked to:\n\n${approved}` });
  } else {
    const made = plan.createSession(ctx, { title: body.title, description: approved });
    planId = made.id;
    try {
      const { title } = plan.peek(ctx, planId);
      plan.carry(ctx, planId, { ...load, text: `${title ? `Title: ${title}\n\n` : ""}${approved}` });
    } catch (e) {
      plan.discard(ctx, planId); // don't leave half a plan behind
      throw e;
    }
    // The thinking led to a plan of its own: the ones it was opened from are not waiting any more
    for (const p of list.plans.filter((x) => x.parent && x.state === "open")) {
      const of = getProject(p.project.id);
      const s = plan.peek(of, p.id);
      if (s && s.paused && s.paused.scratch === id) plan.pause(of, p.id, null);
    }
  }
  return { plan: { project: ctx.id, id: planId }, ...scratch.linkPlan(id, ctx.id, plan.peek(ctx, planId)) };
}

/** /plan @plan: the plan becomes a parent of the scratch. Nothing in the plan changes. */
function link(id, ref) {
  const { ctx, session } = openPlan(ref);
  return scratch.linkPlan(id, ctx.id, session, { parent: true, seen: plan.snapshot(ctx, session.id) });
}

/** What a new scratch starts with: no agent call. */
function briefOf(session, title) {
  const latest = session.messages.filter((m) => m.text).slice(-BRIEF.messages);
  const cut = (t) => (t.length > BRIEF.chars ? `${t.slice(0, BRIEF.chars)}\n(shortened)` : t);
  return [
    `This chat was opened from the plan "${sessionTitle(session)}", to think something through before the plan goes on.`,
    ...(title ? [`What the user wants to think about: ${title}`] : []),
    "",
    "Task description of the plan:",
    "<plan_description>",
    session.description,
    "</plan_description>",
    ...(latest.length ? ["", `Its latest messages (${latest.length} of ${session.messages.length}):`, "<plan_messages>", latest.map((m) => `${m.role === "user" ? "User" : "Planning agent"}: ${cut(m.text)}`).join("\n\n"), "</plan_messages>"] : []),
  ].join("\n");
}

/** /scratch in a plan. body: { title } opens a new scratch linked to it, { scratch: id } one it already has. Returns { id }. */
function branch(ctx, planId, body) {
  const { session } = openPlan({ project: ctx.id, id: planId });
  if (session.busy) throw fail(409, "The agent is still working on this plan. Try again when it is done.");
  const again = body && body.scratch;
  if (again) {
    if (!scratch.linkedTo(ctx.id, planId).some((s) => s.id === again)) throw fail(404, "This chat is not linked to the plan, or was deleted.");
    scratch.linkPlan(again, ctx.id, session, { parent: true });
    plan.pause(ctx, planId, again);
    return { id: again };
  }
  const title = String((body && body.title) || "").replace(/\s+/g, " ").trim();
  const { id } = scratch.create(ctx, {}, title || `From ${sessionTitle(session)}`);
  scratch.linkPlan(id, ctx.id, session, { parent: true, opened: true, brief: briefOf(session, title), seen: plan.snapshot(ctx, planId) });
  plan.pause(ctx, planId, id);
  return { id };
}

/**
 * For the plan's page: sources (below), paused: { scratch, title } while the user thinks in a
 * scratch, scratches: those linked to it, ledTo: plans started from scratches it was opened in.
 */
function planPage(ctx, session) {
  const linked = scratch.linkedTo(ctx.id, session.id);
  const own = (s) => s.plans.find((l) => l.project === ctx.id && l.plan === session.id);
  const thinking = session.paused && scratch.brief(session.paused.scratch);
  const led = linked.filter((s) => own(s).opened).flatMap((s) => s.plans.filter((l) => !l.parent));
  return {
    sources: sourcesView(session),
    paused: thinking ? { scratch: session.paused.scratch, title: thinking.title } : null,
    scratches: linked.filter((s) => own(s).parent).map((s) => ({ id: s.id, title: s.title, updatedAt: s.updatedAt })),
    ledTo: [...new Map(led.map((l) => [l.plan, l])).values()].flatMap((l) => {
      const p = getProject(l.project);
      const s = p && p.available && plan.peek(p, l.plan);
      return s ? [{ project: l.project, id: l.plan, title: sessionTitle(s) }] : [];
    }),
  };
}

/** Where a plan came from, with today's names. A deleted scratch keeps its old ones. */
function sourcesView(session) {
  return (session.sources || []).map((s) => {
    const now = scratch.brief(s.scratch);
    const topics = s.topics.map((t) => {
      const found = now && now.topics.find((x) => x.id === t.id);
      return { id: t.id, label: found ? found.label : t.label, available: !!found };
    });
    return { scratch: s.scratch, title: (now && now.title) || s.title, available: !!now, topics };
  });
}

module.exports = { text, start, link, branch, planPage };
