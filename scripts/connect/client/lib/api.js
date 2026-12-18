// API client — every call carries the per-run token the server injected into index.html.

const TOKEN = document.querySelector('meta[name="connect-token"]').content;

/** The project this page shows — from the page URL (?projId=...). */
export const PROJECT_ID = new URLSearchParams(location.search).get("projId");

/** Add ?projId= to an API path (harmless for global routes). */
function withProject(path) {
  if (!PROJECT_ID) return path;
  return `${path}${path.includes("?") ? "&" : "?"}projId=${encodeURIComponent(PROJECT_ID)}`;
}

/**
 * Keep a presence stream open while this page is open. The server stops itself
 * when no page has been connected for a while, so this is what keeps it alive.
 * onStatus(up: boolean, final: boolean) — final = the browser gave up retrying
 * (e.g. the server restarted with a new token).
 * onChanged({ projId, files }) — this project's .workitems/ changed (live refresh).
 */
export function keepPresence({ onStatus, onChanged }) {
  const qs = new URLSearchParams({ token: TOKEN });
  if (PROJECT_ID) qs.set("projId", PROJECT_ID);
  const es = new EventSource(`/api/presence?${qs}`);
  es.addEventListener("hello", () => onStatus(true, false));
  es.addEventListener("changed", (e) => {
    try {
      onChanged(JSON.parse(e.data));
    } catch {}
  });
  es.onerror = () => {
    const final = es.readyState === EventSource.CLOSED;
    // A closed stream usually means the server came back with a new token: reload if it is up
    if (final) {
      fetch("/healthz")
        .then((r) => r.ok && reloadForNewToken())
        .catch(() => {});
    }
    onStatus(false, final);
  };
  return es;
}

/** Page URL for a project, optionally at a hash route. */
export function projectUrl(id, hash = "#/") {
  return `/?projId=${encodeURIComponent(id)}${hash}`;
}

/**
 * The server restarted (new per-run token): reload once to pick up the new token.
 * Guarded so a persistent 401 can't loop.
 */
export function reloadForNewToken() {
  const key = "connect-token-reload";
  const last = Number(sessionStorage.getItem(key) || 0);
  if (Date.now() - last < 15000) return false;
  sessionStorage.setItem(key, String(Date.now()));
  location.reload();
  return true;
}

export async function get(path) {
  const res = await fetch(withProject(path), { headers: { "X-Connect-Token": TOKEN } });
  if (res.status === 401 && reloadForNewToken()) return new Promise(() => {}); // page is reloading
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `${res.status} ${res.statusText}`);
  return data;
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
