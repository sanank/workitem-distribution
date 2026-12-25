/**
 * Git remote addresses, and what we know about the hosts behind them.
 *
 * Pure functions: nothing here reads a file or opens a connection. The host
 * table is the only place that knows a host by name; every other remote-*.js
 * file asks hostInfo().
 *
 * Sources of the table (read 2026-12-25; the fingerprints were also compared
 * with what the servers presented that day):
 *   https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/githubs-ssh-key-fingerprints
 *   https://docs.github.com/en/authentication/connecting-to-github-with-ssh/generating-a-new-ssh-key-and-adding-it-to-the-ssh-agent
 *   https://learn.microsoft.com/en-us/azure/devops/repos/git/use-ssh-keys-to-authenticate
 */

const EXAMPLES = "git@github.com:me/repo.git, ssh://git@host:22/path or https://host/path";

const HOST_RE = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;
const USER_RE = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;

const AZURE_FINGERPRINTS = ["SHA256:ohD8VZEXGWo6Ez8GSEJQ9WpafgLFsOfLOtGGQCQo6Og"];

const HOSTS = [
  {
    id: "github",
    name: "GitHub",
    hosts: ["github.com", "ssh.github.com"], // the second one is SSH over port 443
    keyType: "ecdsa",
    keyBits: 384,
    addKeyUrl: () => "https://github.com/settings/ssh/new",
    addKeyWhere: "Settings > SSH and GPG keys > New SSH key",
    fingerprints: [
      "SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU", // Ed25519
      "SHA256:p2QAMXNIC1TJYWeIOttrVc98/R1BUFWu3/LiyKgUfQM", // ECDSA
      "SHA256:uNiVztksCsDhcc0u9e8BujQXVUpKZIDTMczCvj3tD2s", // RSA
    ],
    fingerprintsUrl: "https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/githubs-ssh-key-fingerprints",
  },
  {
    id: "azure",
    name: "Azure DevOps",
    hosts: ["ssh.dev.azure.com", "vs-ssh.visualstudio.com"],
    keyType: "rsa", // the only type it supports
    keyBits: 3072,
    addKeyUrl: (address) => {
      const org = address && address.path.replace(/^\//, "").match(/^v3\/([^/]+)\//);
      return org ? `https://dev.azure.com/${org[1]}/_usersettings/keys` : null;
    },
    addKeyWhere: "User settings (next to your picture) > SSH public keys > New Key",
    fingerprints: AZURE_FINGERPRINTS,
    fingerprintsUrl: "https://learn.microsoft.com/en-us/azure/devops/repos/git/use-ssh-keys-to-authenticate",
  },
];

/**
 * Read a remote address. Throws an Error with an example for anything that is
 * not SSH or HTTPS. A user name, password or token in an HTTPS address is
 * dropped: `address` never holds one.
 * @returns {{protocol: "ssh"|"https", host: string, port: number|null, user: string|null, path: string, address: string}}
 */
function parseAddress(text) {
  const raw = String(text || "").trim();
  const refuse = (why) => {
    throw new Error(`${why} Use an address like ${EXAMPLES}.`);
  };
  if (!raw) refuse("No address given.");
  if (raw.startsWith("-")) refuse("An address can't start with '-'.");
  if (/[\s\x00-\x1f\x7f"'`\\]/.test(raw)) refuse("An address can't contain spaces, quotes or backslashes (write a space as %20).");

  let m = raw.match(/^https:\/\/(?:[^/@]*@)?([^/:@]+)(?::(\d+))?\/(.+)$/i);
  if (m) {
    const host = checkHost(m[1], refuse);
    const port = checkPort(m[2], refuse);
    return { protocol: "https", host, port, user: null, path: checkPath(m[3], refuse), address: `https://${host}${port ? ":" + port : ""}/${m[3]}` };
  }
  m = raw.match(/^ssh:\/\/(?:([^/@:]+)@)?([^/:@]+)(?::(\d+))?\/(.+)$/i);
  if (m) {
    const user = checkUser(m[1] || "git", refuse);
    const host = checkHost(m[2], refuse);
    const port = checkPort(m[3], refuse);
    return { protocol: "ssh", host, port, user, path: "/" + checkPath(m[4], refuse), address: `ssh://${user}@${host}${port ? ":" + port : ""}/${m[4]}` };
  }
  m = !raw.includes("://") && raw.match(/^([^/@:]+)@([^/:@]+):(.+)$/);
  if (m) {
    const user = checkUser(m[1], refuse);
    const host = checkHost(m[2], refuse);
    return { protocol: "ssh", host, port: null, user, path: checkPath(m[3], refuse), address: `${user}@${host}:${m[3]}` };
  }
  return refuse("That is not an SSH or HTTPS git address.");
}

function checkHost(host, refuse) {
  const h = host.toLowerCase();
  return HOST_RE.test(h) ? h : refuse("The host name in the address is not valid.");
}

function checkPort(port, refuse) {
  if (!port) return null;
  const n = Number(port);
  return n >= 1 && n <= 65535 ? n : refuse("The port in the address is not valid.");
}

function checkUser(user, refuse) {
  return USER_RE.test(user) ? user : refuse("The user name in the address is not valid.");
}

function checkPath(p, refuse) {
  return p.startsWith("-") ? refuse("The path in the address can't start with '-'.") : p;
}

/** The host's row in the table, or the defaults for a host we don't know. */
function hostInfo(host) {
  const h = String(host || "").toLowerCase();
  const known = HOSTS.find((x) => x.hosts.includes(h));
  if (known) return { ...known, known: true };
  return {
    id: h.replace(/[^a-z0-9.-]+/g, "-"),
    name: h,
    hosts: [h],
    known: false,
    keyType: "ecdsa",
    keyBits: 384,
    addKeyUrl: () => null,
    addKeyWhere: "the SSH keys page of your account on that host",
    fingerprints: [],
    fingerprintsUrl: null,
  };
}

/** The SSH form of a GitHub or Azure DevOps HTTPS address; null for any other host. */
function toSshAddress(address) {
  const a = typeof address === "string" ? parseAddress(address) : address;
  if (a.protocol !== "https") return null;
  const parts = a.path.replace(/\/+$/, "").split("/");
  if (a.host === "github.com") {
    return parts.length === 2 ? `git@github.com:${parts[0]}/${parts[1].replace(/\.git$/, "")}.git` : null;
  }
  const legacy = a.host.match(/^([a-z0-9-]+)\.visualstudio\.com$/);
  if (a.host !== "dev.azure.com" && !legacy) return null;
  const rest = legacy ? [legacy[1], ...parts.filter((p, i) => !(i === 0 && /^DefaultCollection$/i.test(p)))] : parts;
  const git = rest.indexOf("_git");
  if (git < 1 || git !== rest.length - 2 || git > 2) return null;
  const repo = rest[git + 1];
  // without a project in the address, the project has the repo's name
  return `git@ssh.dev.azure.com:v3/${rest[0]}/${git === 2 ? rest[1] : repo}/${repo}`;
}

/** The same SSH address with another host name (an alias, or the host behind one). */
function withHost(a, host) {
  return { ...a, host, address: a.address.replace(`@${a.host}`, `@${host}`) };
}

/** A host name as typed for a key: "github.com", or an address on that host. Throws when it is neither. */
function parseHost(text) {
  const raw = String(text || "").trim();
  const host = /[@/]/.test(raw) ? parseAddress(raw).host : raw.toLowerCase();
  if (!HOST_RE.test(host)) throw new Error(`"${raw}" is not a host name. Use one like github.com or ssh.dev.azure.com.`);
  // SSH has its own host at Azure DevOps
  return host === "dev.azure.com" || (host.endsWith(".visualstudio.com") && host !== "vs-ssh.visualstudio.com") ? "ssh.dev.azure.com" : host;
}

/** An alias is a short name without dots, so it can never hide a real host. Throws when it isn't. */
function checkAlias(name) {
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(name) || name === "localhost") {
    throw new Error(`"${name}" can't be an alias: use lowercase letters, digits and '-', such as work.`);
  }
  return name;
}

module.exports = { withHost, parseHost, checkAlias, parseAddress, hostInfo, toSshAddress, EXAMPLES };
