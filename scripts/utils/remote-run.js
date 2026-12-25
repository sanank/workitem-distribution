/**
 * Run a program for the remote setup: arguments as a list and never through a
 * shell, a time limit, and nobody to ask. Always resolves; the caller reads
 * `code`, `timedOut` and `missing`.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");

const TIMEOUT = 20000;
const MAX_OUTPUT = 1024 * 1024;

/** @returns {Promise<{code: number|null, stdout: string, stderr: string, timedOut: boolean, missing: boolean}>} */
function run(command, args, { env = process.env, timeout = TIMEOUT, cwd = os.tmpdir() } = {}) {
  // a .js file is a stand-in used by the tests
  const [file, argv] = /\.js$/i.test(command) ? [process.execPath, [command, ...args]] : [command, args];
  return new Promise((resolve) => {
    const out = { code: null, stdout: "", stderr: "", timedOut: false, missing: false };
    let settled = false;
    const finish = (extra) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(Object.assign(out, extra));
    };
    // its own session outside Windows: ssh then has no terminal to ask on
    const child = spawn(file, argv, { cwd, env, windowsHide: true, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"] });
    const timer = setTimeout(() => {
      killTree(child);
      finish({ timedOut: true });
    }, timeout);
    for (const name of ["stdout", "stderr"]) {
      child[name].setEncoding("utf-8");
      child[name].on("data", (d) => {
        if (out[name].length < MAX_OUTPUT) out[name] += d;
      });
    }
    child.on("error", (e) => finish({ missing: e.code === "ENOENT", stderr: e.message }));
    child.on("close", (code) => finish({ code }));
  });
}

/** git starts ssh, so stopping git alone would leave ssh running. */
function killTree(child) {
  try {
    if (process.platform === "win32") {
      spawn(system32("taskkill.exe"), ["/pid", String(child.pid), "/t", "/f"], { windowsHide: true, stdio: "ignore" }).on("error", () => {});
    } else {
      process.kill(-child.pid, "SIGKILL");
    }
  } catch {}
}

/** Windows' own tool: Git Bash puts other programs of the same name on PATH. */
function system32(name) {
  return path.join(process.env.SystemRoot || "C:\\Windows", "System32", name);
}

/** The environment for git: English messages, no questions, not tied to the repo we happen to be in. */
function gitEnv(extra = {}) {
  const env = { ...process.env, LC_ALL: "C", GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", GIT_ASKPASS: "", SSH_ASKPASS: "", SSH_ASKPASS_REQUIRE: "never", GIT_ALLOW_PROTOCOL: "ssh:https", ...extra };
  for (const k of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_PREFIX"]) delete env[k];
  return env;
}

/** Full path of an OpenSSH program: on PATH, else in the Git for Windows folder; null when there is none. */
async function findSshTool(name) {
  const exe = process.platform === "win32" ? name + ".exe" : name;
  for (const dir of (process.env.PATH || "").split(path.delimiter).filter(Boolean)) {
    const p = path.join(dir, exe);
    if (fs.existsSync(p)) return p;
  }
  const own = await gitOwnTool(name);
  return own;
}

/** The program Git for Windows brings along (git itself uses that ssh), or null. */
async function gitOwnTool(name) {
  if (process.platform !== "win32") return null;
  const r = await run("git", ["--exec-path"]);
  if (r.code !== 0) return null;
  const p = path.resolve(r.stdout.trim(), "..", "..", "..", "usr", "bin", name + ".exe"); // <git>/mingw64/libexec/git-core
  return fs.existsSync(p) ? p : null;
}

module.exports = { run, gitEnv, findSshTool, gitOwnTool, system32, TIMEOUT };
