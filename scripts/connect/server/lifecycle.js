/**
 * connect — server lifecycle: active → hibernating → stopping
 *
 *   active       watchers, transcript cache, running agents
 *   hibernating  no page and no request for `hibernateSeconds`: heavy parts released,
 *                the HTTP listener and token stay, so the next page or API call wakes it
 *   stopping     idle ≥ `idleStopHours` (time inside the keep-alive window not counted)
 *                and now outside the window → the process exits
 *
 * One `unref()`'d tick drives everything. No long setTimeout: deadlines are compared
 * with the wall clock on each tick, which stays correct after the machine sleeps
 * (timers pause, the clock does not) and picks up config changes on the next tick.
 * The merged config (utils/connect-settings.js) is re-read once a minute on that tick.
 */

const settings = require("../../utils/connect-settings");

const TICK_MS = 5000;
const RELOAD_MS = 60000;
const STARTUP_GRACE_MS = 60000;
const DAY_MS = 24 * 3600 * 1000;
const MAX_DAYS = 3700; // bound for the window walk (a window always leaves ≥ 1 minute a day outside it)

const minutesOf = (hhmm) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};

/** Local midnight of the day containing `t`. */
function dayStart(t) {
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** Local time on the day that starts at `day`, `min` minutes after midnight (DST-safe). */
function at(day, min) {
  const d = new Date(day);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), Math.floor(min / 60), min % 60).getTime();
}

/** The keep-alive intervals [start, end) on the local day starting at `day`. */
function windowsOn(day, keepAlive) {
  const from = minutesOf(keepAlive.from);
  const to = minutesOf(keepAlive.to);
  if (from < to) return [[at(day, from), at(day, to)]];
  // crosses midnight: 00:00–to and from–24:00
  const next = dayStart(day + DAY_MS + 3600 * 1000);
  return [
    [day, at(day, to)],
    [at(day, from), next],
  ];
}

/** Is `t` inside the daily keep-alive window? */
function inWindow(t, keepAlive) {
  if (!keepAlive) return false;
  return windowsOn(dayStart(t), keepAlive).some(([a, b]) => t >= a && t < b);
}

/** Milliseconds of [start, end) that lie outside the keep-alive window. */
function outsideMs(start, end, keepAlive) {
  if (end <= start) return 0;
  if (!keepAlive) return end - start;
  let inside = 0;
  let day = dayStart(start);
  for (let i = 0; day < end && i < MAX_DAYS; i++) {
    for (const [a, b] of windowsOn(day, keepAlive)) inside += Math.max(0, Math.min(b, end) - Math.max(a, start));
    day = dayStart(day + DAY_MS + 3600 * 1000);
  }
  return end - start - inside;
}

/** The earliest time ≥ `from` by which another `needMs` outside the window has passed. */
function afterOutside(from, needMs, keepAlive) {
  if (needMs <= 0) return from;
  if (!keepAlive) return from + needMs;
  let cursor = from;
  let day = dayStart(from);
  for (let i = 0; i < MAX_DAYS; i++) {
    for (const [a, b] of windowsOn(day, keepAlive)) {
      if (b <= cursor) continue;
      if (a > cursor) {
        if (a - cursor >= needMs) return cursor + needMs;
        needMs -= a - cursor;
      }
      cursor = Math.max(cursor, b);
    }
    day = dayStart(day + DAY_MS + 3600 * 1000);
    if (cursor < day) {
      // the gap from the last window to the next day's start is outside time
      if (day - cursor >= needMs) return cursor + needMs;
      needMs -= day - cursor;
      cursor = day;
    }
  }
  return null;
}

/**
 * createLifecycle({ activity, onHibernate, onWake, onStop, loadConfig, now, log, tickMs, startupGraceMs })
 *   activity.idleFor() — ms since the server went idle; 0 while a page is open or a request runs
 * Returns { start, stop, tick, wake, reload, status, state }.
 */
function createLifecycle({
  activity,
  onHibernate = () => {},
  onWake = () => {},
  onStop = () => {},
  loadConfig = () => settings.load(),
  now = Date.now,
  log = (msg) => console.log(`[${new Date().toISOString()}] ${msg}`),
  tickMs = TICK_MS,
  startupGraceMs = STARTUP_GRACE_MS,
} = {}) {
  let state = "active";
  let config;
  let loadedAt = 0;
  let timer = null;
  const startedAt = now();

  function reload() {
    const c = loadConfig();
    for (const w of c.warnings || []) log(w);
    config = c.effective;
    loadedAt = now();
    return config;
  }
  reload();

  /** When did the server go idle (null while busy)? Covers the startup grace. */
  function idleSince(t) {
    const idle = activity.idleFor();
    if (!idle) return null;
    return Math.max(t - idle, startedAt);
  }

  function hibernateMs() {
    return config.hibernateSeconds * 1000;
  }

  /** Time at which the server would stop if it stays idle; null = no deadline. */
  function stopsAt(t = now()) {
    if (state === "stopping") return t;
    if (!config.idleStopHours) return null;
    if (inWindow(t, config.keepAlive)) return null;
    const since = idleSince(t);
    if (since === null) return null;
    const need = config.idleStopHours * 3600 * 1000 - outsideMs(since, t, config.keepAlive);
    return afterOutside(t, need, config.keepAlive);
  }

  function enter(next, why) {
    if (state === next) return;
    state = next;
    log(`lifecycle: ${next} — ${why}`);
  }

  function tick() {
    if (state === "stopping") return state;
    const t = now();
    if (t - loadedAt >= RELOAD_MS) reload();
    const since = idleSince(t);
    if (since === null) {
      if (state === "hibernating") wake("activity");
      return state;
    }
    // A fresh server waits longer for its first page (browser start-up)
    const grace = Math.max(startupGraceMs, hibernateMs());
    const idleLongEnough = t - since >= hibernateMs() && t - startedAt >= grace;
    if (state === "active" && config.hibernateSeconds > 0 && idleLongEnough) {
      enter("hibernating", `no page for ${config.hibernateSeconds}s`);
      try {
        onHibernate();
      } catch (e) {
        log(`lifecycle: hibernate failed: ${e.message}`);
      }
    }
    const deadline = stopsAt(t);
    if (deadline !== null && t >= deadline && t - startedAt >= grace) {
      enter("stopping", `idle for ${config.idleStopHours}h outside the keep-alive window`);
      stop();
      onStop();
    }
    return state;
  }

  /** A page or API call arrived: leave hibernation (watchers come back lazily). */
  function wake(why = "page or API call") {
    if (state !== "hibernating") return;
    enter("active", why);
    try {
      onWake();
    } catch (e) {
      log(`lifecycle: wake failed: ${e.message}`);
    }
  }

  function start() {
    if (timer) return;
    timer = setInterval(tick, tickMs);
    timer.unref();
  }

  function stop() {
    clearInterval(timer);
    timer = null;
  }

  function status(t = now()) {
    return {
      state,
      stopsAt: (() => {
        const s = stopsAt(t);
        return s === null ? null : new Date(s).toISOString();
      })(),
      inWindow: inWindow(t, config.keepAlive),
      keepAlive: config.keepAlive,
      idleStopHours: config.idleStopHours,
      hibernateSeconds: config.hibernateSeconds,
    };
  }

  return {
    start,
    stop,
    tick,
    wake,
    reload,
    status,
    get state() {
      return state;
    },
    get timer() {
      return timer;
    },
  };
}

/**
 * The earliest stop time for a server that went idle `now` and stays idle
 * (for `--connect --list` when nothing is connected); null = never.
 */
function earliestStop(config, t = Date.now()) {
  if (!config.idleStopHours) return null;
  const need = config.idleStopHours * 3600 * 1000;
  return afterOutside(t, need, config.keepAlive);
}

module.exports = { createLifecycle, inWindow, outsideMs, afterOutside, earliestStop, TICK_MS };
