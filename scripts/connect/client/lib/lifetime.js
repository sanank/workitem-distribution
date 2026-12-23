// "Server lifetime" in Settings and the footer hint.
// The values live on the server (preset + the user's sparse config, see
// utils/connect-settings.js), not in this browser: they apply to the shared
// server, so to every project and browser.

import { get, post } from "./api.js";
import { h } from "./dom.js";

const ENV_NAME = { hibernateSeconds: "WORKITEM_CONNECT_IDLE_SECONDS", idleStopHours: "WORKITEM_CONNECT_IDLE_STOP_HOURS" };

/** Footer text from a lifecycle status ({ state, stopsAt, inWindow, keepAlive, idleStopHours }). */
export function serverHint(st) {
  if (!st || !st.state) return "";
  let tail;
  if (st.inWindow && st.keepAlive) tail = `stays alive until ${st.keepAlive.to}`;
  else if (!st.idleStopHours) tail = "never stops on idle";
  else tail = `stops after ${st.idleStopHours}h idle`;
  return `Server: ${st.state} · ${tail}`;
}

/**
 * The Settings section. Loads /api/connect/settings, sends only changed fields,
 * shows errors inline. onSaved(view) runs after a successful change.
 */
export function lifetimeSection({ toast, onSaved }) {
  const root = h("section", { class: "lifetime-settings" }, h("p", { class: "muted small" }, "Loading server lifetime…"));
  load();
  return root;

  async function load() {
    try {
      render(await get("/api/connect/settings"));
    } catch (e) {
      root.replaceChildren(h("p", { class: "error small" }, `Could not load the server lifetime: ${e.message}`));
    }
  }

  async function send(body) {
    const view = await post("/api/connect/settings", body);
    render(view);
    onSaved && onSaved(view);
    return view;
  }

  function render(view) {
    const { preset, user, effective, source } = view;
    const err = h("p", { class: "error small", hidden: true });
    const showError = (msg) => {
      err.textContent = msg;
      err.hidden = !msg;
    };
    const locked = (k) => source[k] === "env";

    const resetLink = (k) =>
      source[k] === "user"
        ? h(
            "a",
            {
              href: "#",
              class: "small",
              onclick: async (e) => {
                e.preventDefault();
                try {
                  await send({ reset: [k] });
                  toast("Reset to preset");
                } catch (ex) {
                  showError(ex.message);
                }
              },
            },
            "Reset to preset"
          )
        : null;
    const envNote = (k) => (locked(k) ? h("p", { class: "muted small" }, `Set by ${ENV_NAME[k]} — read-only here.`) : null);

    // Keep-alive window
    const ka = effective.keepAlive;
    const off = h("input", { type: "checkbox", checked: !ka });
    const from = h("input", { type: "time", value: ka ? ka.from : "09:00", disabled: !ka });
    const to = h("input", { type: "time", value: ka ? ka.to : "19:00", disabled: !ka });
    off.addEventListener("change", () => {
      from.disabled = to.disabled = off.checked;
    });

    // Numbers: the user's value, or empty with the preset as placeholder
    const num = (k, attrs) =>
      h("input", {
        type: "number",
        ...attrs,
        value: source[k] === "preset" ? "" : effective[k],
        placeholder: String(preset[k]),
        readonly: locked(k),
      });
    const idle = num("idleStopHours", { min: 0, step: "any" });
    const hib = num("hibernateSeconds", { min: 10, step: 1 });

    function changes() {
      const set = {};
      const reset = [];
      const wantKa = off.checked ? null : { from: from.value, to: to.value };
      if (JSON.stringify(wantKa) !== JSON.stringify(ka)) set.keepAlive = wantKa === null ? "off" : wantKa;
      for (const [k, input] of [
        ["idleStopHours", idle],
        ["hibernateSeconds", hib],
      ]) {
        if (locked(k)) continue;
        const v = input.value.trim();
        if (!v) {
          if (source[k] === "user") reset.push(k);
          continue;
        }
        const same = source[k] === "user" ? Number(v) === effective[k] : Number(v) === preset[k];
        if (!same) set[k] = v;
      }
      return { set, reset };
    }

    const save = h(
      "button",
      {
        class: "btn primary small",
        type: "button",
        onclick: async () => {
          const body = changes();
          if (!Object.keys(body.set).length && !body.reset.length) return showError("Nothing changed.");
          showError("");
          try {
            await send(body);
            toast("Server lifetime saved");
          } catch (ex) {
            showError(ex.message);
          }
        },
      },
      "Save"
    );

    root.replaceChildren(
      h("h3", { class: "settings-heading" }, "Server lifetime"),
      h("p", { class: "muted small" }, "Applies to the shared server — all projects and browsers. Saved values take effect without a reload."),
      h(
        "div",
        { class: "field" },
        h("span", {}, "Keep alive daily (never stops inside this window)"),
        h(
          "div",
          { class: "lifetime-row" },
          h("label", { class: "field inline", style: { marginTop: 0 } }, off, h("span", {}, "Off")),
          from,
          h("span", { class: "muted" }, "to"),
          to,
          resetLink("keepAlive")
        ),
        h("p", { class: "muted small" }, `Preset: ${preset.keepAlive ? `${preset.keepAlive.from}–${preset.keepAlive.to}` : "off"}. A window may cross midnight (e.g. 22:00 to 06:00).`)
      ),
      h(
        "label",
        { class: "field", style: { marginTop: "10px" } },
        h("span", {}, "Stop after this many hours idle, outside the window (0 = never)"),
        h("div", { class: "lifetime-row" }, idle, resetLink("idleStopHours")),
        envNote("idleStopHours")
      ),
      h(
        "label",
        { class: "field", style: { marginTop: "10px" } },
        h("span", {}, "Hibernate after this many seconds with no page open"),
        h("div", { class: "lifetime-row" }, hib, resetLink("hibernateSeconds")),
        envNote("hibernateSeconds")
      ),
      h("p", { class: "muted small" }, "Hibernating releases file watchers and caches; the next page or request wakes the server with the same token."),
      err,
      h("div", { style: { marginTop: "8px" } }, save)
    );
  }
}
