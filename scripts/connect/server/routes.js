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

const fs = require("fs");
const data = require("./data");
const { tokens } = require("./tokens");
const { chat } = require("./chat");
const { listRegisteredProjects } = require("../../utils/registry");
const tool = require("./tool");
const plan = require("./plan");
const lab = require("./lab");
const attachments = require("./attachments");
const mentions = require("./mentions");
const settings = require("../../utils/connect-settings");

function routes(server) {
  const lifetimeView = () => {
    const c = settings.load();
    return { preset: c.preset, user: c.user, effective: c.effective, source: c.source, warnings: c.warnings, server: server.lifecycle ? server.lifecycle.status() : null };
  };
  const table = [];
  const route = (method, pattern, handler, opts = {}) => table.push({ method, pattern, handler, project: !!opts.project, raw: !!opts.raw });
  const projectRoute = (method, pattern, handler, opts) => route(method, pattern, handler, { ...opts, project: true });

  /** Upload, show and remove a chat's or planning session's files. dirOf(reqCtx, write) → folder. */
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
  /** Chat uploads are kept per chat (?chat=<key>); DELETE without an id drops the whole chat ("New chat"). */
  const chatAttachmentRoutes = (add, base, scopeOf) => {
    const dirOf = (c) => attachments.chatDir(scopeOf(c), c.query.get("chat"));
    attachmentRoutes(add, base, dirOf);
    add("DELETE", new RegExp(`^${base}/attachments$`), (c) => {
      fs.rmSync(dirOf(c), { recursive: true, force: true });
      return { removed: "all" };
    });
  };
  /** Start a chat turn; the agent can also read the chat's files (chatKey) and mentioned projects' .workitems/. */
  const startChat = (ctx, scope, body, res, opts, dirs) => {
    if (!body || !String(body.message || "").trim()) throw Object.assign(new Error("message required"), { status: 400 });
    const dir = body.chatKey ? attachments.chatDir(scope, body.chatKey) : null;
    const refs = mentions.resolve(ctx, body);
    const extra = attachments.promptBlock(attachments.take(dir, body)) + mentions.promptBlock(refs);
    const more = [...(dir && fs.existsSync(dir) ? [dir] : []), ...refs.dirs];
    chat(ctx, { ...body, message: `${body.message}${extra}` }, res, more.length ? { ...opts, addDirs: [...dirs, ...more] } : opts);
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

  // --- The Workitem tool itself (home page, guide, tool chat) ---
  route("GET", /^\/api\/tool$/, () => tool.info());
  route("GET", /^\/api\/tool\/guide$/, () => tool.guide());
  route("POST", /^\/api\/tool\/chat$/, ({ body, res }) => {
    const opts = tool.chatOptions();
    startChat(null, "tool", body, res, opts, opts.addDirs);
    return undefined;
  });
  chatAttachmentRoutes(route, "/api/tool/chat", () => "tool");
  route("GET", /^\/api\/tool\/mentions$/, ({ query }) => mentions.search(null, query.get("q"), query.get("scope")));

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
  projectRoute("GET", /^\/api\/mentions$/, ({ ctx, query }) => mentions.search(ctx, query.get("q"), query.get("scope")));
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
  projectRoute("POST", /^\/api\/chat$/, ({ ctx, body, res }) => {
    startChat(ctx, ctx.id, body, res, {}, [ctx.wiRoot]);
    return undefined;
  });
  chatAttachmentRoutes(projectRoute, "/api/chat", (c) => c.ctx.id);

  return table;
}

module.exports = { routes };
