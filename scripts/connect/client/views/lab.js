// KB Lab: #/lab (sessions + new subject) and #/lab/<id> (workspace).
// Chat with the agent on the left (it researches the web and the project);
// the draft KB doc on the right — preview, changes vs the current version, source.

import { get, PROJECT_ID, reloadForNewToken } from "../lib/api.js";
import { h, timeAgo, editorLink } from "../lib/dom.js";
import { chatPanel } from "../lib/chatpanel.js";
import { bindDraft, draftKey } from "../lib/drafts.js";
import { renderMarkdown, diffLines } from "../lib/markdown.js";

const KINDS = ["library", "framework", "service-internal", "service-external", "business-case", "case-study", "project-rule", "other"];

async function send(method, path, body) {
  const token = document.querySelector('meta[name="connect-token"]').content;
  const url = `${path}${path.includes("?") ? "&" : "?"}projId=${encodeURIComponent(PROJECT_ID)}`;
  const res = await fetch(url, { method, headers: { "Content-Type": "application/json", "X-Connect-Token": token }, body: body ? JSON.stringify(body) : undefined });
  if (res.status === 401 && reloadForNewToken()) return new Promise(() => {});
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `${res.status} ${res.statusText}`);
  return data;
}

/** Start a lab that revises an existing doc and open it (used by the doc page). */
export async function startRevision(slug) {
  const { id } = await send("POST", "/api/lab", { revise: slug });
  sessionStorage.setItem(`lab-autostart:${id}`, "1");
  location.hash = `#/lab/${id}`;
}

export async function render(params) {
  return params[0] ? workspace(params[0]) : sessionsPage();
}

// --- #/lab ---

async function sessionsPage() {
  const sessions = await get("/api/lab");
  const subject = h("input", { type: "text", placeholder: "Subject — e.g. axios, Stripe API, our billing rules", "aria-label": "Subject" });
  const kind = h("select", { "aria-label": "Kind" }, KINDS.map((k) => h("option", { value: k }, k)));
  const brief = h("textarea", { rows: 3, placeholder: "What should the doc cover for this project? (optional) — e.g. interceptors, retries and error handling; the version we use", "aria-label": "Brief" });
  const err = h("p", { class: "error", hidden: true });
  const start = h("button", { class: "btn primary", type: "submit" }, "Start learning");

  const form = h(
    "form",
    {
      class: "card plan-new",
      onsubmit: async (e) => {
        e.preventDefault();
        err.hidden = true;
        start.disabled = true;
        try {
          const { id } = await send("POST", "/api/lab", { subject: subject.value, kind: kind.value, brief: brief.value });
          sessionStorage.setItem(`lab-autostart:${id}`, "1");
          draft.clear();
          location.hash = `#/lab/${id}`;
        } catch (ex) {
          err.textContent = ex.message;
          err.hidden = false;
          start.disabled = false;
        }
      },
    },
    h("h2", {}, "Learn a new subject"),
    h("p", { class: "muted" }, "The agent researches current, primary sources (official docs, release notes for the version you use) and your code, and drafts a KB doc with every claim sourced. Nothing is added to Docs until you press Save."),
    h("div", { class: "toolbar" }, subject, kind),
    brief,
    err,
    h("div", { class: "toolbar" }, start, h("span", { class: "muted small" }, "To revise an existing doc, open it and press “Revise in Lab”."))
  );
  const draft = bindDraft(brief, draftKey({ projId: PROJECT_ID, view: "lab", field: "brief" }));

  const row = (s) =>
    h(
      "tr",
      {},
      h("td", {}, h("a", { href: `#/lab/${s.id}` }, s.subject), h("div", { class: "muted small" }, s.slug)),
      h("td", {}, s.mode === "revise" ? "revise" : "new"),
      h("td", {}, s.kind || "—"),
      h("td", {}, s.status === "saved" && s.saved ? h("a", { href: `#/docs/${s.saved.slug}` }, `saved ${s.saved.version}`) : h("span", { class: "phase-chip" }, s.status)),
      h("td", { class: "num muted" }, `$${(s.costUsd || 0).toFixed(2)}`),
      h("td", { class: "muted", title: s.updatedAt }, timeAgo(s.updatedAt))
    );
  const open = sessions.filter((s) => s.status === "open");
  const done = sessions.filter((s) => s.status !== "open");
  const table = (rows) => h("table", {}, h("thead", {}, h("tr", {}, ["Subject", "Mode", "Kind", "Status", "Cost", "Last activity"].map((t) => h("th", {}, t)))), h("tbody", {}, rows.map(row)));

  return h(
    "div",
    {},
    h("p", { class: "muted" }, h("a", { href: "#/docs" }, "Docs"), " / Lab"),
    h("div", { class: "page-head" }, h("h1", {}, "KB Lab"), h("span", { class: "sub" }, "Learn → Draft → Save to KB")),
    form,
    open.length ? h("section", { class: "card" }, h("h2", {}, "In progress"), table(open)) : null,
    done.length ? h("section", { class: "card" }, h("h2", {}, "Saved"), table(done)) : null
  );
}

// --- #/lab/<id> ---

async function workspace(id) {
  let s = await get(`/api/lab/${encodeURIComponent(id)}`);
  const right = h("div", { class: "plan-side" });
  let api = null;
  let tab = "preview";

  const reload = async () => {
    try {
      s = await get(`/api/lab/${encodeURIComponent(id)}`);
      drawSide();
    } catch {}
  };
  const onFiles = (e) => {
    if ((e.detail.files || []).some((f) => f.startsWith(`doc/.lab/${id}/draft`))) reload();
  };
  window.addEventListener("connect-files-changed", onFiles);
  window.addEventListener("hashchange", () => window.removeEventListener("connect-files-changed", onFiles), { once: true });

  function drawSide() {
    const saved = s.status === "saved";
    const d = s.draft;
    const problems = d ? d.problems : ["No draft yet"];
    const busy = () => (api ? api.busy() : s.busy);
    const meta = (d && d.meta) || {};
    const covers = meta.subject && meta.subject.name ? `${meta.subject.name}${meta.subject.version ? "@" + meta.subject.version : " (version not set yet)"}` : null;

    const bump = h(
      "select",
      { "aria-label": "Version bump", title: "How big is this revision?" },
      ["patch", "minor", "major"].map((b) => h("option", { value: b }, b))
    );

    const actions = h(
      "div",
      { class: "toolbar" },
      saved ? null : h("button", { class: "btn" + (s.messages.length ? "" : " primary"), type: "button", onclick: () => api && api.ask(s.mode === "revise" ? "Re-check this doc against current sources and update the draft." : "Research the subject from current sources and write the draft now.") }, s.mode === "revise" ? "Re-check sources" : "Research & draft"),
      saved
        ? null
        : h(
            "button",
            {
              class: "btn" + (problems.length ? "" : " primary"),
              type: "button",
              disabled: problems.length > 0,
              title: problems.length ? problems.join("\n") : "Write the doc into Docs and commit it",
              onclick: async (e) => {
                if (busy()) return window.alert("Wait for the agent to finish.");
                const btn = e.currentTarget;
                btn.disabled = true;
                try {
                  const r = await send("POST", `/api/lab/${encodeURIComponent(id)}/save`, { bump: bump.value });
                  s = await get(`/api/lab/${encodeURIComponent(id)}`);
                  drawSide();
                  result.replaceChildren(h("div", { class: "card callout" }, h("strong", {}, "Saved "), h("a", { href: `#/docs/${r.slug}` }, `${r.slug} draft ${r.version}`), r.commit && r.commit.committed ? h("span", { class: "muted" }, ` · committed ${r.commit.hash}`) : null));
                } catch (ex) {
                  window.alert(ex.message);
                  btn.disabled = false;
                }
              },
            },
            s.mode === "revise" ? "Save as next draft" : "Save to KB"
          ),
      saved || s.mode !== "revise" ? null : bump,
      h("span", { class: "spacer" }),
      saved
        ? null
        : h(
            "button",
            {
              class: "btn",
              type: "button",
              onclick: async () => {
                if (busy()) return window.alert("Wait for the agent to finish.");
                if (!window.confirm("Delete this lab session and its draft?")) return;
                await send("DELETE", `/api/lab/${encodeURIComponent(id)}`);
                location.hash = "#/lab";
              },
            },
            "Discard"
          )
    );

    const result = h("div");
    if (saved && s.saved) result.append(h("div", { class: "card callout" }, h("strong", {}, "Saved "), h("a", { href: `#/docs/${s.saved.slug}` }, `${s.saved.slug} draft ${s.saved.version}`)));

    const status = h(
      "div",
      { class: "lab-status" },
      h("span", {}, h("span", { class: "muted" }, "Sources "), h("strong", {}, String(d ? d.sources : 0))),
      covers ? h("span", {}, h("span", { class: "muted" }, "Covers "), covers) : null,
      s.projectUses ? h("span", {}, h("span", { class: "muted" }, "Project uses "), `${s.subject}@${s.projectUses}`) : null,
      s.mode === "revise" ? h("span", {}, h("span", { class: "muted" }, "Revising "), `${s.slug} ${s.baseVersion}`, s.currentLatest && s.currentLatest !== s.baseVersion ? h("span", { class: "flag" }, ` (doc moved on to ${s.currentLatest})`) : null) : null
    );

    const checks = saved
      ? null
      : problems.length
        ? h("div", { class: "card lint-box has-errors" }, h("strong", {}, "Before saving"), h("ul", {}, problems.map((p) => h("li", {}, p))))
        : h("p", { class: "lint-ok" }, "✓ Ready to save");

    const tabs = h(
      "div",
      { class: "segmented" },
      [
        ["preview", "Preview"],
        ...(s.mode === "revise" ? [["changes", "Changes"]] : []),
        ["source", "Source"],
      ].map(([k, l]) => h("button", { type: "button", "aria-pressed": String(tab === k), onclick: () => ((tab = k), drawSide()) }, l))
    );

    let body;
    if (!d) body = h("p", { class: "empty" }, "No draft yet.");
    else if (tab === "source") body = h("pre", { class: "card source" }, d.content);
    else if (tab === "changes") {
      const diff = diffLines(s.baseContent || "", d.content);
      const changed = diff.filter((x) => x.op !== "same").length;
      body = h("div", {}, h("p", { class: "muted" }, `${s.baseVersion} → this draft: ${changed} changed line(s)`), h("div", { class: "diff" }, diff.map((x) => h("div", { class: x.op }, x.text || " "))));
    } else {
      const md = d.content.replace(/^#\s+.*\n/, "").replace(/```json kb-meta[\s\S]*?```\s*/, "");
      body = h("article", { class: "card md", html: renderMarkdown(md, { linkBase: s.projectRoot }) });
    }

    // (native replaceChildren would turn a null into the text "null")
    right.replaceChildren(
      ...[
        h("div", { class: "page-head draft-title" }, h("h2", {}, (d && d.meta && d.meta.title) || s.title), h("span", { class: "tag" }, s.docKind)),
        status,
        actions,
        result,
        checks,
        h("div", { class: "toolbar" }, tabs, h("span", { class: "spacer" }), d ? editorLink(d.absPath, "Open draft") : null),
        body,
      ].filter(Boolean)
    );
  }

  const chat = chatPanel({
    endpoint: `/api/lab/${encodeURIComponent(id)}/message`,
    sessionKey: `lab:${PROJECT_ID}:${id}`,
    draftKey: draftKey({ projId: PROJECT_ID, view: "lab", field: "message", session: id }),
    serverSession: true,
    history: s.messages,
    compact: true,
    intro: "",
    placeholder: "Guide the research… (Enter to send, Shift+Enter for a new line)",
    linkBase: s.projectRoot,
    disabled: s.status === "saved" ? "This lab is saved — the conversation is closed. Start a new one with “Revise in Lab” on the doc." : null,
    onDone: reload,
    onReady: (a) => (api = a),
  });

  drawSide();

  if (sessionStorage.getItem(`lab-autostart:${id}`) && !s.messages.length) {
    sessionStorage.removeItem(`lab-autostart:${id}`);
    const first =
      s.mode === "revise"
        ? `Revise the "${s.slug}" doc: re-check it against current sources for the version the project uses, update what changed, and add a Changelog row.${s.brief ? `\n\nFocus: ${s.brief}` : ""}`
        : `Learn "${s.subject}" (${s.docKind}) for this project and write the KB draft.${s.brief ? `\n\nFocus: ${s.brief}` : ""}`;
    queueMicrotask(() => api && api.ask(first));
  }

  return h(
    "div",
    { class: "plan-page" },
    h("p", { class: "muted" }, h("a", { href: "#/docs" }, "Docs"), " / ", h("a", { href: "#/lab" }, "Lab"), " / ", s.subject),
    h("div", { class: "page-head" }, h("h1", {}, s.mode === "revise" ? `Revise: ${s.title}` : `Learn: ${s.subject}`), h("span", { class: "muted" }, `$${(s.costUsd || 0).toFixed(2)} so far`), h("span", { class: "muted small" }, "Web search is on in the Lab")),
    h("div", { class: "plan-grid" }, h("section", { class: "card plan-chat" }, chat), h("section", { class: "plan-right" }, right))
  );
}
