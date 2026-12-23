/**
 * Connect server lifetime config — preset + user config, merged.
 *
 *   preset   connect/server/lifetime-preset.json   ships with the tool, never written at runtime
 *   user     <workitem home>/connect-settings.json  only the keys the user changed (CLI flags, page Settings)
 *   env      WORKITEM_CONNECT_IDLE_SECONDS, WORKITEM_CONNECT_IDLE_STOP_HOURS (tests, debugging)
 *
 * Effective value = preset, overridden key by key by the user config, then by env.
 * The user file stays sparse, so a release that changes a preset value reaches every
 * key the user never touched, and an update never overwrites what the user did set.
 *
 * The user file also holds `port80` (boolean, default true: listen for the named URL).
 * It is not a lifetime value: `load()` does not report it, and lifetime writes keep it.
 */

const fs = require("fs");
const path = require("path");
const { home, ensureHome } = require("./registry");

const PRESET_FILE = path.join(__dirname, "..", "connect", "server", "lifetime-preset.json");
const KEYS = ["hibernateSeconds", "idleStopHours", "keepAlive"];
const ENV = { hibernateSeconds: "WORKITEM_CONNECT_IDLE_SECONDS", idleStopHours: "WORKITEM_CONNECT_IDLE_STOP_HOURS" };
/** CLI spellings → config keys (`--lifetime-reset keep-alive`). */
const ALIASES = { "keep-alive": "keepAlive", "idle-stop": "idleStopHours", "hibernate-after": "hibernateSeconds" };
const MIN_HIBERNATE_SECONDS = 10;

function userFile() {
  return path.join(home(), "connect-settings.json");
}

function bad(message) {
  return Object.assign(new Error(message), { status: 400 });
}

/** "9:05" / "09:05" → "09:05"; throws on anything else. */
function parseTime(v, label) {
  const m = String(v == null ? "" : v).trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) throw bad(`${label} must be a time HH:MM (24h), got '${v}'`);
  return `${m[1].padStart(2, "0")}:${m[2]}`;
}

/** Config key for a key or its CLI spelling; throws on an unknown one. */
function keyOf(k) {
  const key = ALIASES[k] || k;
  if (!KEYS.includes(key)) throw bad(`Unknown lifetime setting '${k}'. Use one of: keep-alive, idle-stop, hibernate-after`);
  return key;
}

/**
 * Validate and normalise one value. Throws an Error with status 400 and a readable message.
 *   keepAlive        null | "off" | "HH:MM-HH:MM" | { from, to }   → null | { from, to }; from != to; from > to crosses midnight
 *   idleStopHours    number ≥ 0 (0 = never stop)
 *   hibernateSeconds integer ≥ 10 (env may go lower, and 0 = never hibernate, so tests can use tiny timings)
 */
function validate(key, value, { env = false } = {}) {
  if (key === "keepAlive") {
    if (value === null || value === false || String(value).trim().toLowerCase() === "off") return null;
    let from, to;
    if (typeof value === "object") ({ from, to } = value);
    else {
      const parts = String(value).split("-");
      if (parts.length !== 2) throw bad(`keep-alive must be HH:MM-HH:MM or off, got '${value}'`);
      [from, to] = parts;
    }
    from = parseTime(from, "keep-alive start");
    to = parseTime(to, "keep-alive end");
    if (from === to) throw bad("keep-alive start and end must differ");
    return { from, to };
  }
  const n = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  if (typeof n !== "number" || !Number.isFinite(n)) throw bad(`${key} must be a number, got '${value}'`);
  if (key === "idleStopHours") {
    if (n < 0) throw bad(`idle-stop must be 0 (never) or more hours, got ${n}`);
    return n;
  }
  if (key === "hibernateSeconds") {
    if (env) {
      if (n < 0) throw bad(`hibernate-after must be 0 or more seconds, got ${n}`);
      return n;
    }
    if (!Number.isInteger(n) || n < MIN_HIBERNATE_SECONDS) throw bad(`hibernate-after must be a whole number of seconds, at least ${MIN_HIBERNATE_SECONDS}, got ${n}`);
    return n;
  }
  throw bad(`Unknown lifetime setting '${key}'`);
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf-8"));
  } catch {
    return null;
  }
}

function readPreset() {
  const raw = readJson(PRESET_FILE) || {};
  const out = {};
  for (const k of KEYS) out[k] = k in raw ? validate(k, raw[k], { env: true }) : null;
  return out;
}

/**
 * The user's sparse config: { values, other, warnings } — unknown or invalid keys are
 * dropped with a warning. `other` = valid non-lifetime keys (port80), kept by every write.
 */
function readUser() {
  const raw = readJson(userFile());
  const values = {};
  const other = {};
  const warnings = [];
  if (!raw || typeof raw !== "object") return { values, other, warnings };
  for (const [k, v] of Object.entries(raw)) {
    if (k === "port80") {
      if (typeof v === "boolean") other.port80 = v;
      else warnings.push("connect-settings.json: port80 must be true or false — using true");
      continue;
    }
    if (!KEYS.includes(k)) {
      warnings.push(`connect-settings.json: unknown key '${k}' ignored`);
      continue;
    }
    try {
      values[k] = validate(k, v);
    } catch (e) {
      warnings.push(`connect-settings.json: ${e.message} — using the preset`);
    }
  }
  return { values, other, warnings };
}

function readEnv(env = process.env) {
  const values = {};
  const warnings = [];
  for (const [k, name] of Object.entries(ENV)) {
    if (env[name] === undefined || env[name] === "") continue;
    try {
      values[k] = validate(k, env[name], { env: true });
    } catch (e) {
      warnings.push(`${name}: ${e.message} — ignored`);
    }
  }
  return { values, warnings };
}

/**
 * The merged lifetime config:
 * { preset, user, env, effective, source: { key: "preset"|"user"|"env" }, warnings }
 */
function load({ env = process.env } = {}) {
  const preset = readPreset();
  const user = readUser();
  const e = readEnv(env);
  const effective = {};
  const source = {};
  for (const k of KEYS) {
    if (k in e.values) [effective[k], source[k]] = [e.values[k], "env"];
    else if (k in user.values) [effective[k], source[k]] = [user.values[k], "user"];
    else [effective[k], source[k]] = [preset[k], "preset"];
  }
  return { preset, user: user.values, env: e.values, effective, source, warnings: [...user.warnings, ...e.warnings] };
}

function writeUser(values) {
  ensureHome();
  const file = userFile();
  if (!Object.keys(values).length) {
    try {
      fs.unlinkSync(file);
    } catch {}
    return;
  }
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(values, null, 2) + "\n");
  fs.renameSync(tmp, file);
}

/**
 * Change the user config: `set` writes those keys (validated first — nothing is
 * written if any value is bad), `reset` removes keys so the preset applies again.
 * Keys may use the CLI spelling. Returns load().
 */
function update({ set = {}, reset = [] } = {}) {
  const user = readUser();
  const next = { ...user.values };
  const valid = {};
  for (const [k, v] of Object.entries(set)) {
    const key = keyOf(k);
    valid[key] = validate(key, v);
  }
  for (const k of reset) delete next[keyOf(k)];
  Object.assign(next, valid);
  writeUser({ ...next, ...user.other });
  return load();
}

/** Remove one key (or every key) from the user config. */
function resetUser(key) {
  return update({ reset: key ? [key] : KEYS });
}

/** Whether the server should listen on port 80 for the named URL (default true). */
function port80() {
  return readUser().other.port80 !== false;
}

/** Save the port 80 choice; it applies when the server next starts. */
function setPort80(on) {
  const user = readUser();
  writeUser({ ...user.values, ...user.other, port80: !!on });
}

module.exports = { port80, setPort80, KEYS, ENV, ALIASES, PRESET_FILE, userFile, validate, keyOf, load, update, resetUser };
