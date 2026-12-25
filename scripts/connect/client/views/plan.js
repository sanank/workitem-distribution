// Planning: #/plan (sessions + new plan) and #/plan/<id> (workspace).
// Chat with the agent on the left; phase stepper, actions, lint and the live
// draft preview (rich or document view) on the right.

import { get, projectUrl, PROJECT_ID, reloadForNewToken } from "../lib/api.js";
import { h, icon, statusBadge, timeAgo, editorLink, toast } from "../lib/dom.js";
import { chatPanel } from "../lib/chatpanel.js";
import { composer } from "../lib/composer.js";
import { mentionsPlugin } from "../lib/mentions.js";
import { attachmentsPlugin, attachmentStore, fileRoute } from "../lib/attachments.js";
import { addToDraft, bindDraft, chatDraftKey, draftKey } from "../lib/drafts.js";
import { richView, docView } from "./workitem.js";

const PHASES = [
  ["plan", "Plan", "Discuss what to build"],
  ["debate", "Debate", "Choose between approaches"],
  ["draft", "Draft", "Agent writes the WI draft(s)"],
  ["review", "Review", "Check the drafts; ask for changes"],
  ["confirmed", "Confirm", "WI(s) created and committed"],
];
const attachmentsRoute = (id) => `/api/plan/${encodeURIComponent(id)}/attachments`;
// The start form's files, and how to report a failed start: a live refresh may redraw the form meanwhile
const START = { files: attachmentStore(), failed: () => {} };
const pad = (n) => String(n).padStart(3, "0");

async function send(method, path, body) {
  const token = document.querySelector('meta[name="connect-token"]').content;
  const url = `${path}${path.includes("?") ? "&" : "?"}projId=${encodeURIComponent(PROJECT_ID)}`;
  const res = await fetch(url, { method, headers: { "Content-Type": "application/json", "X-Connect-Token": token }, body: body ? JSON.stringify(body) : undefined });
  if (res.status === 401 && reloadForNewToken()) return new Promise(() => {});
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `${res.status} ${res.statusText}`);
  return data;
}

export async function render(params) {
  return params[0] ? workspace(params[0]) : sessionsPage();
}

// --- #/plan ---

async function sessionsPage() {
  const sessions = await get("/api/plan");
  const open = sessions.filter((s) => s.status === "open");
  const done = sessions.filter((s) => s.status !== "open");

  const title = h("input", { type: "text", placeholder: "Title (optional: otherwise taken from the draft)", "aria-label": "Title" });
  const desc = composer({
    multiline: true,
    rows: 5,
    placeholder: "Describe the task: what should change, why, and anything the agent must respect. This is kept verbatim in the WI (Annexure/Task Description).",
    label: "Task description",
  });
  const files = attachmentsPlugin(desc, { store: START.files });
  desc.addPlugin(files).addPlugin(mentionsPlugin(desc, { route: "/api/mentions" }));
  const err = h("p", { class: "error", hidden: true });
  START.failed = (message) => {
    err.textContent = message;
    err.hidden = false;
    start.disabled = false;
  };
  const start = h("button", { class: "btn primary", type: "submit" }, "Start planning");

  const form = h(
    "form",
    {
      class: "card plan-new",
      onsubmit: async (e) => {
        e.preventDefault();
        err.hidden = true;
        start.disabled = true;
        let id = null;
        try {
          ({ id } = await send("POST", "/api/plan", { title: title.value, description: desc.value() }));
          await files.uploadAll(attachmentsRoute(id));
          // The session's page sends the first message, with these
          sessionStorage.setItem(`plan-autostart:${id}`, JSON.stringify({ extra: desc.payload(), shown: files.shown() }));
          files.reset();
          draft.clear();
          location.hash = `#/plan/${id}`;
        } catch (ex) {
          if (id) {
            files.forgetUploads();
            await send("DELETE", `/api/plan/${id}`).catch(() => {}); // don't leave an empty session behind
          }
          START.failed(ex.message);
        }
      },
    },
    h("h2", {}, "Plan a new workitem"),
    h("p", { class: "muted" }, "You and the agent plan the work, compare approaches and draft the WI together. Nothing is written to your workitems until you press Confirm."),
    title,
    desc.el,
    err,
    h("div", { class: "toolbar" }, start)
  );
  const draft = bindDraft(desc.input, draftKey({ projId: PROJECT_ID, view: "plan", field: "description" }), { hintAfter: desc.el });

  const row = (s) =>
    h(
      "tr",
      {},
      h("td", {}, h("a", { href: `#/plan/${s.id}` }, s.name)),
      h("td", {}, h("span", { class: `phase-chip ${s.phase}` }, s.phase)),
      h("td", { class: "num" }, String(s.drafts)),
      h("td", {}, (s.confirmed || []).map((c) => h("a", { class: "tag", href: `#/wi/${c.id}` }, `WI#${pad(c.id)}`))),
      h("td", { class: "num muted" }, `$${(s.costUsd || 0).toFixed(2)}`),
      h("td", { class: "muted", title: s.updatedAt }, timeAgo(s.updatedAt))
    );
  const table = (rows) => h("table", {}, h("thead", {}, h("tr", {}, ["Plan", "Phase", "Drafts", "Created WIs", "Cost", "Last activity"].map((t) => h("th", {}, t)))), h("tbody", {}, rows.map(row)));

  return h(
    "div",
    {},
    h("div", { class: "page-head" }, h("h1", {}, "Plan"), h("span", { class: "sub" }, "Plan → Debate → Draft → Review → Confirm")),
    form,
    open.length ? h("section", { class: "card" }, h("h2", {}, "In progress"), table(open)) : null,
    done.length ? h("section", { class: "card" }, h("h2", {}, "Confirmed"), table(done)) : null
  );
}

// --- #/plan/<id> ---

async function workspace(id) {
  let s = await get(`/api/plan/${encodeURIComponent(id)}`);
  const right = h("div", { class: "plan-side" });
  let api = null;
  let selected = 0;
  let mode = "rich";

  const reload = async () => {
    try {
      s = await get(`/api/plan/${encodeURIComponent(id)}`);
      drawHead();
      drawSide();
      drawLinks();
    } catch {}
  };

  // The name, and the field to change it: a refresh of the page leaves an open field alone
  const crumb = h("span", {});
  const heading = h("h1", {});
  const pencil = h("button", { class: "icon-btn", type: "button", "aria-label": "Rename this plan", title: "Rename this plan", onclick: () => rename(true) }, icon("edit", { size: 15 }));
  const nameInput = h("input", { type: "text", maxlength: "120", "aria-label": "New name of the plan", placeholder: "Empty: named after the draft" });
  const nameForm = h("form", { class: "plan-rename", hidden: true, onsubmit: saveName }, nameInput, h("button", { class: "btn primary", type: "submit" }, "Save"));
  const badge = h("span", {});
  const cost = h("span", { class: "muted" });
  const otherTitle = h("p", { class: "muted small", role: "status", hidden: true });
  const head = h("div", { class: "page-head" }, h("div", { class: "plan-name" }, heading, pencil), nameForm, badge, cost);
  nameForm.addEventListener("keydown", (e) => e.key === "Escape" && rename(false));

  function drawHead() {
    const open = s.status === "open";
    crumb.textContent = heading.textContent = s.name;
    badge.replaceChildren(statusBadge(open ? "in-progress" : "complete"));
    cost.textContent = `$${(s.costUsd || 0).toFixed(2)} so far`;
    pencil.hidden = !open;
    if (!open && !nameForm.hidden) rename(false);
    const drafted = open && s.title && s.drafts.length ? s.drafts[0].title : null;
    otherTitle.hidden = !drafted || drafted === s.title;
    otherTitle.textContent = otherTitle.hidden ? "" : `The draft is still called “${drafted}”. It gets the new title with your next message to the agent.`;
  }

  function rename(on) {
    nameForm.hidden = !on;
    heading.parentNode.hidden = on;
    if (!on) return pencil.focus();
    nameInput.value = s.name;
    nameInput.focus();
    nameInput.select();
  }

  async function saveName(e) {
    e.preventDefault();
    const title = nameInput.value.trim();
    if (title !== s.name) {
      try {
        const fresh = await send("POST", `/api/plan/${encodeURIComponent(id)}`, { title });
        Object.assign(s, fresh);
      } catch (ex) {
        return toast(ex.message); // the field stays, to try again
      }
      drawHead();
    }
    rename(false);
  }

  // Where it came from, where the user is thinking about it, and which plans that led to
  const links = h("div", {});
  function drawLinks() {
    const planLink = (p) => h("a", { href: p.project === PROJECT_ID ? `#/plan/${p.id}` : projectUrl(p.project, `#/plan/${p.id}`) }, p.title);
    links.replaceChildren(
      ...[
        s.sources.length ? h("p", { class: "plan-from" }, "From ", s.sources.map((x, i) => [i ? ", " : "", sourceEl(x)])) : null,
        s.ledTo.length ? h("p", { class: "plan-from" }, "Led to plan ", s.ledTo.map((p, i) => [i ? ", " : "", planLink(p)])) : null,
        s.paused && s.status === "open" ? h("p", { class: "card callout plan-paused", role: "status" }, "Paused: thinking in ", h("a", { href: `#/chat/${s.paused.scratch}` }, s.paused.title), h("span", { class: "muted" }, " · you can go on here at any time")) : null,
      ].filter(Boolean)
    );
  }

  /** /scratch: think something through in a chat linked to this plan. */
  const scratchCommand = {
    name: "scratch",
    icon: "chat",
    description: "Think something through in a chat linked to this plan",
    hint: "title (optional)",
    get options() {
      if (!s.scratches.length) return undefined; // nothing to choose: Enter opens a new one
      return (arg) => {
        const fresh = { icon: "chat", content: [h("strong", {}, arg ? `New chat “${arg}”` : "New chat")], value: arg };
        const old = s.scratches
          .filter((x) => x.title.toLowerCase().includes(arg.toLowerCase()))
          .map((x) => ({ icon: "chat", content: [h("span", { class: "mention-title" }, `Reopen ${x.title}`), h("span", { class: "muted" }, timeAgo(x.updatedAt))], value: `@scratch:${x.id}` }));
        return arg ? [fresh, ...old] : [...old, fresh];
      };
    },
    async run(arg, rest) {
      if (api.busy()) throw new Error("The agent is still answering. Try again when it is done.");
      const again = /^@scratch:([a-z0-9-]+)$/.exec(arg);
      const { id: chatId } = await send("POST", `/api/plan/${encodeURIComponent(id)}/scratch`, again ? { scratch: again[1] } : { title: arg });
      if (rest.trim() && !addToDraft(chatDraftKey(chatId), rest)) {
        reload(); // shows the link to the chat. Leaving would lose the text
        return toast("Your text can't be moved to the chat, so it stays here.");
      }
      location.hash = `#/chat/${chatId}`;
      return true; // the text has moved
    },
  };

  // Live refresh: the agent's draft writes show up as they happen
  const onFiles = (e) => {
    if ((e.detail.files || []).some((f) => f.startsWith(`drafts/${id}/D`))) reload();
  };
  window.addEventListener("connect-files-changed", onFiles);
  const stopListening = () => window.removeEventListener("connect-files-changed", onFiles);
  window.addEventListener("hashchange", stopListening, { once: true });

  const actionBtn = (label, cls, onClick, disabled, title) => h("button", { class: `btn ${cls || ""}`, type: "button", disabled: !!disabled, title, onclick: onClick }, label);

  function drawSide() {
    const confirmed = s.status === "confirmed";
    const drafts = s.drafts || [];
    const errors = drafts.reduce((n, d) => n + d.lint.errors.length, 0);
    const busy = () => (api ? api.busy() : s.busy);

    const stepper = h(
      "ol",
      { class: "stepper" },
      PHASES.map(([key, label, hint]) => {
        const idx = PHASES.findIndex((p) => p[0] === s.phase);
        const me = PHASES.findIndex((p) => p[0] === key);
        return h("li", { class: me < idx ? "done" : me === idx ? "current" : "", title: hint }, label);
      })
    );

    const actions = h(
      "div",
      { class: "toolbar" },
      confirmed
        ? null
        : actionBtn(drafts.length ? "Redraft" : "Draft now", drafts.length ? "" : "primary", () => api && api.ask(drafts.length ? "Update the drafts with everything we agreed, then self-review them." : "Draft the WI now."), false, "Ask the agent to write the WI draft(s)"),
      confirmed
        ? null
        : actionBtn(
            drafts.length > 1 ? `Confirm & create ${drafts.length} WIs` : "Confirm & create WI",
            drafts.length && !errors ? "primary" : "",
            async (e) => {
              const btn = e.currentTarget;
              if (busy()) return alertBox("Wait for the agent to finish.");
              if (!confirm(`Create ${drafts.length} workitem(s) from these drafts and commit them to .workitems/?`)) return;
              btn.disabled = true;
              try {
                const r = await send("POST", `/api/plan/${encodeURIComponent(id)}/confirm`);
                s = await get(`/api/plan/${encodeURIComponent(id)}`);
                drawHead();
                drawLinks();
                drawSide();
                result.replaceChildren(
                  h(
                    "div",
                    { class: "card callout" },
                    h("strong", {}, `Created ${r.created.map((c) => `WI#${pad(c.id)}`).join(", ")}`),
                    r.branch ? h("span", { class: "muted" }, ` · linked to branch ${r.branch}`) : null,
                    r.commit && r.commit.committed ? h("span", { class: "muted" }, ` · committed ${r.commit.hash}`) : null
                  )
                );
              } catch (ex) {
                alertBox(ex.message);
                btn.disabled = false;
              }
            },
            !drafts.length || errors,
            !drafts.length ? "No drafts yet" : errors ? "Fix lint errors first" : "Assign WI numbers, write the files and commit"
          ),
      h("span", { class: "spacer" }),
      confirmed
        ? null
        : actionBtn(
            "Discard",
            "",
            async () => {
              if (busy()) return alertBox("Wait for the agent to finish.");
              if (!confirm("Delete this planning session and its drafts?")) return;
              await send("DELETE", `/api/plan/${encodeURIComponent(id)}`);
              location.hash = "#/plan";
            },
            false,
            "Delete this session and its drafts"
          )
    );

    const result = h("div");
    if (confirmed && s.confirmed) {
      result.append(h("div", { class: "card callout" }, h("strong", {}, "Created "), s.confirmed.map((c, i) => [i ? ", " : "", h("a", { href: `#/wi/${c.id}` }, `WI#${pad(c.id)} ${c.title}`)])));
    }

    let preview;
    if (!drafts.length) {
      preview = h(
        "div",
        { class: "card empty-draft" },
        h("p", {}, "No draft yet."),
        h("p", { class: "muted" }, "Talk the plan through on the left. When it's settled, press ", h("strong", {}, "Draft now"), " — the agent writes the WI here and you review it before anything is created.")
      );
    } else {
      if (selected >= drafts.length) selected = 0;
      const d = drafts[selected];
      const tabs = drafts.length > 1 ? h("div", { class: "segmented" }, drafts.map((x, i) => h("button", { type: "button", "aria-pressed": String(i === selected), onclick: () => ((selected = i), drawSide()) }, `${x.name.replace(".md", "")} ${x.title}`))) : null;
      const viewToggle = h(
        "div",
        { class: "segmented" },
        [
          ["rich", "Rich"],
          ["doc", "Document"],
        ].map(([k, l]) => h("button", { type: "button", "aria-pressed": String(mode === k), onclick: () => ((mode = k), drawSide()) }, l))
      );
      const lintBox =
        d.lint.errors.length || d.lint.warnings.length
          ? h(
              "div",
              { class: "card lint-box" + (d.lint.errors.length ? " has-errors" : "") },
              h("strong", {}, d.lint.errors.length ? `Lint: ${d.lint.errors.length} error(s)` : `Lint: ${d.lint.warnings.length} warning(s)`),
              h("ul", {}, [...d.lint.errors.map((e) => h("li", { class: "error" }, e)), ...d.lint.warnings.map((w) => h("li", { class: "muted" }, w))]),
              !confirmed && d.lint.errors.length ? h("button", { class: "btn small", type: "button", onclick: () => api && api.ask(`Fix these lint errors in ${d.name}:\n${d.lint.errors.map((e) => `- ${e}`).join("\n")}`) }, "Ask the agent to fix") : null
            )
          : h("p", { class: "lint-ok" }, "✓ Lint passed");
      const assetRoute = (href) => {
        const m = href.match(/^(?:\.\/)?attachments\/([0-9a-f]{8})-[^/]+$/);
        return m && fileRoute(attachmentsRoute(id), m[1]);
      };
      const w = { ...d, todos: [], projectRoot: s.projectRoot, assetRoute };
      preview = h(
        "div",
        {},
        h("div", { class: "toolbar" }, tabs, viewToggle, h("span", { class: "spacer" }), editorLink(d.absPath, "Open draft")),
        h("div", { class: "page-head draft-title" }, h("h2", {}, d.title), d.type ? h("span", { class: "tag" }, d.type) : null, h("code", { class: "muted" }, confirmed ? "" : `next number: WI#${pad((s.nextId || 1) + selected)}`)),
        d.structure.summary ? h("p", { class: "lead" }, d.structure.summary) : null,
        lintBox,
        mode === "rich" ? richView(w, s.projectRoot) : docView(w, s.projectRoot)
      );
    }

    right.replaceChildren(
      stepper,
      h("p", { class: "muted small" }, PHASES.find((p) => p[0] === s.phase)[2], s.branch ? ` · on confirm, WIs are linked to branch ${s.branch}${(s.restrictedBranches || []).includes(s.branch) ? " (restricted — not linked)" : ""}` : ""),
      actions,
      result,
      preview
    );
  }

  function alertBox(text) {
    window.alert(text);
  }

  const chat = chatPanel({
    endpoint: `/api/plan/${encodeURIComponent(id)}/message`,
    attachments: attachmentsRoute(id),
    mentions: "/api/mentions",
    commands: [scratchCommand],
    sessionKey: `plan:${PROJECT_ID}:${id}`,
    draftKey: draftKey({ projId: PROJECT_ID, view: "plan", field: "message", session: id }),
    history: s.messages,
    compact: true,
    intro: "",
    placeholder: "Reply to the agent… (Enter to send, Shift+Enter for a new line)",
    linkBase: s.projectRoot,
    disabled: s.status === "confirmed" ? "This plan is confirmed — the conversation is closed." : null,
    onDone: reload,
    onReady: (a) => (api = a),
  });
  drawHead();
  drawSide();
  drawLinks();

  // A new session starts by sending the task description as the first message
  const autostart = sessionStorage.getItem(`plan-autostart:${id}`);
  if (autostart && !s.messages.length) {
    const { extra, shown } = JSON.parse(autostart);
    sessionStorage.removeItem(`plan-autostart:${id}`);
    const first = `${s.title ? `Title: ${s.title}\n\n` : ""}${s.description}`;
    queueMicrotask(() => api && api.ask(first, extra, shown));
  }
  if ((s.waiting || []).length && s.status === "open") queueMicrotask(sendWaiting);

  /** What a scratch gave this plan (/plan) goes to the agent now, once: the server refuses a second time. */
  async function sendWaiting() {
    const text = s.waiting.map((w) => w.text).join("\n\n");
    const shown = { attachments: s.waiting.flatMap((w) => w.attachments), links: s.waiting.flatMap((w) => w.links) };
    if (!api || (await api.ask(text, { waiting: true }, shown))) return;
    try {
      const fresh = await get(`/api/plan/${encodeURIComponent(id)}`);
      if ((fresh.waiting || []).length) return; // not delivered: the error is shown, and it is sent next time
      s = fresh; // another tab was first
      api.show(s.messages);
      drawHead();
      drawSide();
    } catch {}
  }

  return h(
    "div",
    { class: "plan-page" },
    h("p", { class: "muted" }, h("a", { href: "#/plan" }, "Plan"), " / ", crumb),
    head,
    otherTitle,
    links,
    h(
      "details",
      { class: "task-desc" },
      h("summary", {}, "Task description"),
      h("blockquote", {}, s.description)
    ),
    h("div", { class: "plan-grid" }, h("section", { class: "card plan-chat" }, chat), h("section", { class: "plan-right" }, right))
  );
}

/** A scratch this plan came from: "Checkout ideas: login · pricing", each a link while it is there. */
function sourceEl(x) {
  const open = `#/chat/${x.scratch}`;
  const name = x.available ? h("a", { href: open }, x.title) : h("span", {}, x.title);
  const topic = (t) => (t.available ? h("a", { href: `${open}?topic=${t.id}` }, t.label) : t.label);
  return [name, x.topics.length ? ": " : null, x.topics.map((t, i) => [i ? " · " : "", topic(t)]), x.available ? null : h("span", { class: "muted" }, " (scratch deleted)")];
}
