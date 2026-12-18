/**
 * /workitem --connect Handler v1.0.0
 *
 * One shared connect server serves every registered project. This command:
 *   1. registers the project(s) in this folder in the global workitem home
 *      (they need a project id — `workitem --init` assigns one),
 *   2. starts the shared server in the background if it is not running,
 *   3. opens http://localhost:<port>/?projId=<id> in the default browser.
 *
 * Usage (via cli.js):
 *   workitem --connect [--port <n>] [--no-open]   Open this project
 *   workitem --connect --list                     Server status + registered projects
 *   workitem --connect --stop                     Stop the shared server
 *   workitem --connect --foreground [--port <n>]  Run the server in this terminal (debugging)
 */

const fs = require("fs");
const path = require("path");
const http = require("http");
const { spawn } = require("child_process");
const { registerExisting, listRegisteredProjects, home, ensureHome } = require("../utils/registry");

const HUB = path.join(__dirname, "..", "connect", "server", "hub.js");
const DEFAULT_PORT = 4560;

function stateFile() {
  return path.join(home(), "connect.json");
}

function readState() {
  try {
    return JSON.parse(fs.readFileSync(stateFile(), "utf-8"));
  } catch {
    return null;
  }
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** True when our server answers on this port. */
function probe(port) {
  return new Promise((resolve) => {
    const req = http.get({ host: "127.0.0.1", port, path: "/healthz", timeout: 1000, headers: { Host: "localhost" } }, (res) => {
      let b = "";
      res.on("data", (c) => (b += c));
      res.on("end", () => {
        try {
          resolve(JSON.parse(b).app === "workitem-connect");
        } catch {
          resolve(false);
        }
      });
    });
    req.on("error", () => resolve(false));
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function runningServer() {
  const st = readState();
  if (st && isAlive(st.pid) && (await probe(st.port))) return st;
  return null;
}

function openBrowser(url) {
  const cmd = process.platform === "win32" ? "cmd" : process.platform === "darwin" ? "open" : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
  try {
    spawn(cmd, args, { stdio: "ignore", detached: true, windowsHide: true }).unref();
  } catch {
    console.log(`Open ${url} in your browser.`);
  }
}

async function startInBackground(port) {
  ensureHome();
  const logFile = path.join(home(), "connect.log");
  const out = fs.openSync(logFile, "a");
  const child = spawn(process.execPath, [HUB, "--port", String(port || DEFAULT_PORT)], {
    detached: true,
    stdio: ["ignore", out, out],
    windowsHide: true,
    env: process.env,
  });
  child.unref();

  // Wait for it to come up (it writes connect.json once listening)
  for (let i = 0; i < 50; i++) {
    await new Promise((r) => setTimeout(r, 100));
    const st = readState();
    if (st && st.pid === child.pid && (await probe(st.port))) return st;
  }
  throw new Error(`connect server did not start — see ${logFile}`);
}

/** Projects that live in this folder: [{ wiRoot, projectRoot }] */
function localProjects(projectRoot, wiRoot) {
  if (!wiRoot || !fs.existsSync(wiRoot)) return [];
  if (fs.existsSync(path.join(wiRoot, "meta.json"))) return [{ wiRoot, projectRoot }];
  // Monorepo layout: one folder per project
  return fs
    .readdirSync(wiRoot, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name !== ".git" && fs.existsSync(path.join(wiRoot, e.name, "meta.json")))
    .map((e) => {
      const sub = ["packages", "apps", "services", "libs"].map((d) => path.join(projectRoot, d, e.name)).find((p) => fs.existsSync(p));
      return { wiRoot: path.join(wiRoot, e.name), projectRoot: sub || projectRoot };
    });
}

async function list() {
  const st = await runningServer();
  console.log(st ? `connect server: http://localhost:${st.port}/ (pid ${st.pid}, since ${st.startedAt})` : "connect server: not running");
  const projects = listRegisteredProjects();
  console.log(`\nRegistered projects (${projects.length}) — ${path.join(home(), "projects.json")}`);
  for (const p of projects) {
    console.log(`  ${p.id.padEnd(30)} ${p.name.padEnd(24)} ${p.available ? "" : "[missing] "}${p.projectRoot}`);
  }
}

async function stop() {
  const st = readState();
  if (!st || !isAlive(st.pid)) {
    console.log("connect server is not running.");
    try {
      fs.unlinkSync(stateFile());
    } catch {}
    return;
  }
  try {
    process.kill(st.pid);
    console.log(`Stopped connect server (pid ${st.pid}).`);
  } catch (e) {
    console.log(`Could not stop pid ${st.pid}: ${e.message}`);
    process.exitCode = 1;
  }
  try {
    fs.unlinkSync(stateFile());
  } catch {}
}

async function connect(projectRoot, wiRoot, flags = {}) {
  if (flags.list) return list();
  if (flags.stop) return stop();

  // 1. Register this folder's project(s)
  const local = localProjects(projectRoot, wiRoot);
  const ids = [];
  for (const p of local) {
    const r = registerExisting(p.wiRoot, p.projectRoot);
    if (r.ok) ids.push(r.id);
    else {
      console.log(`${path.relative(projectRoot, p.wiRoot) || ".workitems"}: ${r.reason} — run: workitem --init`);
    }
  }
  if (!local.length) console.log("No .workitems/ here — opening the project list. Run workitem --init to add this project.");
  if (local.length && !ids.length) {
    process.exitCode = 1;
    return;
  }

  // 2. Server
  let st;
  if (flags.foreground) {
    if (await runningServer()) {
      console.log("A connect server is already running. Stop it first: workitem --connect --stop");
      process.exitCode = 1;
      return;
    }
    const { startHub } = require("../connect/server/hub");
    const { port } = await startHub({ port: flags.port });
    st = { port };
    console.log("Ctrl+C to stop.");
  } else {
    st = await runningServer();
    if (st && flags.port && Number(flags.port) !== st.port) {
      console.log(`Note: the server is already running on ${st.port}; --port is ignored. Stop it first to change port.`);
    }
    if (!st) st = await startInBackground(flags.port);
  }

  // 3. Open
  const url = `http://localhost:${st.port}/${ids.length === 1 ? `?projId=${encodeURIComponent(ids[0])}` : ""}`;
  console.log(`connect: ${url}`);
  if (ids.length > 1) console.log(`  ${ids.length} projects registered from this folder — pick one in the page.`);
  if (!flags.noOpen) openBrowser(url);
}

module.exports = { connect, runningServer };
