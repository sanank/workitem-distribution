// User settings for the web view (kept in this browser, shared by all projects).

const KEY = "connect-settings";
const DEFAULTS = { editor: "vscode", liveRefresh: true, navCollapsed: false, textSize: 15 };

/** Sizes of body text in px; the other sizes follow it (--text-size in styles.css). index.html has the same list. */
export const TEXT_SIZES = [14, 15, 16, 18, 20];
export const DEFAULT_TEXT_SIZE = DEFAULTS.textSize;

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
    const s = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || "{}") };
    if (!TEXT_SIZES.includes(s.textSize)) s.textSize = DEFAULT_TEXT_SIZE;
    return s;
  } catch {
    return { ...DEFAULTS };
  }
}

/** The next text size up (1) or down (-1); at either end, the same one. */
export function nextTextSize(size, step) {
  const i = TEXT_SIZES.indexOf(size);
  return i < 0 ? DEFAULT_TEXT_SIZE : TEXT_SIZES[i + step] || size;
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
