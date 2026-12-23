// User settings for the web view (kept in this browser, shared by all projects).

const KEY = "connect-settings";
const DEFAULTS = { editor: "vscode", liveRefresh: true, navCollapsed: false };

/** Editors that open files through a URL scheme. `copy` copies the path instead. */
export const EDITORS = {
  vscode: { label: "VS Code", url: (p) => `vscode://file/${p}` },
  "vscode-insiders": { label: "VS Code Insiders", url: (p) => `vscode-insiders://file/${p}` },
  cursor: { label: "Cursor", url: (p) => `cursor://file/${p}` },
  windsurf: { label: "Windsurf", url: (p) => `windsurf://file/${p}` },
  zed: { label: "Zed", url: (p) => `zed://file/${p}` },
  idea: { label: "JetBrains (IntelliJ, WebStorm, …)", url: (p, abs) => `idea://open?file=${encodeURIComponent(abs)}` },
  copy: { label: "Copy the path (no editor)", url: null },
};

export function getSettings() {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || "{}") };
  } catch {
    return { ...DEFAULTS };
  }
}

export function setSetting(key, value) {
  const s = getSettings();
  s[key] = value;
  localStorage.setItem(KEY, JSON.stringify(s));
  window.dispatchEvent(new CustomEvent("connect-settings", { detail: s }));
}

/**
 * Link target for opening a file in the chosen editor, or null for "copy path"
 * (callers then render a copy action instead).
 * URL-scheme editors get the path without a leading slash ("C:/x/y", "home/u/x");
 * JetBrains gets the real absolute path.
 */
export function editorUrl(absPath) {
  const ed = EDITORS[getSettings().editor] || EDITORS.vscode;
  if (!ed.url) return null;
  const abs = String(absPath).replace(/\\/g, "/");
  return ed.url(abs.replace(/^\/+/, ""), abs);
}
