/**
 * connect — shared local server
 *
 * One server for every project registered in the global workitem home
 * (~/.workitem/projects.json). Serves the web client (connect/client/) and a
 * JSON API; project routes take ?projId=<id>.
 * Plain node:http, no dependencies — runs under Node or Bun.
 *
 * Security (it is a local server that can start an agent):
 *   - binds to 127.0.0.1 only (main port, and port 80 for the named URL when it is free)
 *   - rejects requests whose Host header is not localhost/127.0.0.1 or exactly
 *     workitem.localhost (DNS rebinding)
 *   - every /api call needs the connect token that is injected into index.html;
 *     other sites cannot read that page, so they cannot call the API. The token
 *     persists across restarts (hub.js, connect-session.json) so open tabs keep working
 *   - /healthz (no data) lets the CLI recognise its own server
 *
 * New features (e.g. cross-agent messaging, GUI planning) add routes in routes.js.
 */

const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const net = require("net");
const { getProject } = require("../../utils/registry");
const { NAMED_HOST } = require("../../utils/connect-url");

const APP = "workitem-connect";
const ALLOWED_HOSTS = ["localhost", "127.0.0.1", "[::1]", NAMED_HOST];
const CLIENT_DIR = path.join(__dirname, "..", "client");
const VERSION_FILE = path.join(__dirname, "..", "..", "commands", "version.js");

/** Tool version as currently installed on disk (read fresh, not from the require cache). */
function diskVersion() {
  try {
    const m = fs.readFileSync(VERSION_FILE, "utf-8").match(/const CURRENT_VERSION = "([^"]+)"/);
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

// The version this server process started with. Page files are served from disk,
// so after a release the page can be newer than this process: report that.
const STARTED_VERSION = diskVersion();

function versionInfo() {
  const installed = diskVersion();
  return { version: STARTED_VERSION, installed, stale: !!(STARTED_VERSION && installed && STARTED_VERSION !== installed) };
}
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

/**
 * createServer({ token }) — `token` is the persisted connect token (hub.js); a random
 * one is made when none is given (tests). `info.lifecycle` is set by hub.js once the
 * lifecycle exists: /healthz and the presence `hello` report its state.
 * `httpServer` is a second, not yet listening server for the named URL's port; it
 * shares the request handler, so token, activity and watchers are the same.
 */
function createServer({ token = crypto.randomBytes(24).toString("hex") } = {}) {
  const info = { startedAt: new Date().toISOString(), port: null, lifecycle: null };
  const table = require("./routes").routes(info);
  const lifecycleStatus = () => (info.lifecycle ? info.lifecycle.status() : { state: "active", stopsAt: null });
  const activity = createActivity({ status: lifecycleStatus, onActive: () => info.lifecycle && info.lifecycle.wake() });
  const watcher = createWatcher();

  const handler = async (req, res) => {
    const host = String(req.headers.host || "").replace(/:\d+$/, "");
    if (!ALLOWED_HOSTS.includes(host)) {
      res.writeHead(403).end("Forbidden host");
      return;
    }

    const url = new URL(req.url, "http://localhost");

    if (url.pathname === "/healthz") return json(res, 200, { app: APP, pid: process.pid, ...versionInfo(), ...lifecycleStatus() });

    // Presence: one long-lived event stream per open page. EventSource cannot send
    // headers, so this route alone takes the token as a query parameter.
    if (url.pathname === "/api/presence") {
      if (url.searchParams.get("token") !== token) return json(res, 401, { error: "Wrong connect token — reload the page." });
      activity.presence(req, res);
      // Live refresh: while this page is open, tell it when the project's .workitems/ changes
      const p = url.searchParams.get("projId") ? getProject(url.searchParams.get("projId")) : null;
      if (p && p.available) watcher.subscribe(p.id, p.wiRoot, res, req);
      return;
    }

    if (url.pathname.startsWith("/api/")) {
      activity.begin(res);
      if (req.headers["x-connect-token"] !== token) {
        return json(res, 401, { error: "Missing or wrong connect token — reload the page." });
      }
      for (const r of table) {
        if (r.method !== req.method) continue;
        const m = url.pathname.match(r.pattern);
        if (!m) continue;
        try {
          let ctx = null;
          if (r.project) {
            const id = url.searchParams.get("projId");
            if (!id) return json(res, 400, { error: "projId is required" });
            const p = getProject(id);
            if (!p) return json(res, 404, { error: `Unknown project id '${id}'. Run workitem --connect from the project, or --init to register it.` });
            if (!p.available) return json(res, 410, { error: `Project '${p.name}' is no longer at ${p.projectRoot}. Run workitem --init in its new location.` });
            ctx = { id: p.id, name: p.name, projectRoot: p.projectRoot, wiRoot: p.wiRoot };
          }
          const body = req.method === "POST" && !r.raw ? await readBody(req) : null; // raw: the handler reads the request
          const out = await r.handler({ ctx, params: m.slice(1).map(decodeURIComponent), query: url.searchParams, body, req, res });
          if (out === undefined) return; // handler streamed its own response
          if (out === null) return json(res, 404, { error: "Not found" });
          return json(res, 200, out);
        } catch (e) {
          if (res.headersSent) return res.end();
          return json(res, e.status || 500, { error: e.message });
        }
      }
      return json(res, 404, { error: `No route for ${req.method} ${url.pathname}` });
    }

    serveStatic(url.pathname, res, token);
  };

  return { server: http.createServer(handler), httpServer: http.createServer(handler), token, info, activity, watcher };
}

/**
 * Watches a project's .workitems/ folder only while at least one page for that
 * project is open, and sends `event: changed` on that page's presence stream.
 * Changes are debounced (one event per burst) and .git/ writes are ignored
 * (auto-commits would otherwise trigger a second refresh).
 */
function createWatcher() {
  const projects = new Map(); // projId -> { fsw, clients:Set<res>, timer, files:Set }

  function notify(id) {
    const p = projects.get(id);
    if (!p) return;
    const files = [...p.files].slice(0, 20);
    p.files.clear();
    p.timer = null;
    const msg = `event: changed\ndata: ${JSON.stringify({ projId: id, files })}\n\n`;
    for (const res of p.clients) res.write(msg);
  }

  function stop(id) {
    const p = projects.get(id);
    if (!p) return;
    clearTimeout(p.timer);
    try {
      p.fsw.close();
    } catch {}
    projects.delete(id);
  }

  return {
    subscribe(id, wiRoot, res, req) {
      let p = projects.get(id);
      if (!p) {
        let fsw;
        try {
          // recursive: Windows/macOS natively, Linux on Node 20+
          fsw = fs.watch(wiRoot, { recursive: true }, (_evt, file) => {
            const f = String(file || "").replace(/\\/g, "/");
            if (/^\.git(\/|$)/.test(f)) return;
            const cur = projects.get(id);
            if (!cur) return;
            if (f) cur.files.add(f);
            clearTimeout(cur.timer);
            cur.timer = setTimeout(() => notify(id), 400);
          });
        } catch {
          return; // no live refresh for this project (folder gone, or recursive watch unsupported)
        }
        fsw.on("error", () => stop(id));
        p = { fsw, clients: new Set(), timer: null, files: new Set() };
        projects.set(id, p);
      }
      p.clients.add(res);
      req.on("close", () => {
        p.clients.delete(res);
        if (!p.clients.size) stop(id);
      });
    },
    /** Close every watcher and pending debounce timer (hibernation); subscribe re-creates them. */
    stopAll() {
      for (const id of [...projects.keys()]) stop(id);
    },
    get size() {
      return projects.size;
    },
  };
}

/**
 * Tracks whether anyone is using the server: open pages (presence streams)
 * and in-flight API requests (e.g. a chat answer being generated).
 */
function createActivity({ status = () => ({}), onActive = () => {} } = {}) {
  const clients = new Set();
  let inflight = 0;
  let lastActive = Date.now();
  const touch = () => (lastActive = Date.now());

  return {
    presence(req, res) {
      touch();
      onActive(); // wake from hibernation before saying hello, so `state` is current
      res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache", Connection: "keep-alive" });
      res.write(`event: hello\ndata: ${JSON.stringify({ pid: process.pid, ...status() })}\n\n`);
      // Comment pings keep proxies/OS from timing the idle stream out
      const ping = setInterval(() => res.write(": ping\n\n"), 15000);
      clients.add(res);
      touch();
      req.on("close", () => {
        clearInterval(ping);
        clients.delete(res);
        touch();
      });
    },
    begin(res) {
      inflight++;
      touch();
      onActive();
      res.on("close", () => {
        inflight--;
        touch();
      });
    },
    /** ms since the last client left / request finished; 0 while anyone is connected or busy. */
    idleFor() {
      return clients.size || inflight > 0 ? 0 : Math.max(0, Date.now() - lastActive);
    },
    get clients() {
      return clients.size;
    },
    /** Give a fresh server extra time before the first page connects. */
    graceUntil(ms) {
      lastActive = Math.max(lastActive, ms);
    },
  };
}

function json(res, status, data) {
  res.writeHead(status, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > 1e6) {
        reject(Object.assign(new Error("Request body too large"), { status: 413 }));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf-8");
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(Object.assign(new Error("Body must be JSON"), { status: 400 }));
      }
    });
    req.on("error", reject);
  });
}

function serveStatic(pathname, res, token) {
  let rel;
  try {
    rel = decodeURIComponent(pathname);
  } catch {
    res.writeHead(400).end("Bad path");
    return;
  }
  if (rel === "/" || !path.extname(rel)) rel = "/index.html"; // client-side routes
  const file = path.normalize(path.join(CLIENT_DIR, rel));
  if (!file.startsWith(CLIENT_DIR + path.sep)) {
    res.writeHead(403).end("Forbidden");
    return;
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404).end("Not found");
      return;
    }
    const type = MIME[path.extname(file)] || "application/octet-stream";
    if (file.endsWith("index.html")) data = Buffer.from(data.toString("utf-8").replace("__CONNECT_TOKEN__", token));
    res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" });
    res.end(data);
  });
}

/** Listen on the first free port starting at `port`. */
function listen(server, port, attempts = 20) {
  return new Promise((resolve, reject) => {
    const tryPort = (p, left) => {
      server.once("error", (e) => {
        if (e.code === "EADDRINUSE" && left > 0) tryPort(p + 1, left - 1);
        else reject(e);
      });
      server.listen(p, "127.0.0.1", () => resolve(p));
    };
    tryPort(port, attempts);
  });
}

/** True when something accepts connections on this address. */
function answers(host, port, timeout = 500) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const done = (v) => {
      socket.destroy();
      resolve(v);
    };
    socket.setTimeout(timeout, () => done(false));
    socket.on("connect", () => done(true));
    socket.on("error", () => done(false));
  });
}

/**
 * Listen on exactly this port or not at all: { port, reason }, never throws.
 * Connects first, because an OS may allow a bind to 127.0.0.1 while another server
 * holds the port on all addresses — we would then take over its local traffic.
 */
async function listenIfFree(server, port) {
  const busy = await Promise.all([answers("127.0.0.1", port), answers("::1", port)]);
  if (busy.includes(true)) return { port: null, reason: "in-use" };
  return new Promise((resolve) => {
    const onError = (e) => resolve({ port: null, reason: { EADDRINUSE: "in-use", EACCES: "denied" }[e.code] || e.code || e.message });
    server.once("error", onError);
    server.listen(port, "127.0.0.1", () => {
      server.removeListener("error", onError);
      resolve({ port, reason: null });
    });
  });
}

module.exports = { createServer, listen, listenIfFree, APP, versionInfo };
