// /plan in a scratch: choose topics, edit and approve their summary, and start a new plan or
// update a linked one. Nothing is created before the main button is pressed. The rules are
// the server's: connect/server/scratch-plan.js.

import { get, post, projectUrl, PROJECT_ID } from "./api.js";
import { h, icon, toast } from "./dom.js";
import { clearDraft, draftKey, readDraft, saveDraft } from "./drafts.js";
import { parseMentions } from "./mentions.js";
import { parsePlanArg } from "./command-text.js";

const plural = (n, what) => `${n} ${what}${n === 1 ? "" : "s"}`;
const pad = (n) => String(n).padStart(3, "0");
const NEW = "new";
const REST = "rest"; // the messages without a topic, where a topic id is expected
const refOf = (p) => `${p.project.id}/${p.id}`;

/** A plan's address, in this tab's project or another one's. */
export const planHref = (project, id) => (project === PROJECT_ID ? `#/plan/${id}` : projectUrl(project, `#/plan/${id}`));

/**
 * @param {{ data: () => object | null, api: (rest: string) => string, apply: (fresh: object) => void,
 *           change: (method: string, path: string, body?: object) => Promise<void>, busy: () => boolean,
 *           projects: object[], root: () => HTMLElement }} page
 *   data: the open scratch; api: a route of it; apply: show what the server answered; change:
 *   both together, throws when refused; root: the page, which the card is put in
 */
export function planCard({ data, api, apply, change, busy, projects, root }) {
  /** The topics, and what isn't marked yet like one more. */
  function allTopics() {
    const { topics, open } = data().marks;
    return [...topics, ...(open.count ? [{ id: REST, label: "Not marked yet", count: open.count }] : [])];
  }
  const openPlans = () => (data() ? data().plans.filter((p) => p.state === "open") : []); // last used first
  const parents = () => openPlans().filter((p) => p.parent);
  /** Opened from a plan with /scratch: everything can go back, marked or not. */
  const branched = () => data().plans.some((p) => p.opened);

  // --- /plan ---

  /** What Enter does after /plan. */
  function hint() {
    const [last, ...others] = parents();
    return last ? `↵ back to “${last.title}”${others.length ? " or another plan" : ""}` : "pick marks, or type a label";
  }

  /** What /plan alone takes to a plan: topic ids, or null when the user has to choose. */
  function newFor(plan) {
    const all = allTopics();
    const info = (t) => plan.topics.find((x) => x.id === t.id) || { has: 0, fresh: t.count };
    if (plan.opened) {
      const fresh = all.filter((t) => info(t).fresh);
      return (fresh.length ? fresh : all).map((t) => t.id);
    }
    const received = all.filter((t) => t.id !== REST && info(t).has).map((t) => t.id);
    return received.length ? received : null;
  }

  async function run(arg) {
    if (!data()) throw new Error("Nothing to plan yet.");
    if (busy()) throw new Error("The agent is still answering. Try again when it is done.");
    const { labels, plan, error } = parsePlanArg(arg, parseMentions);
    if (error) throw new Error(error);
    let goesTo = NEW;
    if (plan) {
      const project = plan.project || PROJECT_ID;
      if (!project) throw new Error("Choose a plan from the @ list.");
      await change("POST", "/plans/link", { project, id: plan.id });
      goesTo = `${project}/${plan.id}`;
    } else if (parents().length) goesTo = refOf(parents()[0]);
    const { topics, open } = data().marks;
    if (!topics.length && !open.count) {
      if (!data().marks.sections.length) throw new Error("Nothing to take to a plan yet.");
      if (plan) return toast("Linked. There is nothing to send: everything is skipped.");
      throw new Error("There is nothing to plan: everything is skipped.");
    }
    const byLabel = (l) => topics.find((t) => t.label.toLowerCase() === l.toLowerCase());
    const unknown = labels.filter((l) => !byLabel(l));
    let chosen = labels.map(byLabel).filter(Boolean).map((t) => t.id);
    let step = labels.length && !unknown.length ? "summary" : "topics";
    if (!labels.length) {
      const target = openPlans().find((p) => refOf(p) === goesTo);
      const own = target ? newFor(target) : branched() ? allTopics().map((t) => t.id) : null;
      if (own) [chosen, step] = [own, "summary"];
    }
    openCard({ goesTo, chosen, unknown, step });
  }

  // --- The card ---

  function openCard({ goesTo, chosen, unknown, step }) {
    let topics = new Set(chosen); // ids
    let choice = goesTo;
    let sending = false;
    const entries = new Map(); // key → what was written for these topics and this choice
    const title = h("h2", { id: "plan-card-title", tabindex: "-1" });
    const body = h("div", { class: "dialog-body" });
    const error = h("p", { class: "error", role: "alert" });
    const card = h(
      "dialog",
      { class: "plan-card", "aria-labelledby": "plan-card-title" },
      h("div", { class: "dialog-head" }, title, h("button", { class: "icon-btn", type: "button", "aria-label": "Close", onclick: () => card.close() }, icon("close", { size: 16 }))),
      body
    );
    card.addEventListener("close", () => {
      card.remove();
      const input = root().querySelector(".composer textarea");
      if (input) input.focus();
    });
    root().append(card);
    card.showModal();

    const topicList = () => allTopics().filter((t) => topics.has(t.id));
    const target = () => openPlans().find((p) => refOf(p) === choice) || null;
    /** How many messages of a topic the choice would get. */
    const countFor = (t, plan) => (plan ? (plan.topics.find((x) => x.id === t.id) || { fresh: t.count }).fresh : t.count);
    const say = (message) => (error.textContent = message || "");

    function show(next, heading, ...content) {
      step = next;
      title.textContent = heading;
      body.replaceChildren(...content.flat().filter(Boolean));
    }

    // Step 1: the topics

    function showTopics() {
      const { topics: all, open } = data().marks;
      const plan = target();
      const boxes = all.map((t) => {
        const input = h("input", { type: "checkbox", value: t.id, checked: topics.has(t.id) });
        const n = countFor(t, plan);
        return { input, row: h("label", { class: "plan-pick" }, input, h("span", {}, t.label), h("span", { class: "muted small" }, plan ? (n ? `${n} new` : "nothing new") : plural(n, "message"))) };
      });
      const openBox = h("input", { type: "checkbox", id: "plan-open", checked: !all.length || topics.has(REST) });
      const name = h("input", { type: "text", maxlength: "60", placeholder: branched() ? "Name (optional)" : "Name it, e.g. login", "aria-label": "Name of the part that isn't marked yet", value: unknown.length === 1 ? unknown[0] : null });
      const next = h("button", { class: "btn primary", type: "submit" }, "Continue");
      const sync = () => (next.disabled = !boxes.some((b) => b.input.checked) && !(openBox.checked && (branched() || name.value.trim())));
      name.addEventListener("input", () => {
        openBox.checked = !!name.value.trim() || (branched() && openBox.checked);
        sync();
      });
      openBox.addEventListener("change", () => openBox.checked && name.focus());

      const form = h(
        "form",
        {
          onchange: sync,
          onsubmit: async (e) => {
            e.preventDefault();
            topics = new Set(boxes.filter((b) => b.input.checked).map((b) => b.input.value));
            if (openBox.checked && open.count) {
              const label = name.value.trim();
              if (!label && !branched()) return name.focus();
              try {
                if (label) await change("POST", "/marks", { label });
              } catch (ex) {
                return say(ex.message);
              }
              topics.add(label ? data().marks.topics.find((t) => t.label.toLowerCase() === label.toLowerCase()).id : REST);
            }
            unknown = [];
            showSummary();
          },
        },
        unknown.length ? h("p", { role: "status" }, `No topic is called ${unknown.map((l) => `“${l}”`).join(", ")}. Choose from these:`) : h("p", { class: "muted" }, all.length ? "Choose one or more topics. Skipped parts stay out." : "Give this part a name to plan from it."),
        h("fieldset", {}, h("legend", { class: "sr-only" }, "Topics"), boxes.map((b) => b.row), open.count ? h("div", { class: "plan-pick" }, openBox, h("label", { for: "plan-open" }, data().marks.sections.length ? "Not marked yet" : "This chat"), h("span", { class: "muted small" }, plan && branched() ? `${countFor({ id: REST, count: open.count }, plan)} new` : plural(open.count, "message")), name) : null),
        error,
        h("div", { class: "toolbar" }, next)
      );
      say("");
      show("topics", plan ? `For “${plan.title}”` : "Plan from this chat", form);
      sync();
      (all.length ? boxes[0].input : name).focus();
    }

    // Step 2: the summary

    const keyOf = () => draftKey({ projId: "scratch", view: "plan-card", field: choice, session: `${data().id}:${[...topics].sort().join("+")}` });
    /** What the text has to cover now. Another value than when it was written: the chat went on, or its marks changed. */
    const stampOf = (plan) => topicList().map((t) => `${t.id}:${countFor(t, plan)}`).join(",");
    const keep = (key, entry) => {
      const { writing, ...saved } = entry;
      saveDraft(key, JSON.stringify(saved));
    };

    /** The entry for this choice: from this card, from before a reload, or a new one being written. */
    function entryOf() {
      const key = keyOf();
      if (entries.has(key)) return entries.get(key);
      const saved = readDraft(key);
      let entry = null;
      try {
        entry = saved && JSON.parse(saved.text);
      } catch {}
      if (entry) {
        entries.set(key, entry);
        entry.restored = true;
        return entry;
      }
      return write();
    }

    function write() {
      const key = keyOf();
      const plan = target();
      const old = entries.get(key) || {};
      const entry = { title: old.title || "", project: old.project, leaveOut: old.leaveOut || [], text: "", parts: [], files: [], links: [], edited: false, stamp: stampOf(plan), writing: true };
      entries.set(key, entry);
      if (plan && !topicList().some((t) => countFor(t, plan))) {
        entry.writing = false; // nothing new: no agent call
        return entry;
      }
      post(api("/plan-text"), { topics: [...topics], plan: plan && { project: plan.project.id, id: plan.id } })
        .then(
          (r) => Object.assign(entry, r, { text: r.parts.map((p) => `## ${p.label}\n\n${p.text}`.trim()).join("\n\n") }),
          (e) => (entry.failed = e.message)
        )
        .then(async () => {
          entry.writing = false;
          if (entry.parts.length) keep(key, entry);
          await reload(); // the topics' own summaries and the cost
          if (card.open && step === "summary" && entries.get(key) === entry && keyOf() === key) drawText();
        });
      return entry;
    }

    async function reload() {
      try {
        const { messages, ...fresh } = await get(api(""));
        apply(fresh);
      } catch {} // the server is away: the banner says so
    }

    const lower = h("div", {}); // what depends on the choice
    const where = h("fieldset", { class: "plan-where" });

    function showSummary() {
      if (!target()) choice = NEW;
      const names = topicList().map((t) => t.label).join(" · ");
      show(
        "summary",
        "Plan from this chat",
        h("p", {}, h("span", { class: "muted" }, "Topics: "), h("strong", {}, names), " ", h("button", { class: "btn small", type: "button", onclick: showTopics }, "Change")),
        where,
        lower
      );
      drawWhere();
      drawText();
      title.focus();
    }

    function drawWhere() {
      const option = (value, ...text) =>
        h("label", { class: "plan-pick" }, h("input", { type: "radio", name: "plan-goes-to", value, checked: value === choice, onchange: () => ((choice = value), say(""), drawText()) }), text);
      const news = (p) => topicList().reduce((n, t) => n + countFor(t, p), 0);
      const started = openPlans().filter((p) => !p.parent);
      // A parent that is closed can't be chosen, but the user should see what became of it
      const closed = data().plans.filter((p) => p.parent && p.state !== "open");
      where.replaceChildren(
        h("legend", {}, "Goes to"),
        ...[...parents(), ...started].map((p) => option(refOf(p), h("span", {}, p.title), h("span", { class: "muted small" }, [p.project.id === PROJECT_ID ? null : p.project.name, news(p) ? plural(news(p), "new message") : "up to date"].filter(Boolean).join(" · ")))),
        option(NEW, h("span", {}, "New plan")),
        ...closed.map((p) => h("p", { class: "muted small plan-closed" }, `“${p.title}” `, p.state === "confirmed" ? `was confirmed as ${p.wis.map((id) => `WI#${pad(id)}`).join(", ")}` : p.state === "discarded" ? "was discarded" : "can't be reached: its project was not found"))
      );
    }

    /** Topics with something new for the chosen plan that are not taken along: tick to add. */
    function othersEl(plan) {
      const others = plan ? allTopics().filter((t) => !topics.has(t.id) && countFor(t, plan) && (t.id !== REST || branched())) : [];
      if (!others.length) return null;
      return h(
        "fieldset",
        { class: "plan-others" },
        h("legend", {}, "Also new, not included"),
        others.map((t) => h("label", { class: "plan-pick" }, h("input", { type: "checkbox", onchange: () => (topics.add(t.id), showSummary()) }), h("span", {}, t.label), h("span", { class: "muted small" }, `${countFor(t, plan)} new`)))
      );
    }

    /** The project a new plan starts with: the page's, the chat's current one, or its only one. */
    function firstProject() {
      const attached = data().projects.filter((p) => p.available).map((p) => p.id);
      const current = PROJECT_ID || data().currentProject;
      return attached.includes(current) || current === PROJECT_ID ? current : attached.length === 1 ? attached[0] : null;
    }

    function drawText() {
      const key = keyOf();
      const entry = entryOf();
      const plan = target();
      const save = () => keep(key, entry);
      const nothing = !entry.writing && !entry.failed && !entry.parts.length;
      if (!plan && entry.project === undefined) entry.project = firstProject();

      const text = h("textarea", { rows: 12, "aria-label": "Summary", disabled: entry.writing, "aria-busy": entry.writing ? "true" : null, placeholder: entry.writing ? "Writing the summary…" : "What should the plan know?" });
      text.value = entry.text;
      const go = h("button", { class: "btn primary", type: "submit" }, plan ? `Update “${plan.title}”` : "Start plan");
      const sync = () => (go.disabled = sending || entry.writing || !entry.parts.length || !entry.text.trim() || (!plan && !entry.project));
      text.addEventListener("input", () => {
        entry.text = text.value;
        entry.edited = true;
        save();
        sync();
      });

      const again = (label) =>
        h("button", { class: "btn small", type: "button", onclick: () => {
          if (entry.edited && !confirm("Replace the text you edited?")) return;
          write();
          drawText();
        } }, label);
      const errors = [entry.failed, ...entry.parts.map((p) => p.error && `${p.label}: ${p.error}`)].filter(Boolean);
      const status = entry.writing
        ? h("p", { class: "muted small", role: "status" }, "Writing the summary… You can close this and come back.")
        : errors.length
          ? h("div", { class: "error", role: "alert" }, h("p", {}, "The agent could not write all of it. ", entry.parts.length ? "Try again, or write it yourself." : "", " ", again("Try again")), h("ul", {}, errors.map((e) => h("li", {}, e))))
          : entry.stamp !== stampOf(plan)
            ? h("p", { role: "status" }, "The chat has changed since this was written. ", again("Write it again"))
            : entry.restored && entry.edited
              ? h("p", { class: "muted small", role: "status" }, "Your edited text from before. ", again("Write it again"))
              : null;

      const extra = (id, name) => {
        const box = h("input", { type: "checkbox", checked: !entry.leaveOut.includes(id), onchange: () => {
          entry.leaveOut = entry.leaveOut.filter((x) => x !== id).concat(box.checked ? [] : [id]);
          save();
        } });
        return h("label", { class: "plan-pick" }, box, h("span", {}, name));
      };
      const extras = [...entry.files.map((f) => extra(f.id, f.name)), ...entry.links.map((l) => extra(l, l))];

      const titleInput = h("input", { type: "text", maxlength: "120", placeholder: "Title (optional: otherwise taken from the draft)", "aria-label": "Title of the plan", value: entry.title, oninput: () => ((entry.title = titleInput.value), save()) });
      const project = h(
        "select",
        { "aria-label": "Project of the plan", onchange: () => ((entry.project = project.value || null), save(), sync()) },
        h("option", { value: "" }, "Choose a project…"),
        projects.filter((p) => p.available).map((p) => h("option", { value: p.id, selected: p.id === entry.project }, p.name))
      );

      const form = h(
        "form",
        {
          onsubmit: async (e) => {
            e.preventDefault();
            sending = true;
            say("");
            sync();
            try {
              await send(key, entry, plan);
            } catch (ex) {
              await reload(); // the plan may be closed now
              const closed = plan && !target();
              if (closed) showSummary();
              say(ex.message);
            } finally {
              sending = false;
              sync();
            }
          },
        },
        plan ? null : h("div", { class: "plan-new-fields" }, titleInput, h("label", {}, h("span", { class: "muted" }, "Project "), project)),
        nothing ? h("p", { role: "status" }, "This plan already has everything in these topics.") : [status, text],
        othersEl(plan),
        extras.length ? h("fieldset", {}, h("legend", {}, "Files and links to take along"), h("p", { class: "muted small" }, "They can end up in the workitem, which others may see."), extras) : null,
        error,
        h("div", { class: "toolbar" }, nothing ? null : go, h("span", { class: "muted small" }, plan ? "The plan opens, and its agent gets this text." : "Nothing is created before you press Start plan."))
      );
      lower.replaceChildren(form);
      sync();
    }

    async function send(key, entry, plan) {
      const r = await post(api("/plans"), {
        text: entry.text,
        title: entry.title,
        topics: entry.parts.map((p) => ({ id: p.topic, covers: p.covers })),
        leaveOut: entry.leaveOut,
        ...(plan ? { plan: { project: plan.project.id, id: plan.id } } : { project: entry.project }),
      });
      const { plan: made, ...fresh } = r;
      clearDraft(key);
      apply(fresh);
      const href = planHref(made.project, made.id);
      if (plan) {
        card.close();
        location.href = href;
        return;
      }
      const link = h("a", { class: "btn primary", href, onclick: () => card.close() }, "Open it");
      show(
        "started",
        "Plan started",
        h("p", { role: "status" }, "The plan has your summary. Its agent starts when you open it."),
        h(
          "div",
          { class: "toolbar" },
          link,
          h("button", { class: "btn", type: "button", onclick: () => {
            entry.title = "";
            choice = NEW;
            showSummary(); // the same text, for one more plan
          } }, "Start another plan"),
          h("button", { class: "btn", type: "button", onclick: () => card.close() }, "Done")
        )
      );
      link.focus();
    }

    if (step === "summary") showSummary();
    else showTopics();
  }

  // --- The plan this chat was opened from, at its top ---

  const parentEl = h("div", {});
  let briefOpen = false;
  function drawParent() {
    const all = data() ? data().plans.filter((p) => p.parent && (p.opened || p.state === "open")) : [];
    if (!all.length) return parentEl.replaceChildren();
    const name = (p) => (p.state === "open" || p.state === "confirmed" ? h("a", { href: planHref(p.project.id, p.id) }, p.title) : `${p.title} (${p.state === "discarded" ? "discarded" : "project not found"})`);
    const from = all.filter((p) => p.opened);
    const linked = all.filter((p) => !p.opened);
    const briefs = from.filter((p) => p.brief).map((p) => p.brief);
    const list = (plans) => plans.map((p, i) => [i ? ", " : "", name(p)]);
    parentEl.replaceChildren(
      h(
        "div",
        { class: "card scratch-parent" },
        h(
          "div",
          { class: "scratch-parent-text" },
          h("p", {}, from.length ? ["From plan ", list(from)] : null, from.length && linked.length ? " · " : null, linked.length ? ["Linked to plan ", list(linked)] : null),
          h("p", { class: "muted small" }, "The agent can read its drafts, conversation and attachments, and can't change them."),
          briefs.length
            ? h("details", { open: briefOpen, ontoggle: (e) => (briefOpen = e.target.open) }, h("summary", {}, "Carried over: its description and latest messages"), h("pre", {}, briefs.join("\n\n")))
            : null
        ),
        parents().length ? h("button", { class: "btn", type: "button", title: `/plan: ${hint()}`, onclick: () => run("").catch((e) => toast(e.message)) }, "Back to plan") : null
      )
    );
  }

  // --- The linked plans, below the outline ---

  const plansEl = h("div", {});
  function drawPlans() {
    drawParent();
    const plans = data() ? data().plans : [];
    const state = (p) => {
      if (p.state === "confirmed") return ["Confirmed", p.wis.map((id) => [" ", h("a", { href: p.project.id === PROJECT_ID ? `#/wi/${id}` : projectUrl(p.project.id, `#/wi/${id}`) }, `WI#${pad(id)}`)])];
      return { open: "Open", discarded: "Discarded", unavailable: "Project not found" }[p.state];
    };
    const row = (p) =>
      h(
        "li",
        {},
        h(
          "span",
          { class: "topic-head" },
          p.state === "open" || p.state === "confirmed" ? h("a", { class: "plan-link", href: planHref(p.project.id, p.id) }, p.title) : h("span", { class: "plan-link muted" }, p.title),
          h("button", { class: "icon-btn", type: "button", title: "Remove the link (the plan stays as it is)", "aria-label": `Remove the link to ${p.title}`, onclick: async () => {
            try {
              await change("DELETE", `/plans/${encodeURIComponent(p.project.id)}/${p.id}`);
              (plansEl.querySelector("button") || root().querySelector("textarea")).focus();
            } catch (e) {
              toast(e.message);
            }
          } }, icon("close", { size: 14 }))
        ),
        h("span", { class: "muted small" }, state(p), p.project.id === PROJECT_ID ? null : ` · ${p.project.name}`)
      );
    plansEl.replaceChildren(...(plans.length ? [h("h2", {}, "Plans"), h("ul", {}, plans.map(row))] : []));
  }

  return { run, hint, plansEl, parentEl, drawPlans };
}
