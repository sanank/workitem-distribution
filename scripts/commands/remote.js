/**
 * Connect this machine to a git remote (WI#039).
 *
 *   --remote                                     hosts, keys and last test
 *   --remote key <host> --generate               make a key and show it; no repo needed
 *   --remote key [host]                          the public key and where to add it
 *   --remote setup <address> [--generate | --key <path> | --existing] [--trust <fingerprint>]
 *   --remote test [host]                         exits 1 if any test fails
 *
 * --alias <name> (with setup, or with key) gives a second account on a host its own
 * key and its own name in addresses: git@<name>:me/repo.git.
 *
 * Only prints and asks; the work is in utils/remote-*.js. `setup` exits 0 only
 * when the connection works. Without a terminal it never waits for an answer:
 * it prints the command to use instead.
 */

const { createKey, setupStep, testHost, listHosts, GENERATE, EXISTING } = require("../utils/remote-setup");
const { parseAddress } = require("../utils/remote-hosts");

const USAGE = [
  "Usage:",
  "  workitem --remote                          hosts, keys and connection status",
  "  workitem --remote key <host> --generate [--alias <name>]      make a key and show it (or --key <path> for your own)",
  "  workitem --remote setup <address> [--generate | --key <path> | --existing] [--alias <name>] [--trust <fingerprint>]",
  "  workitem --remote test [host]",
  "  workitem --remote key [host]               print the public key again",
].join("\n");

const MODES = { existing: "your own git access", generated: "key made by Workitem", own: "your own key" };

/** Print git's own message under ours, indented. */
function printDetail(log, detail) {
  for (const line of String(detail || "").split(/\r?\n/).filter((l) => l.trim())) log(`    ${line}`);
}

function printLinks(log, links) {
  const text = { linked: "uses this key now", unlinked: "uses your own access again", "own-command": "left alone: it has its own core.sshCommand", failed: "could not be changed" };
  for (const l of links) log(`  ${l.dir}: ${text[l.state]}`);
}

/** The ways on after a repo that the key can't reach, as commands. */
function printSuggestions(log, suggest = []) {
  const use = suggest.filter((s) => s.type === "use");
  const alias = suggest.find((s) => s.type === "alias");
  const existing = suggest.find((s) => s.type === "existing");
  const create = alias && `workitem --remote setup ${alias.address} --generate --alias <name>`;
  if (use.length) {
    log("  If the repo belongs to another account, use that account's key. You already have:");
    for (const s of use) log(`    ${s.host}: workitem --remote setup ${s.address}`);
    log(`  Or make a new one: ${create}`);
  } else if (alias) log(`  If the repo belongs to another account, give that account its own key: ${create}`);
  if (existing) log(`  Your own git access can read this repo. To use that for all of ${existing.host} instead of the key: workitem --remote setup ${existing.address} --existing`);
}

/** One line from a person at the terminal. Ctrl+C or the end of input stops the command. */
function terminalAsk(question) {
  const rl = require("readline").createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve, reject) => {
    let answered = false;
    rl.on("close", () => answered || reject(new Error("Stopped. What was set up so far is kept; run the same command to go on.")));
    rl.question(question, (a) => {
      answered = true;
      rl.close();
      resolve(a.trim());
    });
  });
}

/**
 * @param {{address: string, generate?: boolean, existing?: boolean, key?: string, trust?: string, alias?: string}} opts
 * @param {{log?: function, ask?: function|null}} io  ask = null: nobody to ask
 * @returns {Promise<number>} exit code
 */
async function setup(opts, { log = console.log, ask = null } = {}) {
  let { address } = opts;
  let key = opts.generate ? GENERATE : opts.existing ? EXISTING : opts.key || null;
  let trust = opts.trust ? [opts.trust] : [];
  const { alias = null } = opts;
  const command = () => `workitem --remote setup ${address}${alias ? ` --alias ${alias}` : ""}`;

  try {
    log(`Checking ${parseAddress(address).address} ...`);
  } catch {} // setupStep says what is wrong with it
  for (;;) {
    const r = await setupStep({ address, key, trust, alias });
    if (r.address && !alias) address = r.address; // with an alias, r.address already has it

    if (r.state === "connected") {
      log(`Connected to ${r.name} (${r.host}) with ${MODES[r.mode]}.`);
      if (r.mode === "existing") log("  No key is needed: git already has access.");
      if (alias) log(`  Use this address for the repo: ${r.address}`);
      printLinks(log, r.links);
      return 0;
    }

    if (r.state === "choose-key") {
      log(`git has no access to ${r.host} yet.`);
      if (!ask) {
        log("Choose a key:");
        log(`  ${command()} --generate      let Workitem make one`);
        log(`  ${command()} --key <path>    use your own`);
        return 1;
      }
      const choice = await ask("  [1] Generate a key (recommended)\n  [2] Use my own key\nChoice [1]: ");
      if (choice === "2") key = (await ask("Path of your private key: ")) || null;
      else if (choice === "" || choice === "1") key = GENERATE;
      continue;
    }

    if (r.state === "confirm-server") {
      log(`${r.host} is not a host Workitem knows. Its server keys are:`);
      for (const f of r.fingerprints) log(`  ${f.fingerprint}  (${f.type})`);
      if (trust.length) log("The fingerprint you gave is not one of them.");
      log("Compare them with what the host's administrator or its website says.");
      if (!ask) {
        log(`If one is right: ${command()} ${key === GENERATE ? "--generate " : key ? `--key "${key}" ` : ""}--trust <fingerprint>`);
        return 1;
      }
      const yes = await ask("Are they right? [y/N]: ");
      if (!/^y(es)?$/i.test(yes)) {
        log("Stopped. The server was not trusted, and nothing was sent to it.");
        return 1;
      }
      trust = r.fingerprints.map((f) => f.fingerprint);
      continue;
    }

    if (r.state === "add-key") {
      log(`\nAdd this public key to your account on ${r.name}:\n\n${r.publicKey}\n`);
      if (r.addKeyUrl) log(`  Page: ${r.addKeyUrl}`);
      log(`  ${r.addKeyWhere}`);
      if (!ask) {
        log(`Then run: workitem --remote test ${r.host}`);
        return 1;
      }
      const answer = await ask("Press Enter to test the connection (q to stop): ");
      if (/^q/i.test(answer)) {
        log(`Later, run: workitem --remote test ${r.host}`);
        return 1;
      }
      log("Testing ...");
      continue;
    }

    // failed
    if (r.sshAddress) {
      log(`git has no access to ${r.address}.`);
      if (!ask) {
        log(`Sign in to the host with git first, or use SSH:\n  workitem --remote setup ${r.sshAddress} --generate`);
        return 1;
      }
      if (!/^n/i.test(await ask(`Use the SSH address ${r.sshAddress} instead? [Y/n]: `))) {
        address = r.sshAddress;
        continue;
      }
      return 1;
    }
    log(`Not connected${r.host ? ` to ${r.host}` : ""}.`);
    log(`  ${r.nextStep}`);
    printSuggestions(log, r.suggest);
    printDetail(log, r.detail);
    if (!ask || !r.host) return 1;
    if (!/^y/i.test(await ask("Try again? [y/N]: "))) return 1;
    if (["key-missing", "key-invalid"].includes(r.reason) && key !== GENERATE) key = null;
  }
}

function list(log = console.log) {
  const hosts = listHosts();
  if (!hosts.length) {
    log("No remote host is set up. Only needed to share workitems through a git remote.");
    log("  workitem --remote setup <address>");
    return 0;
  }
  for (const h of hosts) {
    const t = h.lastTest;
    log(`${h.host}  ${h.name}${h.aliasFor ? ` (alias for ${h.aliasFor}: git@${h.host}:<owner>/<repo>.git)` : ""}`);
    log(`  Access:    ${MODES[h.mode] || h.mode}${h.keyPath ? ` (${h.keyPath})` : ""}`);
    log(`  Address:   ${h.address || "none yet (workitem --remote setup <address>)"}`);
    log(`  Last test: ${!t ? "never" : `${t.ok ? "connected" : `failed (${t.reason})`}, ${t.at.slice(0, 16).replace("T", " ")} UTC`}`);
  }
  return 0;
}

async function test(host, log = console.log) {
  const hosts = host ? [host.toLowerCase()] : listHosts().map((h) => h.host);
  if (!hosts.length) {
    log("No remote host is set up. Run: workitem --remote setup <address>");
    return 1;
  }
  const results = await Promise.all(hosts.map(testHost));
  for (const r of results) {
    log(`${r.host}: ${r.ok ? "connected" : `failed (${r.reason})`}`);
    if (r.ok) printLinks(log, r.links);
    else {
      log(`  ${r.nextStep}`);
      printDetail(log, r.detail);
    }
  }
  return results.every((r) => r.ok) ? 0 : 1;
}

/** `--remote key <host> --generate | --key <path>`: step 1 of 2, before any repo is involved. */
async function makeKey(host, { key: keyChoice, alias }, log) {
  const r = await createKey({ host, key: keyChoice, alias });
  if (r.state === "failed") {
    log(r.detail ? r.detail.split("\n")[0] : "No key was set up.");
    log(`  ${r.nextStep}`);
    return 1;
  }
  log(r.created ? `New key for ${r.name}${r.host !== r.realHost ? `, alias ${r.host}` : ""}.` : "This key is set up:");
  const code = key(r.host, log);
  const example = r.realHost === "ssh.dev.azure.com" ? `git@${r.host}:v3/<organisation>/<project>/<repo>` : `git@${r.host}:<owner>/<repo>.git`;
  log(`\nThen connect a repo: workitem --remote setup ${example}`);
  return code;
}

function key(host, log = console.log) {
  const all = listHosts();
  const mine = host ? all.filter((h) => h.host === host.toLowerCase()) : all;
  if (!mine.length) {
    log(host ? `${host} has no key yet. Run: workitem --remote key ${host} --generate` : "No remote host is set up. Run: workitem --remote setup <address>");
    return 1;
  }
  if (mine.length > 1) {
    log("Several hosts are set up; name one:");
    for (const h of mine) log(`  workitem --remote key ${h.host}`);
    return 1;
  }
  const h = mine[0];
  if (h.mode === "existing") {
    log(`${h.host} uses your own git access, not a key set up by Workitem.`);
    return 0;
  }
  if (!h.publicKey) {
    log(`There is no public key next to ${h.keyPath}. Print it with: ssh-keygen -y -f "${h.keyPath}"`);
    return 1;
  }
  log(h.publicKey);
  log(`\nAdd it to your account on ${h.name}: ${h.addKeyUrl ? `${h.addKeyUrl}\n  ` : ""}${h.addKeyWhere}`);
  return 0;
}

/** Route `--remote ...`. Returns the exit code. */
async function remote(flags, io = {}) {
  const log = io.log || console.log;
  const [action, target, ...extra] = flags.remoteArgs || [];
  const usage = (why) => {
    log(`${why}\n${USAGE}`);
    return 1;
  };
  const picksKey = flags.generate || flags.key !== undefined;
  if (extra.length) return usage(`Unexpected: ${extra.join(" ")}`);
  if ((picksKey || flags.alias !== undefined) && action !== "setup" && action !== "key") return usage("--generate, --key and --alias go with --remote setup or --remote key.");
  if (flags.trust !== undefined && action !== "setup") return usage("--trust goes with --remote setup.");
  if (flags.generate && flags.key !== undefined) return usage("Use --generate or --key, not both.");
  if (flags.existing && (action !== "setup" || picksKey || flags.alias !== undefined)) return usage("--existing goes with --remote setup, without --generate, --key or --alias.");
  if (flags.key === "") return usage("--key needs the path of your private key.");
  if (flags.alias === "") return usage("--alias needs a name, such as work.");
  const { alias } = flags;
  try {
    if (!action) return list(log);
    if (action === "test") return await test(target, log);
    if (action === "key") {
      if (!picksKey) return alias ? usage("--alias needs --generate or --key <path> here.") : key(target, log);
      return target ? await makeKey(target, { key: flags.generate ? GENERATE : flags.key, alias }, log) : usage("For which host?");
    }
    if (action !== "setup") return usage(`Unknown: --remote ${action}`);
    if (!target) return usage("Which address?");
    if (flags.trust === "") return usage("--trust needs a fingerprint (SHA256:...).");
    const ask = io.ask !== undefined ? io.ask : process.stdin.isTTY && process.stdout.isTTY ? terminalAsk : null;
    return await setup({ address: target, generate: flags.generate, existing: flags.existing, key: flags.key, trust: flags.trust, alias }, { log, ask });
  } catch (e) {
    log(`Error: ${e.message}`);
    return 1;
  }
}

module.exports = { remote };
