// API client — every call carries the connect token the server injected into index.html.
// The token persists across server restarts; it changes only on --connect --reset-token.

import { flushAllDrafts } from "./drafts.js";

const TOKEN = document.querySelector('meta[name="connect-token"]').content;

/** The project this page shows — from the page URL (?projId=...). */
export const PROJECT_ID = new URLSearchParams(location.search).get("projId");

/** Add ?projId= to an API path (harmless for global routes). */
function withProject(path) {
  if (!PROJECT_ID) return path;
  return `${path}${path.includes("?") ? "&" : "?"}projId=${encodeURIComponent(PROJECT_ID)}`;
}

const LONG_DOWN_MS = 30000;
const POLL_MIN_MS = 2000;
const POLL_MAX_MS = 30000;

/**
 * Keep a presence stream open while this page is open. With no page open the
 * server hibernates, and after a long idle it stops; this stream keeps it active.
 * Reconnects by itself — no reload unless the token really changed:
 *   stream error  → "down" (EventSource retries by itself)
 *   stream closed → poll /healthz (2s, 4s … 30s); server up with this token → reopen;
 *                   401 → save drafts and reload for the new token
 * onState(state, { long }) — "connecting" | "live" | "down"; long = down for 30s or more
 * onChanged({ projId, files }) — this project's .workitems/ changed (live refresh).
 * onHello(status) — the server's lifecycle state ({ state, stopsAt, inWindow, … }).
 * Returns { reconnect() } (e.g. when another launch hands over to this tab).
 */
export function keepPresence({ onState, onChanged, onHello }) {
  const qs = new URLSearchParams({ token: TOKEN });
  if (PROJECT_ID) qs.set("projId", PROJECT_ID);
  let es = null;
  let downSince = null;
  let longTimer = null;
  let pollTimer = null;
  let delay = POLL_MIN_MS;

  function live() {
    downSince = null;
    clearTimeout(longTimer);
    clearTimeout(pollTimer);
    delay = POLL_MIN_MS;
    onState("live", { long: false });
  }

  function down() {
    if (downSince === null) {
      downSince = Date.now();
      longTimer = setTimeout(() => downSince !== null && onState("down", { long: true }), LONG_DOWN_MS);
    }
    onState("down", { long: Date.now() - downSince >= LONG_DOWN_MS });
  }

  function poll() {
    clearTimeout(pollTimer);
    pollTimer = setTimeout(check, delay);
    delay = Math.min(delay * 2, POLL_MAX_MS);
  }

  async function check() {
    try {
      const health = await fetch("/healthz", { cache: "no-store" });
      if (!health.ok) throw new Error("not up");
      const auth = await fetch("/api/server", { headers: { "X-Connect-Token": TOKEN }, cache: "no-store" });
      if (auth.status === 401) {
        if (reloadForNewToken()) return;
      } else if (auth.ok) {
        open();
        return;
      }
    } catch {}
    poll();
  }

  function open() {
    if (es) es.close();
    clearTimeout(pollTimer);
    const cur = (es = new EventSource(`/api/presence?${qs}`));
    cur.addEventListener("hello", (e) => {
      live();
      try {
        onHello && onHello(JSON.parse(e.data));
      } catch {}
    });
    cur.addEventListener("changed", (e) => {
      try {
        onChanged(JSON.parse(e.data));
      } catch {}
    });
    cur.onerror = () => {
      if (cur !== es) return;
      down();
      // The browser gave up (e.g. a 401, or it stops retrying): poll until the server is back
      if (cur.readyState === EventSource.CLOSED) poll();
    };
  }

  onState("connecting", { long: false });
  open();
  return {
    reconnect() {
      delay = POLL_MIN_MS;
      open();
    },
  };
}

/** Page URL for a project, optionally at a hash route. */
export function projectUrl(id, hash = "#/") {
  return `/?projId=${encodeURIComponent(id)}${hash}`;
}

/**
 * The token was reset: save unsent text, say so, and reload once to pick up the
 * new token. Guarded so a persistent 401 can't loop.
 */
export function reloadForNewToken() {
  const key = "connect-token-reload";
  const last = Number(sessionStorage.getItem(key) || 0);
  if (Date.now() - last < 15000) return false;
  sessionStorage.setItem(key, String(Date.now()));
  flushAllDrafts();
  window.dispatchEvent(new CustomEvent("connect-reloading"));
  setTimeout(() => location.reload(), 600); // long enough to read the banner
  return true;
}

export async function get(path) {
  const res = await fetch(withProject(path), { headers: { "X-Connect-Token": TOKEN } });
  if (res.status === 401 && reloadForNewToken()) return new Promise(() => {}); // page is reloading
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `${res.status} ${res.statusText}`), { status: res.status });
  return data;
}

/** POST JSON and return the JSON answer; throws with the server's error message. */
export async function post(path, body) {
  const res = await fetch(withProject(path), {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Connect-Token": TOKEN },
    body: JSON.stringify(body),
  });
  if (res.status === 401 && reloadForNewToken()) return new Promise(() => {});
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `${res.status} ${res.statusText}`), { status: res.status });
  return data;
}

/** DELETE and return the JSON answer. */
export async function remove(path) {
  const res = await fetch(withProject(path), { method: "DELETE", headers: { "X-Connect-Token": TOKEN } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `${res.status} ${res.statusText}`), { status: res.status });
  return data;
}

/** GET a file. Images and downloads need the token too, so they can't be plain URLs. */
export async function fetchBlob(path) {
  const res = await fetch(withProject(path), { headers: { "X-Connect-Token": TOKEN } });
  if (!res.ok) throw new Error(res.status === 404 ? "This file no longer exists" : `${res.status} ${res.statusText}`);
  return res.blob();
}

/** POST a file as the raw body. onProgress(0–100): fetch can't report that, so this is an XHR. */
export function upload(path, file, onProgress, signal) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", withProject(path));
    xhr.setRequestHeader("X-Connect-Token", TOKEN);
    xhr.setRequestHeader("X-Filename", encodeURIComponent(file.name));
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => {
      if (xhr.status === 401 && reloadForNewToken()) return;
      let data = {};
      try {
        data = JSON.parse(xhr.responseText);
      } catch {}
      if (xhr.status === 201) resolve(data);
      else reject(new Error(data.error || `Upload failed (${xhr.status})`));
    };
    xhr.onerror = () => reject(new Error("Upload failed: no answer from the server"));
    xhr.onabort = () => reject(new Error("Upload stopped"));
    if (signal) signal.addEventListener("abort", () => xhr.abort());
    xhr.send(file);
  });
}

/**
 * POST and read a server-sent-event stream.
 * onEvent(name, data) is called for each event.
 */
export async function stream(path, body, onEvent, signal) {
  const res = await fetch(withProject(path), {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Connect-Token": TOKEN },
    body: JSON.stringify(body),
    signal,
  });
  if (res.status === 401 && reloadForNewToken()) return new Promise(() => {});
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || `${res.status} ${res.statusText}`);
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += value;
    let sep;
    while ((sep = buf.indexOf("\n\n")) >= 0) {
      const block = buf.slice(0, sep);
      buf = buf.slice(sep + 2);
      let name = "message";
      let data = "";
      for (const line of block.split("\n")) {
        if (line.startsWith("event: ")) name = line.slice(7);
        else if (line.startsWith("data: ")) data += line.slice(6);
      }
      try {
        onEvent(name, data ? JSON.parse(data) : {});
      } catch (e) {
        console.error(e);
      }
    }
  }
}
