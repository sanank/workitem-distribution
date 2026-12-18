/**
 * Stop and start the shared connect server around an install.
 *
 * A running server keeps the old server code in memory while the page files on
 * disk change underneath it, so the page breaks ("No route for …"); and on
 * Windows a running server can make the install's folder swap fail. So the
 * installer stops a server that runs from the installed skill *before* the swap
 * and starts it again from the new files after. Open pages reload themselves.
 *
 * Node built-ins only: this file ships in the bundle and is used by install.js.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const { spawn } = require("child_process");

const home = () => process.env.WORKITEM_HOME || path.join(os.homedir(), ".workitem");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Real paths (the server records its __dirname, which Node resolves through symlinks such as macOS's /var → /private/var)
const real = (p) => {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return path.resolve(p);
  }
};
const samePath = (a, b) => {
  const [x, y] = [real(a), real(b)];
  return process.platform === "linux" ? x === y : x.toLowerCase() === y.toLowerCase();
};

function probeHealth(port) {
  return new Promise((resolve) => {
    const req = http.get({ host: "127.0.0.1", port, path: "/healthz", timeout: 1000, headers: { Host: "localhost" } }, (res) => {
      let b = "";
      res.on("data", (c) => (b += c));
      res.on("end", () => {
        try {
          resolve(JSON.parse(b));
        } catch {
          resolve(null);
        }
      });
    });
    req.on("error", () => resolve(null));
    req.on("timeout", () => {
      req.destroy();
      resolve(null);
    });
  });
}

/** The running connect server ({ port, pid, toolDir, version }), or null. */
async function running() {
  let st;
  try {
    st = JSON.parse(fs.readFileSync(path.join(home(), "connect.json"), "utf-8"));
  } catch {
    return null;
  }
  const health = await probeHealth(st.port);
  if (!health || health.app !== "workitem-connect" || health.pid !== st.pid) return null; // stale state
  return { port: st.port, pid: st.pid, toolDir: st.toolDir || null, version: health.version || null };
}

/**
 * Stop the server if it runs from `scriptsDir` (the installed skill's scripts/).
 * Returns { stopped: {port, pid} } | { skipped: reason } | { none: true }.
 */
async function stopServing(scriptsDir, { dryRun = false, log = console.log } = {}) {
  const st = await running();
  if (!st) return { none: true };
  if (!st.toolDir || !samePath(st.toolDir, scriptsDir)) {
    log(`A connect server is running from ${st.toolDir || "another copy"} (not the installed skill) — left running.`);
    return { skipped: "other copy" };
  }
  if (dryRun) {
    log(`[dry run] Would stop the connect server on port ${st.port} (pid ${st.pid}) and start it again from the new files.`);
    return { skipped: "dry run" };
  }
  try {
    process.kill(st.pid);
  } catch {}
  for (let i = 0; i < 30 && (await probeHealth(st.port)); i++) await sleep(100);
  log(`Stopped the connect server on port ${st.port} (pid ${st.pid}).`);
  return { stopped: { port: st.port, pid: st.pid } };
}

/** Start the server from `scriptsDir` on `port`. Resolves to the new pid, or null if it did not come up. */
async function startServing(scriptsDir, port, { log = console.log } = {}) {
  const logFile = path.join(home(), "connect.log");
  fs.mkdirSync(home(), { recursive: true });
  const out = fs.openSync(logFile, "a");
  spawn(process.execPath, [path.join(scriptsDir, "connect", "server", "hub.js"), "--port", String(port)], {
    detached: true,
    stdio: ["ignore", out, out],
    windowsHide: true,
    env: process.env,
  }).unref();
  for (let i = 0; i < 50; i++) {
    await sleep(100);
    const h = await probeHealth(port);
    if (h && h.app === "workitem-connect") {
      log(`Connect server started again (pid ${h.pid}, v${h.version || "?"}). Open pages reload themselves.`);
      return h.pid;
    }
  }
  log(`Could not confirm the connect server started — see ${logFile}. Run /workitem --connect to start it.`);
  return null;
}

module.exports = { probeHealth, running, stopServing, startServing };
