// Attachments: the composer plugin (files and links as chips), and showing them in chat
// messages and WI annexures. The server side is connect/server/attachments.js.

import { h, icon } from "./dom.js";
import { upload, remove, fetchBlob } from "./api.js";

const MB = 1024 * 1024;
// Same values as the server, which has the final say (tests/attachments.test.js compares them)
export const LIMITS = { fileBytes: 10 * MB, files: 10, messageBytes: 25 * MB, links: 20 };
export const EXTENSIONS = "png jpg jpeg gif webp pdf txt md json csv log js mjs cjs jsx ts tsx css scss less html xml yml yaml toml ini sql py rb go rs java kt swift c h cpp hpp cs php sh ps1 vue svelte graphql proto diff patch".split(" ");
const IMAGE_RE = /\.(png|jpe?g|gif|webp)$/i;

const extOf = (name) => (String(name).match(/\.([^.]+)$/) || [, ""])[1].toLowerCase();
export const fmtSize = (n) => (n < 1024 ? `${n} B` : n < MB ? `${Math.round(n / 1024)} KB` : `${(n / MB).toFixed(1)} MB`);

/** The full http(s) address, or null for anything else. */
export function httpUrl(text) {
  try {
    const u = new URL(String(text).trim());
    return /^https?:$/.test(u.protocol) ? u.href : null;
  } catch {
    return null;
  }
}

/** An attachments route, with the file id. */
export const fileRoute = (route, id) => `${route}/${id}`;

/** What the user has added but not sent. Kept by the page, so it survives a redraw. */
export const attachmentStore = () => ({ items: [], changed: () => {} });

/**
 * Composer plugin: Attach and Link buttons, paste and drop.
 * @param {{ el: HTMLElement, chips: HTMLElement }} box  the composer
 * @param {{ store: object, route?: () => string | Promise<string>, onChange?: () => void }} opts
 *   route: where files are uploaded, at once. Without it they wait for uploadAll(route).
 */
export function attachmentsPlugin(box, { store, route, onChange = () => {} }) {
  const files = () => store.items.filter((i) => i.kind === "file");
  const ready = () => store.items.filter((i) => i.kind === "link" || (i.id && !i.error));

  const draw = () => {
    box.chips.replaceChildren(...store.items.map(chip));
    onChange();
  };
  store.changed = draw;

  function chip(i) {
    const label = i.kind === "link" ? i.url : i.name;
    const note = i.error || (i.kind === "link" ? "" : i.sending ? `${i.progress}%` : fmtSize(i.size));
    return h(
      "span",
      { class: "chip" + (i.error ? " failed" : ""), title: label },
      i.thumb ? h("img", { src: i.thumb, alt: "" }) : icon(i.kind === "link" ? "link" : "attach", { size: 14 }),
      h("span", { class: "chip-name" }, label),
      note ? h("span", { class: i.error ? "error" : "muted", role: i.error ? "alert" : null }, note) : null,
      h("button", { class: "chip-remove", type: "button", "aria-label": `Remove ${label}`, title: "Remove", onclick: () => drop(i) }, icon("close", { size: 12 }))
    );
  }

  function release(i) {
    if (i.thumb) URL.revokeObjectURL(i.thumb);
  }

  function drop(i) {
    store.items = store.items.filter((x) => x !== i);
    if (i.abort) i.abort.abort();
    if (i.id) remove(fileRoute(i.route, i.id)).catch(() => {}); // already sent or gone: only the chip goes
    release(i);
    store.changed();
  }

  /** to: the route, or a promise of it. */
  async function send(i, to) {
    Object.assign(i, { sending: true, progress: 0, error: null, abort: new AbortController() });
    store.changed();
    const { signal } = i.abort;
    try {
      i.route = await to;
      if (signal.aborted) return; // removed meanwhile
      const f = await upload(i.route, i.file, (p) => ((i.progress = p), store.changed()), signal);
      Object.assign(i, { id: f.id, name: f.name, type: f.type, size: f.size });
    } catch (e) {
      i.error = e.message;
    }
    Object.assign(i, { sending: false, abort: null });
    store.changed();
  }

  /** Why a file can't be added, or null. */
  function refuse(file) {
    const ok = files().filter((i) => !i.error);
    if (!EXTENSIONS.includes(extOf(file.name))) return "This file type can't be attached";
    if (!file.size) return "The file is empty";
    if (file.size > LIMITS.fileBytes) return `Larger than ${LIMITS.fileBytes / MB} MB`;
    if (ok.length >= LIMITS.files) return `At most ${LIMITS.files} files per message`;
    if (ok.reduce((n, i) => n + i.size, file.size) > LIMITS.messageBytes) return `At most ${LIMITS.messageBytes / MB} MB per message`;
    return null;
  }

  function addFiles(list) {
    for (const file of list) {
      const i = { kind: "file", file, name: file.name, size: file.size, type: file.type, progress: 0, error: refuse(file) };
      if (!i.error && IMAGE_RE.test(file.name)) i.thumb = URL.createObjectURL(file);
      store.items.push(i);
      if (!i.error && route) send(i, route());
    }
    store.changed();
  }

  function toolbar() {
    const picker = h("input", { type: "file", multiple: true, hidden: true, accept: EXTENSIONS.map((e) => `.${e}`).join(",") });
    picker.addEventListener("change", () => {
      addFiles([...picker.files]);
      picker.value = ""; // the same file can be picked again
    });
    const url = h("input", { type: "text", inputmode: "url", placeholder: "https://… (Enter to add)", "aria-label": "Link address" });
    const bad = h("span", { class: "error", role: "alert" });
    const row = h("span", { class: "link-row", hidden: true }, url, bad);
    const linkBtn = h("button", { class: "btn small", type: "button", "aria-expanded": "false", onclick: () => toggle(row.hidden) }, icon("link", { size: 14 }), " Link");
    const toggle = (open) => {
      row.hidden = !open;
      linkBtn.setAttribute("aria-expanded", String(open));
      url.value = bad.textContent = "";
      (open ? url : linkBtn).focus();
    };
    url.addEventListener("keydown", (e) => {
      if (e.key === "Escape") return toggle(false);
      if (e.key !== "Enter") return;
      e.preventDefault(); // would submit the form around the composer
      const href = httpUrl(url.value);
      const links = store.items.filter((i) => i.kind === "link");
      bad.textContent = !href ? "Only http:// and https:// addresses" : links.length >= LIMITS.links ? `At most ${LIMITS.links} links` : "";
      if (bad.textContent) return;
      if (!links.some((i) => i.url === href)) store.items.push({ kind: "link", url: href });
      store.changed();
      toggle(false);
    });
    return [picker, h("button", { class: "btn small", type: "button", onclick: () => picker.click() }, icon("attach", { size: 14 }), " Attach"), linkBtn, row];
  }

  const hasFiles = (e) => !!e.dataTransfer && [...e.dataTransfer.types].includes("Files");
  const highlight = (on) => box.el.classList.toggle("dropping", on);
  box.el.addEventListener("dragover", (e) => highlight(hasFiles(e)));
  box.el.addEventListener("dragleave", (e) => {
    if (!box.el.contains(e.relatedTarget)) highlight(false);
  });

  draw();
  return {
    toolbar,
    addFiles,
    onPaste(e) {
      const data = e.clipboardData;
      // Office apps put a picture of the text next to the text: then the text is meant
      if (!data || !data.files.length || [...data.types].includes("text/plain")) return;
      e.preventDefault();
      addFiles([...data.files]);
    },
    onDrop(e) {
      highlight(false);
      if (!hasFiles(e)) return;
      e.preventDefault();
      addFiles([...e.dataTransfer.files]);
    },
    payload() {
      const { attachments, links } = this.shown();
      return { ...(attachments ? { attachments: attachments.map((a) => a.id) } : {}), ...(links ? { links } : {}) };
    },
    /** The same as payload(), with the file names etc. a chat message shows. */
    shown() {
      const f = ready().filter((i) => i.kind === "file").map(({ id, name, type, size }) => ({ id, name, type, size }));
      const l = ready().filter((i) => i.kind === "link").map((i) => i.url);
      return { ...(f.length ? { attachments: f } : {}), ...(l.length ? { links: l } : {}) };
    },
    /** Take the sent items out; failed ones stay visible. Returns a function that puts them back. */
    clear() {
      const sent = ready();
      store.items = store.items.filter((i) => !sent.includes(i));
      store.changed();
      return () => {
        store.items = [...sent, ...store.items];
        store.changed();
      };
    },
    busy: () => store.items.some((i) => i.sending),
    /** Drop everything without telling the server (its folder is deleted as a whole). */
    reset() {
      for (const i of store.items) {
        if (i.abort) i.abort.abort();
        release(i);
      }
      store.items = [];
      store.changed();
    },
    /** Upload the files that were waiting. Throws when one can't be sent; they can be tried again. */
    async uploadAll(to) {
      const waiting = files().filter((i) => !i.id);
      const refused = waiting.find((i) => i.error && !i.route);
      if (refused) throw new Error(`Remove ${refused.name} first: ${refused.error}.`);
      await Promise.all(waiting.map((i) => send(i, to)));
      const failed = waiting.find((i) => i.error);
      if (failed) throw new Error(`${failed.name} could not be uploaded: ${failed.error}`);
    },
    /** The session the files went to is gone: they have to be uploaded again. */
    forgetUploads() {
      for (const i of files()) i.id = null;
    },
  };
}

// --- Showing ---

// Images need the connect token, so they are fetched and shown from an object URL
const blobs = new Map(); // route → Promise<object URL>
function blobUrl(route) {
  if (!blobs.has(route)) {
    const p = fetchBlob(route).then((b) => URL.createObjectURL(b));
    p.catch(() => blobs.delete(route));
    blobs.set(route, p);
  }
  return blobs.get(route);
}

async function download(route, name) {
  const url = URL.createObjectURL(await fetchBlob(route));
  h("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/** Fill an <a> for a stored file: images show inline and open full size in a new tab, others download. */
function bindFile(a, route, name, { big = false } = {}) {
  if (!IMAGE_RE.test(name)) {
    a.addEventListener("click", (e) => {
      e.preventDefault();
      download(route, name).catch((err) => (a.title = err.message));
    });
    a.title = `Download ${name}`;
    return;
  }
  a.addEventListener("click", (e) => a.target || e.preventDefault());
  blobUrl(route).then(
    (url) => {
      a.href = url;
      a.target = "_blank";
      a.rel = "noopener";
      a.title = `Open ${name}`;
      a.replaceChildren(h("img", { src: url, alt: name, class: big ? "asset-image" : null }));
    },
    (err) => (a.title = err.message)
  );
}

/** The attachments and links under a user message, or null. route: the chat's attachments route. */
export function messageAttachments(m, route) {
  const files = m.attachments || [];
  const links = m.links || [];
  if (!files.length && !links.length) return null;
  return h(
    "div",
    { class: "msg-attachments" },
    files.map((f) => {
      const a = h("a", { class: "chip", href: "#" }, icon("attach", { size: 14 }), h("span", { class: "chip-name" }, f.name), h("span", { class: "muted" }, fmtSize(f.size)));
      if (IMAGE_RE.test(f.name)) a.className = "thumb";
      bindFile(a, fileRoute(route, f.id), f.name);
      return a;
    }),
    links.map((l) => h("a", { class: "chip", href: httpUrl(l) || "#", target: "_blank", rel: "noopener noreferrer", title: l }, icon("link", { size: 14 }), h("span", { class: "chip-name" }, l)))
  );
}

/** Make the file links that markdown.js marked (opts.assetRoute) work. Returns root. */
export function bindAssets(root) {
  for (const a of root.querySelectorAll("a[data-asset]")) bindFile(a, a.dataset.asset, a.dataset.name, { big: true });
  return root;
}
