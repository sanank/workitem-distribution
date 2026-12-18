/**
 * connect — shared server entry point
 *
 * Started by `workitem --connect` (detached, in the background) or run directly:
 *   node connect/server/hub.js [--port <n>]
 *
 * Writes its pid/port to <workitem home>/connect.json and removes it on exit.
 */

const fs = require("fs");
const path = require("path");
const { createServer, listen } = require("./index");
const { ensureHome } = require("../../utils/registry");

const DEFAULT_PORT = 4560;

function stateFile() {
  return path.join(ensureHome(), "connect.json");
}

// Stop when no page has been connected (and no request running) for this long.
// WORKITEM_CONNECT_IDLE_SECONDS=0 disables idle shutdown.
const IDLE_SECONDS = process.env.WORKITEM_CONNECT_IDLE_SECONDS !== undefined ? Number(process.env.WORKITEM_CONNECT_IDLE_SECONDS) : 30;
// A fresh server waits this long for the first page (browser start-up).
const STARTUP_GRACE_SECONDS = Math.max(IDLE_SECONDS, 60);

async function startHub({ port } = {}) {
  const { server, info, activity } = createServer();
  const actual = await listen(server, Number(port) || DEFAULT_PORT);
  info.port = actual;

  if (IDLE_SECONDS > 0) {
    activity.graceUntil(Date.now() + (STARTUP_GRACE_SECONDS - IDLE_SECONDS) * 1000);
    const timer = setInterval(() => {
      if (activity.idleFor() >= IDLE_SECONDS * 1000) {
        clearInterval(timer);
        console.log(`[${new Date().toISOString()}] no page connected for ${IDLE_SECONDS}s — stopping`);
        server.close();
        process.exit(0);
      }
    }, 1000);
    timer.unref();
  }

  const sf = stateFile();
  fs.writeFileSync(sf, JSON.stringify({ pid: process.pid, port: actual, startedAt: info.startedAt, toolDir: path.resolve(__dirname, "..", "..") }, null, 2));

  const cleanup = () => {
    try {
      const cur = JSON.parse(fs.readFileSync(sf, "utf-8"));
      if (cur.pid === process.pid) fs.unlinkSync(sf);
    } catch {}
  };
  process.on("exit", cleanup);
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.on(sig, () => {
      server.close();
      process.exit(0);
    });
  }

  console.log(
    `[${new Date().toISOString()}] connect server listening on http://localhost:${actual}/ (pid ${process.pid})` +
      (IDLE_SECONDS > 0 ? `; stops after ${IDLE_SECONDS}s with no page open` : "; idle shutdown off")
  );
  return { server, port: actual };
}

if (require.main === module) {
  const i = process.argv.indexOf("--port");
  startHub({ port: i > 0 ? process.argv[i + 1] : undefined }).catch((e) => {
    console.error(`connect server failed to start: ${e.message}`);
    process.exit(1);
  });
}

module.exports = { startHub, stateFile, DEFAULT_PORT };
