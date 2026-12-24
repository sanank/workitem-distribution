/**
 * connect — shared server entry point
 *
 * Started by `workitem --connect` (detached, in the background) or run directly:
 *   node connect/server/hub.js [--port <n>]
 *
 * Writes its pid/port to <workitem home>/connect.json and removes it on exit.
 * Token and last port persist in connect-session.json, so a restart serves open
 * tabs at the same URL with the same token.
 *
 * Also listens on 127.0.0.1:80 when it is free, so http://workitem.localhost/ works
 * without a port; when it is not, the reason goes to connect.json and the log.
 *
 * Lifetime (lifecycle.js): after `hibernateSeconds` with no page the server releases
 * its heavy parts but keeps serving; it exits only after `idleStopHours` idle outside
 * the daily keep-alive window. Values: preset + user config + env (utils/connect-settings.js).
 */

const fs = require("fs");
const path = require("path");
const { createServer, listen, listenIfFree } = require("./index");
const { createLifecycle } = require("./lifecycle");
const session = require("./connect-session");
const { clearCache } = require("./tokens");
const { pruneChats } = require("./attachments");
const scratch = require("./scratch");
const { ensureHome } = require("../../utils/registry");
const { NAMED_HOST, DEFAULT_HTTP_PORT, baseUrl, wantedHttpPort, describeReason } = require("../../utils/connect-url");

const DEFAULT_PORT = 4560;

function stateFile() {
  return path.join(ensureHome(), "connect.json");
}

/**
 * Write connect.json in one step (temporary file, then rename): readers never see half of it.
 * Windows refuses the rename while another process is reading the file, so retry for a moment.
 */
async function writeState(file, state) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  for (let tries = 1; ; tries++) {
    try {
      return fs.renameSync(tmp, file);
    } catch (e) {
      if (!["EPERM", "EACCES", "EBUSY"].includes(e.code) || tries >= 50) {
        fs.rmSync(tmp, { force: true });
        throw e;
      }
      await new Promise((r) => setTimeout(r, 20));
    }
  }
}

const log = (msg) => console.log(`[${new Date().toISOString()}] ${msg}`);

/** Bring up the named URL's listener: { httpPort, httpPortReason }. Never fatal. */
async function startHttpPort(httpServer, mainPort) {
  const wanted = wantedHttpPort();
  // The main listener already serves that port (--port 80)
  if (mainPort === DEFAULT_HTTP_PORT || mainPort === wanted.port) return { httpPort: mainPort, httpPortReason: null };
  if (!wanted.port) return { httpPort: null, httpPortReason: wanted.reason };
  const r = await listenIfFree(httpServer, wanted.port);
  return { httpPort: r.port, httpPortReason: r.reason };
}

/**
 * Start the server. `port` (explicit --port) wins; otherwise the last port from
 * connect-session.json, then the default — the next free port only if that one is taken.
 */
async function startHub({ port } = {}) {
  const sess = session.load();
  pruneChats();
  scratch.prune();
  const { server, httpServer, info, activity, watcher } = createServer({ token: sess.token });
  const actual = await listen(server, Number(port) || sess.port || DEFAULT_PORT);
  info.port = actual;
  session.savePort(actual);
  const { httpPort, httpPortReason } = await startHttpPort(httpServer, actual);

  const close = () => {
    lifecycle.stop();
    for (const s of [server, httpServer]) {
      s.close();
      if (s.closeAllConnections) s.closeAllConnections(); // presence streams
    }
  };
  const exit = () => {
    close();
    process.exit(0);
  };

  const lifecycle = createLifecycle({
    activity,
    log,
    onHibernate: () => {
      watcher.stopAll();
      clearCache();
    },
    onStop: exit,
  });
  info.lifecycle = lifecycle;
  lifecycle.start();
  server.on("close", () => lifecycle.stop());

  const sf = stateFile();
  await writeState(sf, { pid: process.pid, port: actual, httpPort, httpPortReason, startedAt: info.startedAt, toolDir: path.resolve(__dirname, "..", "..") });

  const cleanup = () => {
    try {
      const cur = JSON.parse(fs.readFileSync(sf, "utf-8"));
      if (cur.pid === process.pid) fs.unlinkSync(sf);
    } catch {}
  };
  process.on("exit", cleanup);
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, exit);

  const st = lifecycle.status();
  const window = st.keepAlive ? `; kept alive ${st.keepAlive.from}–${st.keepAlive.to}` : "";
  log(
    `connect server listening on http://localhost:${actual}/ (pid ${process.pid}); ` +
      (st.hibernateSeconds > 0 ? `hibernates after ${st.hibernateSeconds}s with no page` : "hibernation off") +
      (st.idleStopHours > 0 ? `, stops after ${st.idleStopHours}h idle` : ", never stops on idle") +
      window
  );
  log(httpPort ? `named URL: ${baseUrl(NAMED_HOST, httpPort)}` : `named URL: ${baseUrl(NAMED_HOST, actual)} — port 80 not used: ${describeReason(httpPortReason).reason}`);
  return { server, port: actual, httpPort, httpPortReason, lifecycle, close };
}

if (require.main === module) {
  const i = process.argv.indexOf("--port");
  startHub({ port: i > 0 ? process.argv[i + 1] : undefined }).catch((e) => {
    console.error(`connect server failed to start: ${e.message}`);
    process.exit(1);
  });
}

module.exports = { startHub, stateFile, DEFAULT_PORT };
