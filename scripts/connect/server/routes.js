/**
 * connect — API routes
 *
 * Each route: { method, pattern (RegExp, groups → params), project, handler(reqCtx) }.
 * Routes with `project: true` need ?projId=<id>; the project's context
 * ({ id, name, projectRoot, wiRoot }) is resolved from the global registry and
 * passed as reqCtx.ctx.
 *
 * A handler returns data (sent as JSON), null (404), or undefined when it
 * wrote the response itself (streaming).
 */

const data = require("./data");
const { tokens } = require("./tokens");
const { chat } = require("./chat");
const { listRegisteredProjects } = require("../../utils/registry");
const tool = require("./tool");
const plan = require("./plan");
const lab = require("./lab");
const settings = require("../../utils/connect-settings");

function routes(server) {
  const lifetimeView = () => {
    const c = settings.load();
    return { preset: c.preset, user: c.user, effective: c.effective, source: c.source, warnings: c.warnings, server: server.lifecycle ? server.lifecycle.status() : null };
  };
  const table = [];
  const route = (method, pattern, handler, opts = {}) => table.push({ method, pattern, handler, project: !!opts.project });
  const projectRoute = (method, pattern, handler) => route(method, pattern, handler, { project: true });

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

  // --- The Workitem tool itself (home page, guide, tool chat) ---
  route("GET", /^\/api\/tool$/, () => tool.info());
  route("GET", /^\/api\/tool\/guide$/, () => tool.guide());
  route("POST", /^\/api\/tool\/chat$/, ({ body, res }) => {
    if (!body || !String(body.message || "").trim()) throw Object.assign(new Error("message required"), { status: 400 });
    chat(null, body, res, tool.chatOptions());
    return undefined;
  });

  // --- Per project (?projId=) ---
  projectRoute("GET", /^\/api\/project$/, ({ ctx }) => data.project(ctx));
  projectRoute("GET", /^\/api\/workitems$/, ({ ctx }) => data.workitems(ctx));
  projectRoute("GET", /^\/api\/workitems\/([^/]+)$/, ({ ctx, params }) => data.workitem(ctx, params[0]));
  projectRoute("GET", /^\/api\/docs$/, ({ ctx }) => data.docs(ctx));
  projectRoute("GET", /^\/api\/docs\/([^/]+)$/, ({ ctx, params, query }) => data.doc(ctx, params[0], query.get("v")));
  projectRoute("GET", /^\/api\/search$/, ({ ctx, query }) => data.search(ctx, query.get("q")));
  projectRoute("GET", /^\/api\/graph$/, ({ ctx }) => data.graph(ctx));
  projectRoute("GET", /^\/api\/tokens$/, ({ ctx }) => tokens(ctx));

  // --- Planning sessions (the only routes that write: drafts/, and WI files on confirm) ---
  projectRoute("GET", /^\/api\/plan$/, ({ ctx }) => plan.listSessions(ctx));
  projectRoute("POST", /^\/api\/plan$/, ({ ctx, body }) => plan.createSession(ctx, body));
  projectRoute("GET", /^\/api\/plan\/([^/]+)$/, ({ ctx, params }) => plan.getSession(ctx, params[0]));
  projectRoute("POST", /^\/api\/plan\/([^/]+)\/message$/, ({ ctx, params, body, res }) => {
    plan.message(ctx, params[0], body, res);
    return undefined;
  });
  projectRoute("POST", /^\/api\/plan\/([^/]+)\/confirm$/, ({ ctx, params }) => plan.confirm(ctx, params[0]));
  projectRoute("DELETE", /^\/api\/plan\/([^/]+)$/, ({ ctx, params }) => plan.discard(ctx, params[0]));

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
  projectRoute("POST", /^\/api\/chat$/, ({ ctx, body, res }) => {
    if (!body || !String(body.message || "").trim()) throw Object.assign(new Error("message required"), { status: 400 });
    chat(ctx, body, res);
    return undefined;
  });

  return table;
}

module.exports = { routes };
