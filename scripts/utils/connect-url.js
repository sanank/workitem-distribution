/**
 * Connect portal URLs — the named host, the port 80 listener's settings, and
 * which URL `--connect` opens.
 *
 *   http://workitem.localhost/          port 80 listener is up
 *   http://workitem.localhost:<port>/   it is not (busy, denied, switched off)
 *   http://localhost:<port>/            always works; opened when the name may not resolve
 *
 * `.localhost` is reserved for local use, so the name never clashes with a real site.
 */

const dns = require("dns");
const settings = require("./connect-settings");
const { probeHealth } = require("./connect-control");

const NAMED_HOST = "workitem.localhost";
const DEFAULT_HTTP_PORT = 80;
const HTTP_PORT_ENV = "WORKITEM_CONNECT_HTTP_PORT";

/** `http://host/`, with the port only when it is not 80. */
function baseUrl(host, port) {
  return `http://${host}${Number(port) === DEFAULT_HTTP_PORT ? "" : `:${port}`}/`;
}

/**
 * The port the named-URL listener should use: { port, reason }. port 0 = no listener,
 * and `reason` says why. The env variable (tests) wins over the `port80` setting.
 */
function wantedHttpPort(env = process.env) {
  const raw = env[HTTP_PORT_ENV];
  if (raw !== undefined && raw !== "") {
    const n = Number(raw);
    if (Number.isInteger(n) && n > 0 && n < 65536) return { port: n, reason: null };
    if (n === 0) return { port: 0, reason: "env-off" };
  }
  return settings.port80() ? { port: DEFAULT_HTTP_PORT, reason: null } : { port: 0, reason: "off" };
}

/** Readable { reason, fix } for a `httpPortReason` code from connect.json. */
function describeReason(code) {
  const restart = "restart the server (workitem --connect --stop, then workitem --connect)";
  switch (code) {
    case "off":
      return { reason: "switched off", fix: `run workitem --connect --port80 on, then ${restart}` };
    case "env-off":
      return { reason: `switched off by ${HTTP_PORT_ENV}`, fix: `unset it, then ${restart}` };
    case "in-use":
      return { reason: "another program is using it", fix: `stop that program, then ${restart} — or use the URL with the port` };
    case "denied":
      return { reason: "the system does not let this user listen on it", fix: "use the URL with the port" };
    case "old-server":
      return { reason: "the running server is from an older version", fix: restart };
    default:
      return { reason: `the listener is not answering${code ? ` (${code})` : ""}`, fix: restart };
  }
}

/**
 * Whether the user's browser is expected to resolve the name. Chrome, Edge and Firefox
 * handle *.localhost themselves, so an OS lookup proves nothing on Windows and Linux;
 * on macOS Safari may rely on the system resolver.
 */
async function nameResolves({ platform = process.platform, lookup = dns.promises.lookup } = {}) {
  if (platform !== "darwin") return true;
  try {
    const { address } = await lookup(NAMED_HOST);
    return address === "::1" || address.startsWith("127.");
  } catch {
    return false;
  }
}

/** True when the listener recorded in connect.json answers and belongs to that server. */
async function httpPortUp(state) {
  if (!state || !state.httpPort) return false;
  const health = await probeHealth(state.httpPort);
  return !!health && health.app === "workitem-connect" && health.pid === state.pid;
}

/**
 * The portal's URLs for a running server (`state` = connect.json):
 * { open, named, local, httpUp, resolves, reason }
 *   named   null when the server predates the named host (it would answer 403)
 *   reason  code for describeReason() when the port 80 listener is not usable, else null
 */
async function portalUrls(state, opts = {}) {
  const local = `http://localhost:${state.port}/`;
  const resolves = await nameResolves(opts);
  if (state.httpPort === undefined) return { open: local, named: null, local, httpUp: false, resolves, reason: "old-server" };
  const httpUp = await httpPortUp(state);
  const named = baseUrl(NAMED_HOST, httpUp ? state.httpPort : state.port);
  return { open: resolves ? named : local, named, local, httpUp, resolves, reason: httpUp ? null : state.httpPortReason || "no-answer" };
}

module.exports = { NAMED_HOST, DEFAULT_HTTP_PORT, HTTP_PORT_ENV, baseUrl, wantedHttpPort, describeReason, nameResolves, httpPortUp, portalUrls };
