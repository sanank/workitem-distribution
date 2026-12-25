// Remotes: #/remotes (Home). The git hosts this machine can reach, and the setup for a new one.
// Every step is one request; the server says which step comes next (`state`).

import { get, post } from "../lib/api.js";
import { h, copyButton, timeAgo, toast } from "../lib/dom.js";
import { ACCESS, KNOWN_HOSTS, nextStepText, addressStart, testState, linkText } from "../lib/remote-text.js";

export async function render() {
  const list = h("div", { class: "remote-list" });
  const panel = h("section", { class: "card remote-panel", "aria-labelledby": "remote-step", hidden: true });
  let opener = null; // gets the focus back when the panel closes

  async function refresh() {
    const { hosts } = await get("/api/remotes");
    list.replaceChildren(...(hosts.length ? hosts.map(card) : [emptyState()]));
  }

  /** Show one step. The heading gets the focus, so a screen reader starts there. */
  function show(title, ...content) {
    const head = h("h2", { id: "remote-step", tabindex: "-1" }, title);
    panel.replaceChildren(head, ...content.flat(Infinity).filter(Boolean));
    panel.hidden = false;
    head.focus();
    panel.scrollIntoView({ block: "nearest" });
  }
  function close() {
    panel.hidden = true;
    panel.replaceChildren();
    if (opener && opener.isConnected) opener.focus();
    else newKey.focus();
  }
  const open = (e) => (opener = e && e.currentTarget);
  const button = (label, onclick, cls = "btn") => h("button", { class: cls, type: "button", onclick }, label);
  const cancel = (label = "Cancel") => button(label, close);

  /** Run a request with its button disabled; errors appear in the panel. */
  async function ask(path, body, waiting) {
    show(waiting, h("p", { class: "muted", role: "status" }, "This can take a few seconds."));
    try {
      return await post(path, body);
    } catch (e) {
      return { state: "error", nextStep: e.message };
    } finally {
      refresh().catch(() => {});
    }
  }

  // --- The list ---

  function card(r) {
    const t = testState(r);
    const result = h("div", { role: "status" });
    const test = button("Test", async () => {
      test.disabled = true;
      result.replaceChildren(h("p", { class: "muted" }, "Testing…"));
      const a = await post("/api/remotes/test", { host: r.host }).catch((e) => ({ ok: false, nextStep: e.message }));
      if (a.ok) {
        toast(`${r.host}: connected`);
        await refresh();
        const again = [...list.querySelectorAll("[data-test]")].find((b) => b.dataset.test === r.host);
        if (again) again.focus();
        return;
      }
      test.disabled = false;
      state.className = "status failed";
      state.textContent = "Not connected";
      result.replaceChildren(h("p", {}, nextStepText(a)), details(a.detail));
    }, "btn small");
    test.dataset.test = r.host;
    const state = h("span", { class: `status ${t.cls}` }, t.text);
    return h(
      "article",
      { class: "card remote-host" },
      h("div", { class: "remote-head" }, h("h3", {}, r.host), r.name === r.host ? null : h("span", { class: "tag" }, r.name), r.aliasFor ? h("span", { class: "tag" }, `alias for ${r.aliasFor}`) : null, h("span", { class: "spacer" }), state),
      h(
        "p",
        { class: "sub remote-facts" },
        ACCESS[r.mode] || r.mode,
        r.address ? [" · ", h("code", {}, r.address)] : null,
        r.lastTest ? h("span", { title: r.lastTest.at }, ` · tested ${timeAgo(r.lastTest.at)}`) : null
      ),
      h(
        "div",
        { class: "toolbar" },
        r.address ? test : null,
        button(r.address ? "Connect another repo" : "Connect a repo", (e) => {
          open(e);
          repoForm({ address: addressStart(r.host, r.aliasFor || r.host) });
        }, r.address ? "btn small" : "btn small primary")
      ),
      r.publicKey ? h("details", {}, h("summary", {}, "Public key"), publicKey(r)) : null,
      result
    );
  }

  const emptyState = () =>
    h(
      "div",
      { class: "card" },
      h("p", {}, h("strong", {}, "No git host is set up, and you may not need one.")),
      h("p", { class: "sub" }, "Workitem works fully on this machine. A remote is only for sharing workitems with other people or other machines."),
      h("p", { class: "sub" }, "To set one up, make a key and add it to your account on the host, or connect a repo if git already has access.")
    );

  /** The public key with Copy and the page to add it. */
  function publicKey(r) {
    return h(
      "div",
      { class: "remote-key" },
      h("pre", { tabindex: "0", "aria-label": "Public key" }, r.publicKey),
      h("div", { class: "toolbar" }, copyButton(r.publicKey, "Copy key"), r.addKeyUrl ? h("a", { class: "btn small", href: r.addKeyUrl, target: "_blank", rel: "noopener noreferrer" }, `Open ${r.name} keys page`) : null),
      h("p", { class: "muted small" }, `${r.name}: ${r.addKeyWhere}`)
    );
  }

  const details = (detail) => (detail ? h("details", {}, h("summary", {}, "Details"), h("pre", {}, detail)) : null);

  // --- Fields ---

  function keyChoice() {
    const path = h("input", { type: "text", "aria-label": "Path of your private key", placeholder: "Path of your private key, e.g. ~/.ssh/id_ed25519", disabled: true, spellcheck: "false" });
    const radio = (value, label, checked) =>
      h("label", { class: "plan-pick" }, h("input", { type: "radio", name: "remote-key", value, checked, onchange: () => (path.disabled = value !== "own") }), label);
    const node = h("fieldset", {}, h("legend", {}, "Key"), radio("generate", "Generate one (recommended)", true), radio("own", "Use my own; it stays where it is", false), path);
    return { node, value: () => (path.disabled ? "generate" : path.value.trim()), missing: () => !path.disabled && !path.value.trim() && (path.focus(), true) };
  }
  function aliasField(value = "") {
    const input = h("input", { type: "text", value, placeholder: "e.g. work", spellcheck: "false", autocapitalize: "off" });
    const node = h("label", { class: "field" }, h("span", {}, "Alias ", h("span", { class: "muted" }, "(optional): only for a second account on the same host")), input);
    return { node, value: () => input.value.trim() || undefined, input };
  }
  const form = (onsubmit, ...content) => h("form", { class: "remote-form", onsubmit: (e) => (e.preventDefault(), onsubmit()) }, ...content);

  // --- Step 1 of 2: a key ---

  function keyForm() {
    const host = h("select", {}, KNOWN_HOSTS.map(([v, label]) => h("option", { value: v }, label)), h("option", { value: "" }, "Another host"));
    const other = h("input", { type: "text", "aria-label": "Host name", placeholder: "Host name, e.g. git.example.com", hidden: true, spellcheck: "false" });
    host.addEventListener("change", () => ((other.hidden = !!host.value), other.hidden || other.focus()));
    const key = keyChoice();
    const alias = aliasField();
    const submit = async () => {
      const name = host.value || other.value.trim();
      if (!name) return other.focus();
      if (key.missing()) return;
      const r = await ask("/api/remotes/key", { host: name, key: key.value(), alias: alias.value() }, "Preparing the key…");
      if (r.state !== "key-ready") return failed(r, back);
      show(
        r.created ? "Your new key" : "This key is ready",
        h("p", {}, `1. Add this public key to your account on ${r.name}.`),
        r.publicKey ? publicKey(r) : h("p", { class: "muted" }, "There is no public key file next to your key."),
        h("p", {}, "2. Then connect a repo to test it."),
        h("div", { class: "toolbar" }, button("Connect a repo", () => repoForm({ address: addressStart(r.host, r.realHost) }), "btn primary"), cancel("Later"))
      );
    };
    const fields = form(submit, h("label", { class: "field" }, h("span", {}, "Host"), host), other, key.node, alias.node, h("div", { class: "toolbar" }, h("button", { class: "btn primary", type: "submit" }, "Make the key ready"), cancel()));
    const back = () => show("New key", fields); // the same fields, so what was typed stays
    back();
  }

  // --- Step 2 of 2: a repo ---

  function repoForm({ address = "", alias = "" } = {}) {
    const input = h("input", { type: "text", value: address, placeholder: "git@github.com:me/repo.git", spellcheck: "false", autocapitalize: "off" });
    const name = aliasField(alias);
    show(
      "Connect a repo",
      form(
        () => (input.value.trim() ? step({ address: input.value.trim(), alias: name.value() }) : input.focus()),
        h("label", { class: "field" }, h("span", {}, "Address of the repo"), input),
        h("p", { class: "muted small" }, "Copy the SSH address from the host. Nothing is cloned or pushed, this only checks the access."),
        name.node,
        h("div", { class: "toolbar" }, h("button", { class: "btn primary", type: "submit" }, "Connect"), cancel())
      )
    );
  }

  /** One request of the setup; the answer's state decides what is shown next. */
  async function step(body) {
    const r = await ask("/api/remotes/setup", body, "Checking the connection…");
    const again = (more) => step({ ...body, ...more });
    if (r.state === "connected") {
      return show(
        `Connected to ${r.name}`,
        h("p", {}, r.mode === "existing" ? "Git already has access, so no key is needed." : `${ACCESS[r.mode]} is used for ${r.host}.`),
        r.host !== r.realHost ? [h("p", {}, "Use this address for the repo. The alias works on this machine only, so give others the address with ", h("code", {}, r.realHost), "."), h("p", {}, h("code", {}, r.address), " ", copyButton(r.address))] : null,
        (r.links || []).length ? h("ul", {}, r.links.map((l) => h("li", {}, linkText(l)))) : null,
        h("div", { class: "toolbar" }, button("Done", close, "btn primary"))
      );
    }
    if (r.state === "choose-key") {
      const key = keyChoice();
      return show(
        `Git has no access to ${r.host} yet`,
        form(() => key.missing() || again({ key: key.value() }), key.node, h("div", { class: "toolbar" }, h("button", { class: "btn primary", type: "submit" }, "Continue"), cancel()))
      );
    }
    if (r.state === "confirm-server") {
      return show(
        `Is this really ${r.host}?`,
        h("p", {}, "Workitem doesn't know this host. Compare its fingerprints with what its administrator or website says."),
        h("ul", { class: "remote-prints" }, r.fingerprints.map((f) => h("li", {}, h("code", {}, f.fingerprint), ` (${f.type})`))),
        h("div", { class: "toolbar" }, button("They match, go on", () => again({ trust: r.fingerprints.map((f) => f.fingerprint) })), cancel("Stop"))
      );
    }
    if (r.state === "add-key") {
      return show(
        `Add this key to your account on ${r.name}`,
        publicKey(r),
        h("p", {}, "When it is there, test the connection. If you just tested it, the host doesn't know the key yet."),
        h("div", { class: "toolbar" }, button("Test connection", () => again(), "btn primary"), cancel("Later"))
      );
    }
    return failed(r, () => repoForm(body), body);
  }

  /** What went wrong, and a button for each way on. `body` is the setup request, if it was one. */
  function failed(r, change, body) {
    const ways = (r.suggest || []).map((s) => {
      if (s.type === "use") return button(`Use ${s.host}`, () => step({ address: s.address }));
      if (s.type === "alias") return button("Use another account", () => otherAccount(s));
      if (s.type === "existing") return button("Use my own git access", () => ownAccess(s));
      return null;
    });
    if (r.sshAddress) ways.unshift(button("Use the SSH address instead", () => step({ ...body, address: r.sshAddress }), "btn primary"));
    show(
      r.host ? `Not connected to ${r.host}` : "That didn't work",
      nextStepText(r).split("\n").map((l) => h("p", {}, l)),
      details(r.detail),
      ways.length ? h("div", { class: "toolbar" }, ways) : null,
      h("div", { class: "toolbar" }, body ? button("Try again", () => step(body)) : null, button(body ? "Change the address" : "Back", change), cancel("Close"))
    );
  }

  function otherAccount(s) {
    const alias = aliasField();
    show(
      "A key for another account",
      h("p", {}, "The other account gets its own key. Its alias stands for the host in the addresses of its repos."),
      form(
        () => (alias.value() ? step({ address: s.address, alias: alias.value(), key: "generate" }) : alias.input.focus()),
        h("label", { class: "field" }, h("span", {}, "Alias"), alias.input),
        h("div", { class: "toolbar" }, h("button", { class: "btn primary", type: "submit" }, "Make a key"), cancel())
      )
    );
  }

  function ownAccess(s) {
    show(
      `Use your own git access for all of ${s.host}?`,
      h("p", {}, "The key is no longer used for this host, also not for repos that work with it now. The key file is kept."),
      h("div", { class: "toolbar" }, button("Yes, use my own access", () => step({ address: s.address, key: "existing" })), cancel("Keep the key"))
    );
  }

  const newKey = button("New key", (e) => (open(e), keyForm()), "btn primary");
  await refresh();
  return h(
    "div",
    { class: "remotes" },
    h("div", { class: "page-head" }, h("h1", {}, "Remotes"), h("span", { class: "sub" }, "Git hosts this machine can reach"), h("span", { class: "spacer" }), newKey, button("Connect a repo", (e) => (open(e), repoForm()))),
    panel,
    list
  );
}
