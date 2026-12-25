/**
 * connect — API routes
 *
 * Each route: { method, pattern (RegExp, groups → params), project, raw, handler(reqCtx) }.
 * Routes with `project: true` need ?projId=<id>; the project's context
 * ({ id, name, projectRoot, wiRoot }) is resolved from the global registry and
 * passed as reqCtx.ctx.
 *
 * Routes with `raw: true` read the request body themselves (uploads); others get it parsed as JSON.
 *
 * A handler returns data (sent as JSON), null (404), or undefined when it
 * wrote the response itself (streaming).
 */

const data = require("./data");
const { tokens } = require("./tokens");
const { getProject, listRegisteredProjects } = require("../../utils/registry");
const tool = require("./tool");
const plan = require("./plan");
const lab = require("./lab");
const scratch = require("./scratch");
const scratchPlan = require("./scratch-plan");
const attachments = require("./attachments");
const mentions = require("./mentions");
const remotes = require("./remotes");
const settings = require("../../utils/connect-settings");

function routes(server) {
  const lifetimeView = () => {
    const c = settings.load();
    return { preset: c.preset, user: c.user, effective: c.effective, source: c.source, warnings: c.warnings, server: server.lifecycle ? server.lifecycle.status() : null };
  };
  const table = [];
  const route = (method, pattern, handler, opts = {}) => table.push({ method, pattern, handler, project: !!opts.project, raw: !!opts.raw });
  const projectRoute = (method, pattern, handler, opts) => route(method, pattern, handler, { ...opts, project: true });

  /** Upload, show and remove a scratch's or planning session's files. dirOf(reqCtx, write) → folder. */
  const attachmentRoutes = (add, base, dirOf) => {
    add(
      "POST",
      new RegExp(`^${base}/attachments$`),
      async (c) => {
        const f = await attachments.receive(c.req, dirOf(c, true));
        c.res.writeHead(201, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        c.res.end(JSON.stringify(f));
      },
      { raw: true }
    );
    const one = new RegExp(`^${base}/attachments/([0-9a-f]{8})$`);
    add("GET", one, (c) => {
      const f = attachments.find(dirOf(c, false), c.params[c.params.length - 1]);
      return f ? attachments.serve(c.res, f.path) : null;
    });
    add("DELETE", one, (c) => attachments.remove(dirOf(c, true), c.params[c.params.length - 1]));
  };
  /** In a scratch: ?attached=<project ids>&self=<its id>. ?only=plans (after /plan) lists open plans of every project, those of ?first=<ids> before the others. */
  const findMentions = (ctx, query) =>
    query.get("only") === "plans" ? mentions.searchPlans(query.get("q"), query.get("scope"), (query.get("first") || "").split(",")) : mentions.search(ctx, query.get("q"), query.get("scope"), { attached: (query.get("attached") || "").split(",").filter(Boolean), self: query.get("self") });
  /** The project of the page a request comes from (?projId=), or null on Home. */
  const pageProject = (query) => {
    const id = query.get("projId");
    if (!id) return null;
    const p = getProject(id);
    if (!p || !p.available) throw Object.assign(new Error(p ? `Project '${p.name}' is no longer at ${p.projectRoot}.` : `Unknown project id '${id}'.`), { status: p ? 410 : 404 });
    return { id: p.id, name: p.name, projectRoot: p.projectRoot, wiRoot: p.wiRoot };
  };

  // --- Global ---
  route("GET", /^\/api\/projects$/, () => listRegisteredProjects().map(({ id, name, projectRoot, available, lastSeen }) => ({ id, name, projectRoot, available, lastSeen })));
  route("GET", /^\/api\/server$/, () => ({ pid: process.pid, startedAt: server.startedAt, port: server.port, ...require("./index").versionInfo() }));

  // --- Server lifetime config (preset + user config; applies to the shared server) ---
  route("GET", /^\/api\/connect\/settings$/, () => lifetimeView());
  route("POST", /^\/api\/connect\/settings$/, ({ body }) => {
    if (!body || typeof body !== "object") throw Object.assign(new Error("Body must be { set: {...}, reset: [...] }"), { status: 400 });
    const set = body.set && typeof body.set === "object" ? body.set : {};
    const reset = Array.isArray(body.reset) ? body.reset : [];
    settings.update({ set, reset });
    if (server.lifecycle) server.lifecycle.reload(); // apply now, not at the next minute
    return lifetimeView();
  });

  // --- Git hosts of this machine (they write ~/.workitem/.ssh/, and the git config of .workitems/ clones) ---
  route("GET", /^\/api\/remotes$/, () => remotes.list());
  route("POST", /^\/api\/remotes\/key$/, ({ body }) => remotes.key(body));
  route("POST", /^\/api\/remotes\/setup$/, ({ body }) => remotes.setup(body));
  route("POST", /^\/api\/remotes\/test$/, ({ body }) => remotes.test(body));

  // --- Scratches: the saved chats of Home and of every project (?projId= says which page is asking) ---
  route("GET", /^\/api\/scratch$/, ({ query }) => scratch.list(query.get("projId")));
  route("POST", /^\/api\/scratch$/, ({ query, body }) => scratch.create(pageProject(query), body));
  route("GET", /^\/api\/scratch\/([^/]+)$/, ({ params }) => scratch.get(params[0]));
  route("POST", /^\/api\/scratch\/([^/]+)$/, ({ params, body }) => scratch.change(params[0], body));
  route("DELETE", /^\/api\/scratch\/([^/]+)$/, ({ params }) => scratch.remove(params[0]));
  route("POST", /^\/api\/scratch\/([^/]+)\/projects$/, ({ params, body }) => scratch.attach(params[0], body && body.id));
  route("DELETE", /^\/api\/scratch\/([^/]+)\/projects\/([^/]+)$/, ({ params }) => scratch.detach(params[0], params[1]));
  route("POST", /^\/api\/scratch\/([^/]+)\/marks$/, ({ params, body }) => scratch.addMark(params[0], body));
  route("POST", /^\/api\/scratch\/([^/]+)\/marks\/([^/]+)$/, ({ params, body }) => scratch.changeMark(params[0], params[1], body));
  route("DELETE", /^\/api\/scratch\/([^/]+)\/marks\/([^/]+)$/, ({ params }) => scratch.removeMark(params[0], params[1]));
  route("POST", /^\/api\/scratch\/([^/]+)\/topics\/([^/]+)$/, ({ params, body }) => scratch.renameTopic(params[0], params[1], body));
  route("POST", /^\/api\/scratch\/([^/]+)\/topics\/([^/]+)\/summary$/, ({ params }) => scratch.summariseTopic(params[0], params[1]));
  // /plan: the summary for the card, then a new plan or an update; links to plans
  route("POST", /^\/api\/scratch\/([^/]+)\/plan-text$/, ({ params, body }) => scratchPlan.text(params[0], body));
  route("POST", /^\/api\/scratch\/([^/]+)\/plans$/, ({ params, body }) => scratchPlan.start(params[0], body || {}));
  route("POST", /^\/api\/scratch\/([^/]+)\/plans\/link$/, ({ params, body }) => scratchPlan.link(params[0], body));
  route("DELETE", /^\/api\/scratch\/([^/]+)\/plans\/([^/]+)\/([^/]+)$/, ({ params }) => scratch.unlinkPlan(...params));
  route("POST", /^\/api\/scratch\/([^/]+)\/message$/, ({ params, query, body, res }) => {
    scratch.message(pageProject(query), params[0], body, res);
    return undefined;
  });
  attachmentRoutes(route, "/api/scratch/([^/]+)", ({ params }) => scratch.attachmentsDir(params[0]));

  // --- The Workitem tool itself (home page, guide) ---
  route("GET", /^\/api\/tool$/, () => tool.info());
  route("GET", /^\/api\/tool\/guide$/, () => tool.guide());
  route("GET", /^\/api\/tool\/mention$/, ({ query }) => mentions.describe(query.get("token") || ""));
  route("GET", /^\/api\/tool\/mentions$/, ({ query }) => findMentions(null, query));

  // --- Per project (?projId=) ---
  projectRoute("GET", /^\/api\/project$/, ({ ctx }) => data.project(ctx));
  projectRoute("GET", /^\/api\/workitems$/, ({ ctx }) => data.workitems(ctx));
  projectRoute("GET", /^\/api\/workitems\/([^/]+)$/, ({ ctx, params }) => data.workitem(ctx, params[0]));
  projectRoute("GET", /^\/api\/workitems\/([^/]+)\/assets\/([^/]+)$/, ({ ctx, params, res }) => {
    const file = data.workitemAsset(ctx, params[0], params[1]);
    return file ? attachments.serve(res, file) : null;
  });
  projectRoute("GET", /^\/api\/docs$/, ({ ctx }) => data.docs(ctx));
  projectRoute("GET", /^\/api\/docs\/([^/]+)$/, ({ ctx, params, query }) => data.doc(ctx, params[0], query.get("v")));
  projectRoute("GET", /^\/api\/mentions$/, ({ ctx, query }) => findMentions(ctx, query));
  projectRoute("GET", /^\/api\/search$/, ({ ctx, query }) => data.search(ctx, query.get("q")));
  projectRoute("GET", /^\/api\/graph$/, ({ ctx }) => data.graph(ctx));
  projectRoute("GET", /^\/api\/tokens$/, ({ ctx }) => tokens(ctx));

  // --- Planning sessions (the only routes that write: drafts/, and WI files on confirm) ---
  projectRoute("GET", /^\/api\/plan$/, ({ ctx }) => plan.listSessions(ctx));
  projectRoute("POST", /^\/api\/plan$/, ({ ctx, body }) => plan.createSession(ctx, body));
  projectRoute("GET", /^\/api\/plan\/([^/]+)$/, ({ ctx, params }) => {
    const s = plan.getSession(ctx, params[0]);
    return s && { ...s, ...scratchPlan.planPage(ctx, s) };
  });
  projectRoute("POST", /^\/api\/plan\/([^/]+)$/, ({ ctx, params, body }) => plan.rename(ctx, params[0], body));
  projectRoute("POST", /^\/api\/plan\/([^/]+)\/scratch$/, ({ ctx, params, body }) => scratchPlan.branch(ctx, params[0], body));
  projectRoute("POST", /^\/api\/plan\/([^/]+)\/message$/, ({ ctx, params, body, res }) => {
    plan.message(ctx, params[0], body, res);
    return undefined;
  });
  projectRoute("POST", /^\/api\/plan\/([^/]+)\/confirm$/, ({ ctx, params }) => plan.confirm(ctx, params[0]));
  projectRoute("DELETE", /^\/api\/plan\/([^/]+)$/, ({ ctx, params }) => plan.discard(ctx, params[0]));
  attachmentRoutes(projectRoute, "/api/plan/([^/]+)", ({ ctx, params }, write) => plan.attachmentsDir(ctx, params[0], { write }));

  // --- KB Lab (writes doc/.lab/, and doc/<slug>/ on save) ---
  projectRoute("GET", /^\/api\/lab$/, ({ ctx }) => lab.listSessions(ctx));
  projectRoute("POST", /^\/api\/lab$/, ({ ctx, body }) => lab.createSession(ctx, body));
  projectRoute("GET", /^\/api\/lab\/([^/]+)$/, ({ ctx, params }) => lab.getSession(ctx, params[0]));
  projectRoute("POST", /^\/api\/lab\/([^/]+)\/message$/, ({ ctx, params, body, res }) => {
    lab.message(ctx, params[0], body, res);
    return undefined;
  });
  projectRoute("POST", /^\/api\/lab\/([^/]+)\/save$/, ({ ctx, params, body }) => lab.save(ctx, params[0], body));
  projectRoute("DELETE", /^\/api\/lab\/([^/]+)$/, ({ ctx, params }) => lab.discard(ctx, params[0]));

  return table;
}

module.exports = { routes };
