// The chat pages (project "Ask the agent" and Home): a scratch, its projects, its topics
// (lib/marks.js), and the Recent / Scratchpads list. The server keeps everything: connect/server/scratch.js.

import { get, post, remove, projectUrl, PROJECT_ID } from "./api.js";
import { h, icon, timeAgo, toast } from "./dom.js";
import { chatPanel, renameChat } from "./chatpanel.js";
import { addToDraft, chatDraftKey, clearDraft, draftKey, moveDraft, saveDraft } from "./drafts.js";
import { marksView } from "./marks.js";
import { planCard } from "./plan-card.js";

const DAY_MS = 24 * 3600 * 1000;
const POLL_MS = 1000;
const NARROW = "(max-width: 999px)"; // the panels lie over the chat (styles.css)
const lastKey = (project) => `connect-scratch:${project || "home"}`; // this tab's last scratch there
const LAST = lastKey(PROJECT_ID);
const LIST_OPEN = "connect-scratch-list"; // "1" or "0", per browser
const OUTLINE_OPEN = "connect-scratch-outline";
const KEPT_BY_MARKS = "Kept because it has named marks. Remove them to stop keeping it";

const api = (id, rest = "") => `/api/scratch/${encodeURIComponent(id)}${rest}`;
const stateKey = (id) => (id ? `scratch:${id}` : `scratch:new:${PROJECT_ID || "home"}`);
const newDraftKey = (project, view) => draftKey({ projId: project, view, field: "message" });
const draftOf = (id, view) => (id ? chatDraftKey(id) : newDraftKey(PROJECT_ID, view));

/** "3 days left", "last day" */
function daysLeft(expiresAt) {
  const ms = Date.parse(expiresAt) - Date.now();
  return ms < DAY_MS ? "last day" : `${Math.round(ms / DAY_MS)} days left`;
}

const projectName = (p) => (p.available ? p.name : `${p.name} (not found)`);

/**
 * A chat page. view: "chat" (#/chat) or "ask" (Home, #/ask). id: the scratch to open; without
 * one, this tab's last, or an empty chat. ?ask=<text> starts a new one with that text,
 * ?topic=<id> opens one at that topic.
 * texts: { title, intro, placeholder, suggestions }
 */
export async function scratchPage({ view, id, query, texts }) {
  const base = `#/${view}`;
  const prefill = id ? "" : query.get("ask") || "";
  const wanted = id || (prefill ? null : sessionStorage.getItem(LAST));
  const projects = await get("/api/projects");
  let data = null; // the open scratch; null until the first message or upload
  let gone = false;
  if (wanted) {
    try {
      data = await get(api(wanted));
    } catch (e) {
      if (e.status !== 404) throw e;
      gone = !!id;
      if (sessionStorage.getItem(LAST) === wanted) sessionStorage.removeItem(LAST);
    }
  }
  const setUrl = (hash) => history.replaceState(null, "", hash); // doesn't render the page again
  if (data) {
    sessionStorage.setItem(LAST, data.id);
    if (!id && location.hash === base) setUrl(`${base}/${data.id}`);
  }

  // --- The chat ---

  let creating = null;
  /** The scratch is made by the first message or upload. */
  function ensure(text) {
    if (data) return null;
    if (!creating) {
      creating = (async () => {
        const made = await post("/api/scratch", { text });
        data = await get(api(made.id));
        renameChat(stateKey(null), stateKey(data.id));
        moveDraft(draftOf(null, view), draftOf(data.id));
        if (root.isConnected) {
          sessionStorage.setItem(LAST, data.id);
          setUrl(`${base}/${data.id}`);
        }
        draw();
      })().finally(() => (creating = null));
    }
    return creating;
  }

  /** Show a changed scratch (without its messages). */
  function apply(fresh) {
    data = { ...data, ...fresh };
    draw();
    panel.redraw();
    drawOutline();
    showOutline();
    drawList();
  }

  /** Change the marks, summaries or linked plans. Throws when refused. */
  const changeMarks = async (method, path, body) => apply(await (method === "DELETE" ? remove(api(data.id, path)) : post(api(data.id, path), body || {})));

  /** The same for a control on the page: false when refused, with the reason shown. */
  const call = (...args) => changeMarks(...args).then(
    () => true,
    (e) => (toast(e.message), false)
  );

  const marks = marksView({ data: () => data, call, plan: (label) => plans.run(label).catch((e) => toast(e.message)), root: () => root });
  const plans = planCard({ data: () => data, api: (rest) => api(data.id, rest), apply, change: changeMarks, busy: () => panel.busy() || data.busy, projects, root: () => root });
  function drawOutline() {
    marks.drawOutline();
    plans.drawPlans();
  }

  const commands = [
    {
      name: "mark",
      icon: "mark",
      description: "Name what was said since the last mark, or skip it",
      hint: "label, or ↵ to skip",
      async run(label) {
        if (!data) throw new Error("Nothing new to mark.");
        await changeMarks("POST", "/marks", { label });
        toast(label ? `Marked: ${label}` : "Skipped the messages above");
      },
    },
    {
      name: "plan",
      icon: "plan",
      description: "Turn topics of this chat into a plan, or update one with @",
      get hint() {
        return plans.hint();
      },
      run: (arg) => plans.run(arg),
    },
    {
      name: "project",
      icon: "projects",
      description: "Go on in another project, in this chat",
      hint: "choose a project",
      async options(text) {
        const attached = data ? data.projects.map((p) => p.id) : [];
        const q = text.toLowerCase();
        return projects
          .filter((p) => p.available && p.id !== PROJECT_ID && (p.name.toLowerCase().includes(q) || p.id.includes(q)))
          .sort((a, b) => attached.includes(b.id) - attached.includes(a.id))
          .map((p) => ({ icon: "projects", content: [h("span", { class: "mention-title" }, p.name), h("span", { class: "muted" }, attached.includes(p.id) ? "attached" : p.id)], value: `@project:${p.id}` }));
      },
      async run(arg, rest) {
        const text = arg.replace(/^@?(project:)?/, "").replace(/\/$/, "").toLowerCase();
        const named = projects.filter((p) => p.available && (p.id === text || p.name.toLowerCase() === text));
        if (named.length !== 1) throw new Error("Choose a project from the list.");
        if (named[0].id === PROJECT_ID) throw new Error(`You are already in ${named[0].name}.`);
        refuseLeaving();
        const { id: next } = named[0];
        if (rest.trim()) {
          // The page is left: the text has to be saved first. An empty chat is another one over there
          if (!(data ? saveDraft(draftOf(data.id), rest) : addToDraft(newDraftKey(next, "chat"), rest))) throw new Error("Your text can't be saved to take it along, so you are still here.");
          if (!data) sessionStorage.removeItem(lastKey(next)); // open the empty chat, not the last one
        }
        location.href = projectUrl(next, data ? `#/chat/${data.id}` : "#/chat");
        return !data; // taken along
      },
    },
  ];

  /** Opening another project's page would stop the answer. */
  function refuseLeaving() {
    if (panel.busy() || (data && data.busy)) throw new Error("The agent is still answering. Switch the project when it is done.");
  }
  // The switcher at the top of the page (app.js) asks first
  window.addEventListener("connect-switch-project", function ask(e) {
    if (!root.isConnected) return window.removeEventListener("connect-switch-project", ask);
    try {
      refuseLeaving();
    } catch (err) {
      e.preventDefault();
      toast(err.message);
    }
  });

  let panel = null;
  const chat = chatPanel({
    commands,
    decorate: (m, el) => marks.decorate(m, el),
    onOpen() {
      const topic = data && query.get("topic");
      if (topic) marks.jumpToTopic(topic);
      return !!topic;
    },
    prepare: ensure,
    endpoint: () => api(data.id, "/message"),
    attachments: () => (data ? api(data.id, "/attachments") : null), // null: no files yet
    mentions: PROJECT_ID ? "/api/mentions" : "/api/tool/mentions",
    // After /plan, @ means a plan; those of the attached projects come first
    mentionParams(command) {
      const attached = [PROJECT_ID, ...(data ? data.projects.map((p) => p.id) : [])].filter(Boolean).join(",");
      return command === "plan" ? `only=plans&first=${attached}` : `attached=${attached}${data ? `&self=${data.id}` : ""}`;
    },
    sessionKey: stateKey(data && data.id),
    draftKey: () => draftOf(data && data.id, view),
    history: data ? data.messages : [],
    linkBase: (m) => (projects.find((p) => p.id === m.project && p.available) || { projectRoot: null }).projectRoot,
    prefill,
    onReady: (x) => (panel = x),
    onDone: refresh,
    ...texts,
  });

  /** After a turn: projects, cost and days left may have changed. A stopped answer is saved a moment later. */
  async function refresh() {
    if (!data) return;
    try {
      data = await get(api(data.id));
    } catch {
      return; // the server is away: the banner says so
    }
    draw();
    drawList();
    drawOutline();
    if (panel.busy()) return;
    if (data.busy) follow();
    else panel.show(data.messages);
  }

  /** The agent is working for another tab, or is just being stopped: show the answer once it is saved. */
  let following = false;
  async function follow() {
    if (following) return;
    following = true;
    draw();
    await new Promise((r) => setTimeout(r, POLL_MS));
    following = false;
    if (root.isConnected) await refresh();
  }

  /** A summary asked for before this page was opened: show it when it is written. */
  async function followSummary() {
    await new Promise((r) => setTimeout(r, 2 * POLL_MS));
    if (!root.isConnected) return;
    try {
      const { marks: fresh, costUsd } = await get(api(data.id));
      data = { ...data, marks: fresh, costUsd };
    } catch {
      return;
    }
    draw();
    marks.drawOutline();
    if (data.marks.topics.some((t) => t.summarising)) followSummary();
  }

  // --- Header and the row below the chat ---

  const chips = h("div", { class: "scratch-projects" });
  const status = h("span", { class: "muted small", role: "status" });

  async function detach(p) {
    try {
      data = { ...data, ...(await remove(api(data.id, `/projects/${encodeURIComponent(p.id)}`))) };
      draw();
      drawList();
    } catch (e) {
      toast(e.message);
    }
  }

  function draw() {
    const attached = data ? data.projects : projects.filter((p) => p.id === PROJECT_ID);
    chips.replaceChildren(
      ...attached.map((p) => {
        const current = !data || p.id === data.currentProject;
        return h(
          "span",
          { class: "chip", title: !p.available ? "This project was moved or deleted" : current ? "Current project: the agent can read its workitems, docs and code" : "The agent can read its workitems and docs" },
          icon("projects", { size: 14 }),
          h("span", { class: "chip-name" }, projectName(p)),
          current && p.available ? null : h("button", { class: "chip-remove", type: "button", "aria-label": `Remove ${p.name} from this chat`, title: "Remove from this chat", onclick: () => detach(p) }, icon("close", { size: 12 }))
        );
      }),
      ...(PROJECT_ID || attached.length ? [] : [h("span", { class: "muted small" }, "General chat. Mention a project with @ to let the agent read its workitems and docs.")])
    );
    const parts = !data
      ? ["Saved from the first message on"]
      : [
          data.busy && !panel.busy() ? "The agent is still working on the last message…" : null,
          data.expiresAt ? `Recent, ${daysLeft(data.expiresAt)}` : "Scratchpad, kept until you delete it",
          data.costUsd ? `$${data.costUsd.toFixed(2)}` : null,
        ];
    status.textContent = parts.filter(Boolean).join(" · ");
  }

  function newChat() {
    sessionStorage.removeItem(LAST);
    if (location.hash === base) panel.focus();
    else location.hash = base;
  }

  // --- Recent and Scratchpads ---

  let entries = null;
  let renaming = null; // id
  const groups = h("div", { class: "scratch-groups" });
  const filter = h("input", { type: "search", placeholder: "Filter by title or topic…", "aria-label": "Filter chats by title or topic", oninput: () => showList() });
  const listPanel = sidePanel({ id: "scratch-list", label: "Recent chats and scratchpads", iconName: "list", key: LIST_OPEN, content: [filter, groups], focus: () => filter, onOpen: () => drawList() });
  const outlinePanel = sidePanel({ id: "scratch-outline", label: "Topics and plans of this chat", iconName: "mark", key: OUTLINE_OPEN, content: [h("h2", {}, "Topics"), marks.outline, plans.plansEl], focus: () => marks.outline.querySelector("button"), onOpen: drawOutline });
  const side = h("div", { class: "scratch-side" }, outlinePanel.el, listPanel.el);

  /** A panel beside the chat with its button below the chat. The user's choice is remembered. */
  function sidePanel({ id, label, iconName, key, content, focus, onOpen }) {
    const el = h("aside", { class: "scratch-panel", id, "aria-label": label, hidden: true }, content);
    const btn = h("button", { class: "icon-btn", type: "button", "aria-controls": id, "aria-expanded": "false", "aria-label": label, title: label, onclick: () => toggle(el.hidden, true) }, icon(iconName, { size: 18 }));
    function toggle(open, byUser) {
      el.hidden = !open;
      btn.setAttribute("aria-expanded", String(open));
      if (open) onOpen();
      if (!byUser) return;
      localStorage.setItem(key, open ? "1" : "0");
      if (open && matchMedia(NARROW).matches) [listPanel, outlinePanel].forEach((p) => p.el !== el && p.toggle(false)); // one at a time over the chat
      ((open && focus()) || btn).focus();
    }
    for (const x of [el, btn]) {
      x.addEventListener("keydown", (e) => {
        if (e.key !== "Escape" || el.hidden) return;
        e.stopPropagation();
        toggle(false, true);
      });
    }
    return { el, btn, toggle };
  }

  /** The outline opens by itself once there is something in it, unless the user closed it. */
  function showOutline() {
    const some = !!data && (data.marks.sections.length > 0 || data.plans.length > 0);
    if (some && outlinePanel.el.hidden && localStorage.getItem(OUTLINE_OPEN) !== "0" && !matchMedia(NARROW).matches) outlinePanel.toggle(true);
  }

  async function drawList() {
    if (listPanel.el.hidden) return;
    try {
      entries = await get("/api/scratch"); // on a project page: the ones it is attached to
    } catch (e) {
      groups.replaceChildren(h("p", { class: "error" }, e.message));
      return;
    }
    if (!renaming) showList();
  }

  function showList() {
    const q = filter.value.trim().toLowerCase();
    const has = (text) => (text || "").toLowerCase().includes(q);
    const found = (entries || []).filter((s) => has(s.title) || s.topics.some((t) => has(t.label)));
    const group = (title, items, empty) =>
      h("section", { "aria-label": title }, h("h2", {}, title), items.length ? h("ul", {}, items.map(entry)) : h("p", { class: "muted small" }, q ? "No match" : empty));
    groups.replaceChildren(
      group("Recent", found.filter((s) => s.expiresAt), "Chats are kept for 7 days after their last message."),
      group("Scratchpads", found.filter((s) => !s.expiresAt), "Keep a chat to store it here until you delete it.")
    );
  }

  /** Home opens a scratch in its last current project; a project's page opens it there. */
  function hrefOf(s) {
    if (PROJECT_ID) return `#/chat/${s.id}`;
    const p = s.projects.find((x) => x.id === s.currentProject && x.available);
    return p ? projectUrl(p.id, `#/chat/${s.id}`) : `#/ask/${s.id}`;
  }

  async function change(s, body) {
    try {
      const fresh = await post(api(s.id), body);
      if (data && data.id === s.id) data = { ...data, ...fresh };
      draw();
      await drawList();
      return true;
    } catch (e) {
      toast(e.message);
      return false;
    }
  }

  async function drop(s) {
    const kept = s.plans.filter((p) => p.state !== "discarded").map((p) => `"${p.title}"`);
    const note = kept.length ? `\n\nLinked plans stay, with their summary and their copy of the messages: ${kept.join(", ")}.` : "";
    if (!confirm(`Delete the chat "${s.title}" with its files? This can't be undone.${note}`)) return;
    try {
      await remove(api(s.id));
    } catch (e) {
      if (e.status !== 404) return toast(e.message);
    }
    clearDraft(draftOf(s.id));
    if (data && data.id === s.id) return newChat();
    await drawList();
    filter.focus(); // the button is gone
  }

  function entry(s) {
    if (renaming === s.id) return renameForm(s);
    const open = !!data && data.id === s.id;
    const where = PROJECT_ID ? null : s.projects.map(projectName).join(", ") || "General";
    const action = (name, label, onclick, act) =>
      h("button", { class: "icon-btn", type: "button", title: label, "aria-label": `${label}: ${s.title}`, "data-act": act, onclick }, icon(name, { size: 15 }));
    return h(
      "li",
      { class: open ? "open" : null, "data-id": s.id },
      h(
        "a",
        { href: hrefOf(s), "aria-current": open ? "true" : null, title: s.title },
        h("span", { class: "scratch-title" }, s.title),
        h("span", { class: "muted small" }, [timeAgo(s.updatedAt), s.expiresAt ? daysLeft(s.expiresAt) : null, where].filter(Boolean).join(" · "))
      ),
      h(
        "span",
        { class: "scratch-actions" },
        action("edit", "Rename", () => startRename(s), "rename"),
        keepButton(s, action),
        action("trash", "Delete", () => drop(s), "delete")
      ),
      s.topics.length ? h("span", { class: "scratch-topics" }, s.topics.map((t) => h("a", { class: "tag", href: `${hrefOf(s)}?topic=${t.id}`, title: `Open at ${t.label}` }, t.label))) : null
    );
  }

  function keepButton(s, action) {
    if (s.expiresAt) return action("pin", "Keep", () => keep(s, true), "keep");
    if (!s.topics.length) return action("unpin", "Stop keeping", () => keep(s, false), "keep");
    const btn = action("pin", KEPT_BY_MARKS, () => toast(`${KEPT_BY_MARKS}.`), "keep");
    btn.setAttribute("aria-disabled", "true");
    return btn;
  }

  /** An entry is drawn again after a change: keep the focus on the same button. */
  const focusOn = (id, act) => {
    const btn = groups.querySelector(`[data-id="${id}"] [data-act="${act}"]`);
    if (btn) btn.focus();
  };
  const keep = async (s, on) => (await change(s, { keep: on })) && focusOn(s.id, "keep");

  function startRename(s) {
    renaming = s.id;
    showList();
    const input = groups.querySelector("form input");
    input.focus();
    input.select();
  }

  function renameForm(s) {
    const input = h("input", { type: "text", value: s.title, maxlength: "120", "aria-label": "New title" });
    const close = () => {
      renaming = null;
      showList();
      focusOn(s.id, "rename");
    };
    input.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      e.stopPropagation(); // only the renaming, not the list
      close();
    });
    const save = async (e) => {
      e.preventDefault();
      if (input.value.trim() && input.value !== s.title) await change(s, { title: input.value });
      close();
    };
    return h("li", { "data-id": s.id }, h("form", { onsubmit: save }, input, h("button", { class: "btn small", type: "submit" }, "Save")));
  }

  // --- The page ---

  const root = h(
    "div",
    { class: "scratch" },
    h("div", { class: "page-head" }, h("h1", {}, texts.title), h("span", { class: "spacer" }), h("button", { class: "btn", type: "button", onclick: newChat }, "New chat")),
    gone ? h("p", { class: "error", role: "alert" }, "This chat no longer exists: it was deleted, or its 7 days were over. You can start a new one here.") : null,
    chips,
    plans.parentEl,
    h("div", { class: "scratch-body" }, chat, side),
    h("div", { class: "scratch-foot" }, listPanel.btn, outlinePanel.btn, status)
  );

  draw();
  plans.drawPlans();
  if (localStorage.getItem(LIST_OPEN) === "1" && !matchMedia(NARROW).matches) listPanel.toggle(true);
  showOutline();
  if (data && data.marks.topics.some((t) => t.summarising)) followSummary();
  if (data && data.busy && !panel.busy()) follow();
  return root;
}
