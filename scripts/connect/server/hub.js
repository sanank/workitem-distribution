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
 * Lifetime (lifecycle.js): after `hibernateSeconds` with no page the server releases
 * its heavy parts but keeps serving; it exits only after `idleStopHours` idle outside
 * the daily keep-alive window. Values: preset + user config + env (utils/connect-settings.js).
 */

const fs = require("fs");
const path = require("path");
const { createServer, listen } = require("./index");
const { createLifecycle } = require("./lifecycle");
const session = require("./connect-session");
const { clearCache } = require("./tokens");
const { ensureHome } = require("../../utils/registry");

const DEFAULT_PORT = 4560;

function stateFile() {
  return path.join(ensureHome(), "connect.json");
}

const log = (msg) => console.log(`[${new Date().toISOString()}] ${msg}`);

/**
 * Start the server. `port` (explicit --port) wins; otherwise the last port from
 * connect-session.json, then the default — the next free port only if that one is taken.
 */
async function startHub({ port } = {}) {
  const sess = session.load();
  const { server, info, activity, watcher } = createServer({ token: sess.token });
  const actual = await listen(server, Number(port) || sess.port || DEFAULT_PORT);
  info.port = actual;
  session.savePort(actual);

  const exit = () => {
    lifecycle.stop();
    server.close();
    if (server.closeAllConnections) server.closeAllConnections(); // presence streams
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
  fs.writeFileSync(sf, JSON.stringify({ pid: process.pid, port: actual, startedAt: info.startedAt, toolDir: path.resolve(__dirname, "..", "..") }, null, 2));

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
  return { server, port: actual, lifecycle };
}

if (require.main === module) {
  const i = process.argv.indexOf("--port");
  startHub({ port: i > 0 ? process.argv[i + 1] : undefined }).catch((e) => {
    console.error(`connect server failed to start: ${e.message}`);
    process.exit(1);
  });
}

module.exports = { startHub, stateFile, DEFAULT_PORT };
