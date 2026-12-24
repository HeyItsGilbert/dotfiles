import { exec, readTextFile, appHome, home, window } from "herdr";
import * as fs from "fs/promises";

// Every map the board shows, from three trackers: TaskNotes vaults, GitHub issues, and `.scratch/`
// folders in checkouts. config.json says where to look; "" is this computer, any other key is a
// machine from `hc machine ls`.
const TYPES = new Set(["research", "prototype", "grilling", "task"]);
const CLOSED = new Set(["resolved", "out-of-scope"]);

const slash = (p) => String(p).replace(/\\/g, "/").replace(/\/+$/, "");
const base = (p) => slash(p).split("/").pop();
const expand = (p) => slash(p.startsWith("~") ? home() + p.slice(1) : p);
const samePath = (a, b) => slash(a).toLowerCase() === slash(b).toLowerCase();
const lines = (r) => r.stdout.split(/\r?\n/).filter(Boolean);

export async function loadConfig() {
  const cfg = JSON.parse((await readTextFile(`${appHome()}/mods/wayfinder-board/config.json`)) ?? "{}");
  return {
    agent: cfg.agent ?? ["omp"],
    github: cfg.github ?? [],
    vaults: (cfg.vaults ?? []).map(v => ({ name: v.name, paths: Object.fromEntries(Object.entries(v.paths).map(([m, p]) => [m, expand(p)])) })),
    roots: Object.fromEntries(Object.entries(cfg.roots ?? {}).map(([m, p]) => [m, expand(p)])),
  };
}

// ---- checkouts: where each project lives on each machine ------------------------------------
// A project is a folder directly under a root that is a git checkout or holds a `.scratch/` map.

/** "git@github.com:Owner/Repo.git", "https://host/Owner/Repo" → "owner/repo". */
const repoOf = (url) => url?.replace(/\.git$/, "").match(/([^/:]+\/[^/]+)$/)?.[1].toLowerCase() ?? null;

async function localCheckouts(root) {
  // fs.readdir stays inside the home folder; the shell can list another drive.
  const r = window()?.platform === "windows"
    ? await exec("cmd", ["/d", "/c", "dir", "/b", "/ad", `${root}\\`.replace(/\//g, "\\")])
    : await exec("ls", ["-1A", root]);
  if (r.code !== 0) throw new Error(r.stderr.trim() || `could not list ${root}`);
  const paths = lines(r).map(name => `${root}/${name}`);
  const mapped = new Set((await scratchList(paths)).filter(f => /\/map\.md$/i.test(f)).map(projectOf));
  const all = await Promise.all(paths.map(async path => {
    const config = await readTextFile(`${path}/.git/config`).catch(() => null);
    return config != null || mapped.has(path) ? { machine: "", path, repo: repoOf(config?.match(/^\s*url = (\S+)/m)?.[1]) } : null;
  }));
  return all.filter(Boolean);
}

async function remoteCheckouts(machine, root) {
  const script = `for d in "$1"/*/ "$1"/.[!.]*/; do set -- "$1" "$d".scratch/*/map.md; { [ -f "$d.git/config" ] || [ -f "$2" ]; } && printf '%s\\t%s\\n' "\${d%/}" "$(sed -n 's/^[[:space:]]*url = //p' "$d.git/config" 2>/dev/null | head -1)"; done; true`;
  const r = await exec("sh", ["-c", script, "sh", root], { on: machine });
  return lines(r).map(line => { const [path, url] = line.split("\t"); return { machine, path, repo: repoOf(url) }; });
}

/** Resolves with what could be read; machines that couldn't be reached are named in `failed`. */
export async function findCheckouts(cfg) {
  const failed = [];
  const lists = await Promise.all(Object.entries(cfg.roots).map(([machine, root]) =>
    (machine ? remoteCheckouts(machine, root) : localCheckouts(root)).catch(() => { failed.push(machine); return []; })));
  return { checkouts: lists.flat(), failed };
}

/**
 * The folder for a place on each machine that has it: `{ "": "D:/psake", vm: "/srv/repos/psake" }`.
 * A place is `{vault}`, `{repo: "owner/name"}` or `{root, machine}` (a folder known on one machine,
 * matched to its vault or repo to find it on the others).
 */
export function foldersFor(place, cfg, checkouts) {
  const vault = cfg.vaults.find(v => place.vault ? v.name === place.vault : place.root && samePath(v.paths[place.machine ?? ""] ?? "", place.root));
  if (vault) return { ...vault.paths };
  const known = place.root ? checkouts.find(c => c.machine === (place.machine ?? "") && samePath(c.path, place.root)) : null;
  const repo = place.repo?.toLowerCase() ?? known?.repo;
  const out = {};
  if (repo) for (const c of checkouts) if (c.repo === repo) {
    // Several clones of one repo: the folder named after it wins over "psake-old".
    if (!out[c.machine] || base(c.path).toLowerCase() === repo.split("/")[1]) out[c.machine] = c.path;
  }
  if (place.root) out[place.machine ?? ""] = slash(place.root);
  return out;
}

// ---- notes -------------------------------------------------------------------------------

const unquote = (v) => /^'.*'$/.test(v) ? v.slice(1, -1).replace(/''/g, "'") : /^".*"$/.test(v) ? v.slice(1, -1).replace(/\\(["\\])/g, "$1") : v;

/** The YAML subset the note templates write: scalars, `[a, b]` and indented or flush `- item` lists. */
function parseNote(raw) {
  const text = raw.replace(/\r\n/g, "\n");
  const m = text.match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
  if (!m) return { props: {}, body: text };
  const props = {};
  let list = null;
  for (const line of m[1].split("\n")) {
    const item = line.match(/^\s*-\s+(.*)$/);
    if (item && list) { list.push(unquote(item[1].trim())); continue; }
    const kv = line.match(/^([\w-]+):\s*(.*)$/);
    if (!kv) continue;
    const v = kv[2].trim();
    list = null;
    if (v === "") props[kv[1]] = list = [];
    else if (/^\[(?!\[).*\]$/.test(v)) props[kv[1]] = v.slice(1, -1).split(",").map(s => unquote(s.trim())).filter(Boolean);
    else props[kv[1]] = unquote(v);
  }
  return { props, body: text.slice(m[0].length) };
}

const many = (v) => Array.isArray(v) ? v : v ? [v] : [];
const one = (v) => many(v)[0] ?? "";
/** "[[projects/Feature|alias]]" → "Feature". */
const links = (v) => many(v).map(s => s.match(/\[\[([^\]|#]+)/)?.[1].trim().split("/").pop()).filter(Boolean);
const section = (body, name) => body.match(new RegExp(`^## ${name}[^\\n]*\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, "m"))?.[1].trim() ?? "";
const typeOf = (labels) => labels.map(l => l.match(/^wayfinder[:/-](.+)$/i)?.[1].toLowerCase()).find(v => TYPES.has(v)) ?? "";
const hasLabel = (labels, name) => labels.some(l => l.toLowerCase().replace(/^wayfinder[:-]/, "wayfinder/") === `wayfinder/${name}`);

/** Derives each ticket's state: frontier, blocked, claimed, resolved or out-of-scope. */
function finish(tickets) {
  const byName = new Map(tickets.map(t => [t.name, t]));
  for (const t of tickets) {
    t.openBlockers = t.blockedBy.filter(b => !CLOSED.has(byName.get(b)?.status));
    t.state = CLOSED.has(t.status) || t.status === "claimed" ? t.status
      : t.openBlockers.length || t.blockedByExternal ? "blocked" : "frontier";
  }
  return tickets.sort((a, b) => a.n - b.n);
}

async function readNotes(dir) {
  const files = (await fs.readdir(dir)).filter(f => f.endsWith(".md"));
  return Promise.all(files.map(async f => ({ name: f.slice(0, -3), file: `${dir}/${f}`, ...parseNote((await readTextFile(`${dir}/${f}`)) ?? "") })));
}

export const vaultFolders = (cfg) => cfg.vaults.map(v => v.paths[""]).filter(Boolean).flatMap(p => [`${p}/TaskNotes/Tasks`, `${p}/projects`]);

async function vaultMaps(vault) {
  const root = vault.paths[""];
  const [tasks, prds] = await Promise.all([readNotes(`${root}/TaskNotes/Tasks`), readNotes(`${root}/projects`)]);
  const status = (note) => String(one(note.props.status) || one(note.props.Status)).toLowerCase();
  const done = (note) => /^(done|complete|completed|resolved)$/.test(status(note));
  const byName = new Map(tasks.map(t => [t.name, t]));
  const maps = [...tasks, ...prds].filter(n => hasLabel(many(n.props.tags), "map") && !done(n));
  return maps.map(map => {
    const children = tasks.filter(t => t !== map && [...links(t.props.wayfinderMap), ...links(t.props.projects)].includes(map.name))
      .sort((a, b) => String(one(a.props.dateCreated)).localeCompare(String(one(b.props.dateCreated))));
    const names = new Set(children.map(c => c.name));
    const tickets = children.map((t, i) => {
      const tags = many(t.props.tags), blockers = links(t.props.blockedBy);
      const outside = hasLabel(tags, "out-of-scope");
      return {
        name: t.name, file: t.file, n: i + 1, type: typeOf(tags) || "task", tagged: !!typeOf(tags) || outside,
        status: outside ? "out-of-scope" : done(t) ? "resolved" : status(t) === "in-progress" ? "claimed" : "open",
        // A session is matched to its ticket by tab name, which Start sets to the title.
        claimedBy: one(t.props.claimedBy) || t.name, resolved: one(t.props.completedDate),
        blockedBy: blockers.filter(b => names.has(b)),
        blockedByExternal: blockers.filter(b => !names.has(b) && byName.has(b) && !done(byName.get(b))).length,
        errors: blockers.filter(b => !byName.has(b)).map(b => `blocked by a missing note: ${b}`),
        question: section(t.body, "Question") || t.body.trim(), answer: section(t.body, "Answer"),
        prompt: `/skill:wayfinder [[${map.name}]] [[${t.name}]]`,
      };
    });
    return { id: `vault:${vault.name}:${map.name}`, name: map.name, source: vault.name, file: map.file, place: { label: vault.name, vault: vault.name }, tickets: finish(tickets) };
  });
}

export async function loadVaults(cfg) {
  return (await Promise.all(cfg.vaults.filter(v => v.paths[""]).map(vaultMaps))).flat();
}

// ---- GitHub: one search returns every owner's open maps with their sub-issues ----------------

const QUERY = `query($q: String!) { search(query: $q, type: ISSUE, first: 50) { nodes { ... on Issue {
  number title url repository { nameWithOwner }
  subIssues(first: 100) { totalCount nodes {
    number title url state body closedAt labels(first: 20) { nodes { name } } assignees(first: 1) { nodes { login } }
    comments(last: 1) { nodes { body } } blockedBy(first: 30) { nodes { number title state repository { nameWithOwner } } } } } } } } }`;

export async function loadGitHub(cfg) {
  if (!cfg.github.length) return [];
  const q = ["is:issue", "state:open", 'label:"wayfinder:map"', ...cfg.github.map(o => `user:${o}`)].join(" ");
  const r = await exec("gh", ["api", "graphql", "-f", `query=${QUERY}`, "-f", `q=${q}`]);
  if (r.code !== 0) throw new Error(r.stderr.trim() || `gh exited ${r.code}`);
  return JSON.parse(r.stdout).data.search.nodes.map(map => {
    const repo = map.repository.nameWithOwner, rows = map.subIssues.nodes;
    const names = new Set(rows.map(x => x.title));
    const tickets = rows.map(x => {
      const labels = x.labels.nodes.map(l => l.name), closed = x.state === "CLOSED", assignee = x.assignees.nodes[0]?.login ?? "";
      const open = x.blockedBy.nodes.filter(b => b.state === "OPEN" && !(b.repository.nameWithOwner === repo && names.has(b.title)));
      return {
        name: x.title, url: x.url, n: x.number, type: typeOf(labels), tagged: !!typeOf(labels),
        status: closed ? "resolved" : assignee ? "claimed" : "open",
        claimedBy: x.title, assignee, resolved: closed ? (x.closedAt ?? "").slice(0, 10) : "",
        blockedBy: x.blockedBy.nodes.filter(b => b.repository.nameWithOwner === repo && names.has(b.title)).map(b => b.title),
        blockedByExternal: open.length, errors: [],
        question: x.body.replace(/^Part of #\d+\s*/, "").trim(), answer: closed ? x.comments.nodes[0]?.body ?? "" : "",
        prompt: `/skill:wayfinder issue://${repo}/${map.number} issue://${repo}/${x.number}`,
      };
    });
    return {
      id: `github:${repo}#${map.number}`, name: map.title, source: repo.split("/")[1], url: map.url,
      place: { label: repo.split("/")[1], repo }, tickets: finish(tickets),
      note: map.subIssues.totalCount > rows.length ? `Showing the first ${rows.length} of ${map.subIssues.totalCount} tickets` : null,
    };
  });
}

// ---- .scratch/<effort>/{map.md, issues/NN-slug.md} in any checkout ---------------------------

const projectOf = (file) => file.replace(/\/\.scratch\/.*$/, "");

/** Map and ticket files under these local folders' `.scratch/`. */
async function scratchList(folders) {
  if (!folders.length) return [];
  // Folders without a .scratch only make rg exit 2; the rest are still listed.
  const r = await exec("rg", ["--no-config", "--files", "-uu", "--no-messages", "--max-depth", "3", "-g", "*.md", ...folders.map(p => `${p}/.scratch`)]);
  return lines(r).map(slash).filter(f => /\/\.scratch\/[^/]+\/(map|issues\/[^/]+)\.md$/i.test(f));
}

/** [path, text] of every map and ticket file under the checkouts' `.scratch/` on one machine. */
async function scratchFiles(machine, checkouts) {
  if (machine) {
    const dirs = checkouts.map(c => `${c.path}/.scratch`);
    const script = `for d; do for f in "$d"/*/map.md "$d"/*/issues/*.md; do [ -f "$f" ] && { printf '\\036%s\\n' "$f"; cat "$f"; }; done; done; true`;
    const r = await exec("sh", ["-c", script, "sh", ...dirs], { on: machine });
    return r.stdout.split("\x1e").slice(1).map(s => { const i = s.indexOf("\n"); return [s.slice(0, i), s.slice(i + 1)]; });
  }
  return Promise.all((await scratchList(checkouts.map(c => c.path))).map(async f => [f, (await readTextFile(f)) ?? ""]));
}

const field = (head, name) => head.match(new RegExp(`^${name}:[ \\t]*(.*)$`, "mi"))?.[1].trim() ?? "";
const headOf = (text) => text.split(/^## /m)[0];
const isDone = (status) => /^(closed|done|resolved|complete)/i.test(status);

export async function loadScratch(checkouts) {
  const machines = [...new Set(checkouts.map(c => c.machine))];
  const maps = await Promise.all(machines.map(async machine => {
    const here = checkouts.filter(c => c.machine === machine);
    const files = (await scratchFiles(machine, here)).map(([path, text]) => [path, text.replace(/\r\n/g, "\n")]);
    return files.filter(([path, text]) => /\/map\.md$/i.test(path) && !isDone(field(headOf(text), "Status"))).map(([path]) => {
      const folder = path.replace(/\/map\.md$/i, ""), root = projectOf(folder), effort = base(folder);
      const rows = files.filter(([p]) => p.startsWith(`${folder}/issues/`)).map(([file, text]) => {
        const slug = base(file).replace(/\.md$/, ""), note = parseNote(text), head = headOf(note.body);
        const get = (key, label) => one(note.props[key]) || field(head, label);
        const status = get("status", "Status").toLowerCase();
        return {
          name: slug.replace(/^\d+-/, ""), file: machine ? null : file, n: Number(slug.match(/^\d+/)?.[0] ?? 0),
          type: get("type", "Type").toLowerCase().replace(/^wayfinder[:/-]/, ""), tagged: true,
          status: isDone(status) ? "resolved" : status === "out-of-scope" ? status : /^(claimed|in-progress)/.test(status) ? "claimed" : "open",
          claimedBy: field(head, "Claimed by") || slug.replace(/^\d+-/, ""), resolved: "",
          blockers: (note.props.blocked_by ? many(note.props.blocked_by) : field(head, "Blocked by").split(",")).map(s => Number(String(s).match(/\d+/)?.[0])).filter(Boolean),
          question: section(note.body, "Question"), answer: section(note.body, "Answer") || section(note.body, "Resolution"), errors: [],
          prompt: `/skill:wayfinder .scratch/${effort}/map.md .scratch/${effort}/issues/${base(file)}`,
        };
      });
      const byNumber = new Map(rows.map(t => [t.n, t.name]));
      for (const t of rows) {
        t.blockedBy = t.blockers.filter(b => byNumber.has(b)).map(b => byNumber.get(b));
        t.errors.push(...t.blockers.filter(b => !byNumber.has(b)).map(b => `blocked by a missing ticket: ${b}`));
        t.blockedByExternal = t.errors.length;
        delete t.blockers;
      }
      return { id: `scratch:${machine}:${folder}`, name: effort, source: base(root), file: machine ? null : path, place: { label: base(root), root, machine }, tickets: finish(rows) };
    });
  }));
  return maps.flat();
}
