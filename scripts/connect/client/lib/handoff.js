// One tab per project. `workitem --connect` opens the page with ?launch=<nonce>;
// that new tab asks on a BroadcastChannel whether a tab for the same project (or
// the home page) is already open. An open tab answers and brings itself forward;
// the new tab then closes itself (or offers "Use this tab instead").
//
//   new tab   ── { type: "who-has", projId, nonce } ──►  channel
//   open tab  ── { type: "here",    projId, nonce } ──►  channel   (within 500 ms)
//
// No imports and no DOM: tests drive it with a fake channel.

export const CHANNEL = "workitem-connect";
export const ANSWER_MS = 500;

const norm = (projId) => projId || "home";

/** An open tab: answer launches for this project. onAsked(msg) runs for each one answered. Returns stop(). */
export function answerLaunches(channel, projId, onAsked) {
  const onMessage = (e) => {
    const m = (e && e.data) || {};
    if (m.type !== "who-has" || norm(m.projId) !== norm(projId)) return;
    channel.postMessage({ type: "here", projId: norm(projId), nonce: m.nonce });
    if (onAsked) onAsked(m);
  };
  channel.addEventListener("message", onMessage);
  return () => channel.removeEventListener("message", onMessage);
}

/** A launched tab: ask for an open tab. Resolves true if one answered within `timeout` ms. */
export function askForTab(channel, projId, nonce, timeout = ANSWER_MS) {
  return new Promise((resolve) => {
    let timer = null;
    const done = (answered) => {
      clearTimeout(timer);
      channel.removeEventListener("message", onMessage);
      resolve(answered);
    };
    const onMessage = (e) => {
      const m = (e && e.data) || {};
      if (m.type === "here" && m.nonce === nonce && norm(m.projId) === norm(projId)) done(true);
    };
    channel.addEventListener("message", onMessage);
    timer = setTimeout(() => done(false), timeout);
    channel.postMessage({ type: "who-has", projId: norm(projId), nonce });
  });
}
