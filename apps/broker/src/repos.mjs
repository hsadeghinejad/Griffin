import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { genv } from "./env.mjs";
import { gitlabToken } from "./gitlab.mjs";
import { ToolInputError } from "./kube.mjs";

// The owner's git clones under GRIFFIN_REPOS_ROOT (the same path in the app, the broker and the
// sandbox). Chats work in their own worktree of one (apps/server/src/worktrees.mjs); the app has
// no git credentials, so the network side — clone, fetch, push — runs here with the GitLab token
// from the vault (`gitlab__token`, same as the gitlab pack; host = site.gitlab.url). The token goes
// to git through GIT_CONFIG_* env (never argv, never the remote URL).

const PROJECT = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)+$/;
const NAME = /^[A-Za-z0-9._-]{1,100}$/;
// Only a chat's own branch is ever pushed (worktrees.mjs branchName: <assistant name>/<id8>[-2];
// older chats: griffin/<id8>).
const CHAT_BRANCH = /^[a-z0-9][a-z0-9-]{0,31}\/[A-Za-z0-9]{8}(-2)?$/;
// Projects whose owner wants a chat's commits pushed straight onto the default branch, no MR
// (GRIFFIN_PUSH_TO_DEFAULT, comma-separated group/name; set per install by its owner). Still never
// --force: a non-fast-forward is refused by git itself. 2026-10-28: a colleague asked for
// mahdibagheri/mohr — branch + MR + merge ran three pipelines per change on the shared runner.
const pushToDefault = (env = process.env) =>
  new Set(String(env.GRIFFIN_PUSH_TO_DEFAULT || "").split(",").map((p) => p.trim().replace(/\.git$/, "")).filter((p) => PROJECT.test(p)));

// A repo's own config can make git run a program (core.fsmonitor on `git status`, a filter or diff
// driver, gpg.program, sshCommand, credential helpers) or pull in another file. A checkout anyone
// else can write (a chat's worktree, the sandbox's mount) could plant one, so git refuses to work in
// a repo whose local or worktree config sets any of these (security audit 2026-10-29). Our own
// core.hooksPath override (command scope) wins over a local one, so that one is left alone.
const PLANTED = /^(core\.(fsmonitor|sshcommand|pager|editor|askpass|alternaterefscommand|gitproxy)|sequence\.editor|diff\.external|(diff|merge|filter)\..+\.(textconv|command|driver|clean|smudge|process)|credential(\..+)?\.helper|gpg\.(.+\.)?program|include\.path|includeif\..+\.path|uploadpack\..+|receivepack\..+|remote\..+\.(uploadpack|receivepack|proxy)|protocol\.(.+\.)?allow|url\..+\.(insteadof|pushinsteadof)|http\.(.+\.)?proxy)$/i;
export function plantedGitConfig(listing) {
  const bad = [];
  for (const line of String(listing).split("\n")) {
    const [scope, name] = line.trim().split(/\s+/);
    if ((scope === "local" || scope === "worktree") && name && PLANTED.test(name)) bad.push(name);
  }
  return bad;
}

function rawRun(args, { cwd, env, timeout, input }) {
  return new Promise((resolve, reject) => {
    const child = execFile("git", args, { cwd, env, timeout, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
      // The whole output rides along for callers that read more than the message (lfsError's trace).
      if (error) reject(Object.assign(new Error(String(stderr || error.message).trim().slice(-800)), { code: error.code, stdout: String(stdout || ""), stderr: String(stderr || "") }));
      else resolve({ stdout: String(stdout), stderr: String(stderr) });
    });
    if (input != null) child.stdin.end(input);
  });
}

export async function run(args, opts) {
  if (args[0] !== "clone") {
    const { stdout } = await rawRun(["config", "--list", "--name-only", "--show-scope", "--includes"], { cwd: opts.cwd, env: process.env, timeout: 20_000 });
    const bad = plantedGitConfig(stdout);
    if (bad.length) throw new Error(`this repo's git config sets ${bad.join(", ")}, which would run a program here; remove it from .git/config first`);
  }
  return rawRun(args, opts);
}

// Pushes carry the token's own name (owner 2026-10-29): an author watch flagged a dozen pushes
// where the token was a person's and the commits said «Nova», «Kian», «Atlas» or mnajafi@localhost.
// Before a push, the branch's commits that origin does not have yet are re-made with the token's user
// as author and committer — same tree, message and dates, so the chat's worktree stays clean. Commits
// already on origin (a colleague's branch merged in) keep their author. GRIFFIN_PUSH_AUTHOR_FIX=off
// turns it off.
const authorFixOn = (env = process.env) => String(env.GRIFFIN_PUSH_AUTHOR_FIX || "on").toLowerCase() !== "off";
const SEP = "\x1f";

/** The commits `ref` would push that origin has not got, oldest first, with who made them. */
export async function unpushedCommits(git, opts, ref) {
  const format = ["%H", "%P", "%an", "%ae", "%cn", "%ce", "%ad", "%cd"].join("%x1f");
  const { stdout } = await git(["log", "--topo-order", "--reverse", `--format=${format}`, "--date=raw", ref, "--not", "--remotes=origin"], opts);
  return stdout
    .split("\n")
    .filter((line) => line.includes(SEP))
    .map((line) => {
      const [sha, parents, an, ae, cn, ce, ad, cd] = line.split(SEP);
      return { sha, parents: parents ? parents.split(" ") : [], an, ae, cn, ce, ad, cd };
    });
}

/**
 * Re-makes `ref`'s unpushed commits as `who` ({name, email}) where any of them names someone else,
 * and moves `ref` to the new tip. Returns [{from, to}] for the commits re-made (empty: all were right).
 */
export async function fixAuthors(git, opts, ref, who) {
  const commits = await unpushedCommits(git, opts, ref);
  const same = (c) => c.an === who.name && c.ae === who.email && c.cn === who.name && c.ce === who.email;
  if (!commits.length || commits.every(same)) return [];
  const made = new Map();
  for (const c of commits) {
    const parents = c.parents.map((p) => made.get(p) || p);
    if (same(c) && parents.every((p, i) => p === c.parents[i])) continue;
    const raw = (await git(["cat-file", "commit", c.sha], opts)).stdout;
    const cut = raw.indexOf("\n\n");
    const message = cut >= 0 ? raw.slice(cut + 2) : "";
    const env = { ...opts.env, GIT_AUTHOR_NAME: who.name, GIT_AUTHOR_EMAIL: who.email, GIT_AUTHOR_DATE: c.ad, GIT_COMMITTER_NAME: who.name, GIT_COMMITTER_EMAIL: who.email, GIT_COMMITTER_DATE: c.cd };
    const { stdout } = await git(["commit-tree", `${c.sha}^{tree}`, ...parents.flatMap((p) => ["-p", p])], { ...opts, env, input: message });
    made.set(c.sha, stdout.trim());
  }
  const tip = commits.at(-1).sha;
  const next = made.get(tip);
  if (!next) return [];
  // Compare-and-swap: a commit the chat made meanwhile fails this instead of being lost.
  await git(["update-ref", "-m", "push: commits carry the pusher's identity", ref, next, tip], opts);
  return [...made].map(([from, to]) => ({ from: from.slice(0, 12), to: to.slice(0, 12) }));
}

// Git LFS. A commit that adds an LFS-tracked file carries only its pointer; the object itself has to
// reach GitLab's LFS store before `git push`, or GitLab refuses the push («LFS objects are missing»).
// The repo's own pre-push hook would do that, but hooks never run here (core.hooksPath=/dev/null), so
// the broker uploads the objects itself with `git lfs push`, under the same header as the push, set
// for that one command (git-lfs reads http.<url>.extraHeader). No filter.lfs.* config is needed or
// written anywhere: the repo's own config may not set one (PLANTED), and the clones keep pointers.
// GRIFFIN_LFS_MAX_BYTES caps a single object (default 2 GiB).
const LFS_MAX_BYTES = (env = process.env) => {
  const n = Number(env.GRIFFIN_LFS_MAX_BYTES);
  return Number.isFinite(n) && n > 0 ? n : 2 * 1024 ** 3;
};
const OID = /^[0-9a-f]{64}$/;
const mb = (bytes) => `${(bytes / 1024 ** 2).toFixed(1)} MB`;
// Several minutes per GB, never under ten.
export const lfsTimeoutMs = (bytes) => Math.max(10 * 60_000, Math.ceil((bytes / 1024 ** 3) * 6 * 60_000) + 5 * 60_000);

/** The objects `git lfs push --dry-run` would upload: [{oid, path}]. */
export function parseLfsDryRun(out) {
  const objects = [];
  for (const line of String(out).split("\n")) {
    const m = /^push ([0-9a-f]{64}) => (.+)$/.exec(line.trim());
    if (m && !objects.some((o) => o.oid === m[1])) objects.push({ oid: m[1], path: m[2] });
  }
  return objects;
}

/** Text from git-lfs with every credential taken out: the token, its header, any Basic/Bearer value
 *  (GitLab hands out its own in batch responses), Authorization/Private-Token headers and JSON fields. */
export function redactLfs(text, secrets = []) {
  let out = String(text || "");
  for (const s of secrets.filter((x) => x && x.length >= 6)) out = out.split(s).join("***");
  return out
    .replace(/\b(Basic|Bearer|RemoteAuth|Token)\s+[A-Za-z0-9+/=._~:-]+/gi, "$1 ***")
    .replace(/^([<>]?\s*(?:Authorization|Private-Token|Job-Token|X-Gitlab-[\w-]*Token)\s*:\s*).*$/gim, "$1***")
    .replace(/("(?:Authorization|Private-Token|token|access_token)"\s*:\s*")[^"]*/gi, "$1***")
    .replace(/glpat-[A-Za-z0-9_-]+/g, "glpat-***")
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, "***");
}

/**
 * git-lfs's failure as the agent should read it: the HTTP status it got, GitLab's own message, and the
 * last ~40 lines of the trace (GIT_TRACE + GIT_CURL_VERBOSE), all without a credential. A project
 * with LFS off is said plainly.
 */
export function lfsError(error, secrets = [], lead = "the LFS upload failed, so nothing was pushed") {
  const raw = typeof error === "string" ? error : `${error?.stdout || ""}\n${error?.stderr || ""}`.trim() || String(error?.message || "");
  const text = redactLfs(raw || "git lfs failed", secrets);
  const lines = text.split(/\r?\n/).map((l) => l.trimEnd()).filter((l) => l.trim());
  const statuses = [...text.matchAll(/^<\s*HTTP\/[\d.]+\s+(\d{3})|HTTP: (\d{3})/gm)].map((m) => Number(m[1] || m[2]));
  const failed = statuses.filter((n) => n >= 400);
  const status = failed.at(-1) ?? null;
  const said = [...lines].reverse().find((l) => /"message"\s*:|\berror\b|Client error|Server error|fatal/i.test(l) && !/^\d\d:\d\d:\d\d\.\d+ trace/.test(l)) || lines.at(-1) || "";
  const tail = lines.slice(-40).join("\n").slice(-6000);
  if (/LFS (is )?(not enabled|disabled)|lfs.*(not enabled|disabled)|Not Implemented/i.test(text) || status === 501) {
    return `Git LFS is not enabled on this GitLab project: enable Git LFS in the project's settings (Settings → General → Visibility, project features, permissions → Git Large File Storage), then push again.${status ? ` (HTTP ${status})` : ""} git-lfs said: ${said.slice(-300)}`;
  }
  return `${lead}${status ? ` (HTTP ${status})` : ""}: ${said.slice(-400)}${lines.length > 1 ? `\n--- git-lfs trace, last ${Math.min(40, lines.length)} lines, credentials removed ---\n${tail}` : ""}`;
}

export function createRepoTools({ vault, host = "", root = genv("REPOS_ROOT", "/workspace/repos"), git = run, fetchImpl = fetch, defaultPush = pushToDefault(), authorFix = authorFixOn(), lfsMaxBytes = LFS_MAX_BYTES() }) {
  const HOST = String(host || "").replace(/\/+$/, "");
  async function env(write = false) {
    if (!HOST) throw new ToolInputError("no GitLab configured (site.gitlab.url)");
    const token = await gitlabToken(vault, write);
    return {
      ...process.env,
      GIT_TERMINAL_PROMPT: "0",
      GIT_CONFIG_COUNT: "3",
      GIT_CONFIG_KEY_0: `http.${HOST}/.extraHeader`,
      GIT_CONFIG_VALUE_0: `Authorization: Basic ${Buffer.from(`oauth2:${token}`).toString("base64")}`,
      GIT_CONFIG_KEY_1: "safe.directory",
      GIT_CONFIG_VALUE_1: "*",
      // A repo's hooks never run here, beside the vault.
      GIT_CONFIG_KEY_2: "core.hooksPath",
      GIT_CONFIG_VALUE_2: "/dev/null",
      // Checkouts keep LFS pointers; real files come only from an explicit `lfs: true` (lfsFetch).
      GIT_LFS_SKIP_SMUDGE: "1",
    };
  }
  // The env git-lfs runs with. The token's header is scoped to the project's LFS API (…/info/lfs, also
  // set as lfs.url so the two always agree) instead of the whole host: GitLab's batch response gives
  // each upload/download its own Authorization header, and a host-wide extraHeader went out beside it
  // on the PUT to …/gitlab-lfs/objects — two Authorization headers, HTTP 400 (2026-12-11, dorsa).
  // No lock check (a server call per push, not a rule of ours), no credential helper or prompt, and
  // with `trace` git-lfs's own trace for lfsError.
  const LFS_TRACE = { GIT_TRACE: "1", GIT_CURL_VERBOSE: "1" };
  const withLfs = (base, lfsUrl, { trace = false } = {}) => {
    const n = Number(base.GIT_CONFIG_COUNT);
    return {
      ...base,
      ...(lfsUrl ? { GIT_CONFIG_KEY_0: `http.${lfsUrl}.extraHeader` } : {}),
      GIT_CONFIG_COUNT: String(n + (lfsUrl ? 2 : 1)),
      [`GIT_CONFIG_KEY_${n}`]: "lfs.locksverify",
      [`GIT_CONFIG_VALUE_${n}`]: "false",
      ...(lfsUrl ? { [`GIT_CONFIG_KEY_${n + 1}`]: "lfs.url", [`GIT_CONFIG_VALUE_${n + 1}`]: lfsUrl } : {}),
      GIT_ASKPASS: "/bin/false",
      ...(trace ? LFS_TRACE : {}),
    };
  };
  // The LFS API of the clone's origin: <origin>.git/info/lfs. The token only ever goes to this GitLab,
  // so an http(s) origin elsewhere is refused; a local path (a test's bare repo) needs no header.
  async function lfsUrlOf(cwd) {
    const url = (await git(["remote", "get-url", "origin"], { cwd, env: process.env, timeout: 10_000 })).stdout.trim();
    if (!/^https?:\/\//i.test(url)) return null;
    if (!url.startsWith(`${HOST}/`) || /\s|@/.test(url)) throw new ToolInputError("origin is not a project of this install's GitLab; its LFS objects are not sent from here");
    return `${url.replace(/\/+$/, "").replace(/(\.git)?$/, ".git")}/info/lfs`;
  }
  // What git-lfs printed for a person: its progress/summary lines, never the trace (whose lines may
  // run on after a JSON body, so any line mentioning the trace is dropped). Nothing left: "".
  const summaryOf = (out) => {
    const lines = `${out.stdout}\n${out.stderr}`
      .split(/[\r\n]+/)
      .map((l) => l.trim())
      .filter((l) => l && !/trace git-lfs:|^\d\d:\d\d:\d\d\.\d+ /.test(l) && !/^[<>{}*\["]/.test(l));
    const progress = lines.filter((l) => /(Uploading|Downloading) LFS objects|Fetching|done\b/i.test(l));
    return (progress.length ? progress : lines).slice(-3).join("\n").slice(-500);
  };
  const secretsOf = (base) => {
    const header = String(base.GIT_CONFIG_VALUE_0 || "");
    const b64 = header.replace(/^Authorization: Basic /, "");
    const token = b64 ? Buffer.from(b64, "base64").toString().replace(/^oauth2:/, "") : "";
    return [header, b64, token];
  };

  // Does the branch tip declare any LFS path? A repo that does not never runs git-lfs (its push is
  // exactly what it was before LFS support).
  async function declaresLfs(cwd, ref) {
    const out = await git(["grep", "-l", "-e", "filter=lfs", ref, "--", ".gitattributes", ":(glob)**/.gitattributes"], { cwd, env: process.env, timeout: 20_000 }).catch(() => ({ stdout: "" }));
    return String(out.stdout).split("\n").some((line) => line.trim().endsWith(".gitattributes"));
  }

  // Uploads the LFS objects `ref`'s new commits point at, before the push. Returns a summary for the
  // tool result, or {} when there is nothing to upload. Throws (and the caller does not push) when an
  // object is missing here, over the size cap, or the upload fails.
  async function lfsPush(cwd, ref, base) {
    if (!(await declaresLfs(cwd, ref))) return {};
    const lfsUrl = await lfsUrlOf(cwd);
    const lfsEnv = withLfs(base, lfsUrl);
    await git(["lfs", "version"], { cwd, env: lfsEnv, timeout: 20_000 }).catch(() => {
      throw new Error("this branch uses Git LFS but git-lfs is not installed in the broker; rebuild the broker image");
    });
    const dry = await git(["lfs", "push", "--dry-run", "origin", ref], { cwd, env: lfsEnv, timeout: 120_000 });
    const objects = parseLfsDryRun(`${dry.stdout}\n${dry.stderr}`);
    if (!objects.length) return {};
    const common = path.resolve(cwd, (await git(["rev-parse", "--git-common-dir"], { cwd, env: process.env, timeout: 20_000 })).stdout.trim());
    let bytes = 0;
    for (const o of objects) {
      if (!OID.test(o.oid)) throw new Error(`unexpected LFS object id for ${o.path}`);
      const file = path.join(common, "lfs", "objects", o.oid.slice(0, 2), o.oid.slice(2, 4), o.oid);
      let size;
      try {
        size = fs.statSync(file).size;
      } catch {
        throw new ToolInputError(`the LFS object of ${o.path} is not in this clone's LFS store, so it cannot be uploaded; commit the file where git-lfs is available (git lfs track + add), then push again`);
      }
      if (size > lfsMaxBytes) throw new ToolInputError(`${o.path} is ${mb(size)}, over this install's LFS limit of ${mb(lfsMaxBytes)} per file (GRIFFIN_LFS_MAX_BYTES); nothing was pushed`);
      bytes += size;
    }
    let out;
    try {
      out = await git(["lfs", "push", "origin", ref], { cwd, env: { ...lfsEnv, ...LFS_TRACE }, timeout: lfsTimeoutMs(bytes) });
    } catch (error) {
      throw new Error(lfsError(error, secretsOf(base)));
    }
    return { lfs: { objects: objects.length, bytes, size: mb(bytes), files: objects.slice(0, 20).map((o) => o.path), output: summaryOf(out) } };
  }

  // `lfs: true` on clone/fetch: the LFS objects of the checked-out ref go into the clone's shared LFS
  // store (.git/lfs/objects), where every chat worktree's `git lfs checkout` finds them. The clone's
  // own files stay pointers, so it never looks modified to the git that has no LFS filter.
  async function lfsFetch(cwd, base) {
    try {
      const out = await git(["lfs", "fetch", "origin"], { cwd, env: withLfs(base, await lfsUrlOf(cwd), { trace: true }), timeout: 60 * 60_000 });
      return { lfs: { fetched: true, output: summaryOf(out), note: "objects are in the clone's LFS store; in a chat worktree `git lfs checkout` swaps the pointers for the files" } };
    } catch (error) {
      return { lfs: { fetched: false, error: lfsError(error, secretsOf(base), "git lfs fetch failed") } };
    }
  }
  const repoDir = (repo) => {
    if (!NAME.test(String(repo || "")) || repo === "_wt") throw new ToolInputError("invalid repo name");
    const dir = path.join(root, repo);
    if (!fs.existsSync(path.join(dir, ".git"))) throw new ToolInputError(`no repo ${repo} under ${root}`);
    return dir;
  };

  async function originProject(repo) {
    const { stdout: url } = await git(["remote", "get-url", "origin"], { cwd: repoDir(repo), env: process.env, timeout: 10_000 });
    if (!HOST) throw new ToolInputError("no GitLab configured (site.gitlab.url)");
    const hostname = new URL(HOST).host.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const project = new RegExp(`${hostname}[:/](.+?)(\\.git)?\\s*$`).exec(url.trim())?.[1];
    if (!project || !PROJECT.test(project)) throw new ToolInputError("origin is not a GitLab project of this instance");
    return project;
  }
  async function projectApi(project) {
    const token = await gitlabToken(vault, true);
    return async (p, init = {}) => {
      const r = await fetchImpl(`${HOST}/api/v4/projects/${encodeURIComponent(project)}${p}`, { ...init, headers: { "PRIVATE-TOKEN": token, "Content-Type": "application/json" }, signal: AbortSignal.timeout(30_000) });
      if (!r.ok) throw new Error(`GitLab ${p} http_${r.status}: ${(await r.text()).slice(0, 200)}`);
      return r.json();
    };
  }
  // Who the write token is, as git should name them: /user; a token without read_user still knows
  // its own user id (/personal_access_tokens/self), and the public profile gives the name — the email
  // is then GitLab's private commit address for that user. Cached an hour, a miss five minutes.
  let pusherCache = { at: 0, value: null };
  async function pusher() {
    if (Date.now() - pusherCache.at < (pusherCache.value ? 3_600_000 : 300_000)) return pusherCache.value;
    let value = null;
    try {
      const token = await gitlabToken(vault, true);
      const get = async (p) => {
        const r = await fetchImpl(`${HOST}/api/v4${p}`, { headers: { "PRIVATE-TOKEN": token }, signal: AbortSignal.timeout(20_000) });
        return r.ok ? r.json() : null;
      };
      const me = await get("/user");
      if (me?.name && (me.commit_email || me.email)) value = { name: me.name, email: me.commit_email || me.email };
      else {
        const self = await get("/personal_access_tokens/self");
        const user = self?.user_id ? await get(`/users/${self.user_id}`) : null;
        if (user?.name && user.username) value = { name: user.name, email: user.public_email || `${user.id}-${user.username}@users.noreply.${new URL(HOST).host}` };
      }
    } catch {
      /* unknown: asked again in five minutes */
    }
    pusherCache = { at: Date.now(), value };
    return value;
  }

  // The branch's own commits as the token's user, before git sends them (fixAuthors).
  async function asPusher(cwd, branch, env) {
    if (!authorFix) return {};
    const who = await pusher();
    if (!who) return { authorCheck: "skipped: the token's GitLab user could not be read" };
    const rewritten = await fixAuthors(git, { cwd, env, timeout: 60_000 }, `refs/heads/${branch}`, who);
    return rewritten.length ? { author: `${who.name} <${who.email}>`, rewritten } : {};
  }

  // A pushed chat branch as a Draft MR (one per branch: an open one is returned, not duplicated).
  // Merging stays with a person — this never merges.
  async function openDraft(args) {
    const project = await originProject(args.repo);
    const api = await projectApi(project);
    const open = await api(`/merge_requests?state=opened&source_branch=${encodeURIComponent(args.branch)}`);
    if (open?.[0]) return { iid: open[0].iid, webUrl: open[0].web_url, project, existing: true };
    const info = await api("");
    const title = /^draft:/i.test(args.mrTitle) ? String(args.mrTitle) : `Draft: ${args.mrTitle}`;
    const created = await api("/merge_requests", { method: "POST", body: JSON.stringify({ source_branch: args.branch, target_branch: info.default_branch || "main", title, description: String(args.mrDescription || ""), remove_source_branch: true }) });
    return { iid: created.iid, webUrl: created.web_url, project, existing: false };
  }

  return {
    git_clone: {
      description:
        "Clone a GitLab project (group/name) into the repos folder so chats can work on it (each chat gets its own worktree and branch). name defaults to the project's last path part. Never overwrites an existing folder. Git LFS files are checked out as pointers; lfs:true also downloads their objects.",
      inputSchema: {
        type: "object",
        properties: {
          project: { type: "string", maxLength: 255 },
          name: { type: "string", maxLength: 100 },
          lfs: { type: "boolean", description: "also download the Git LFS objects of the default branch into the clone's LFS store (the checkout keeps pointers; in a chat worktree `git lfs checkout` swaps them for the files)" },
        },
        required: ["project"],
        additionalProperties: false,
      },
      async execute(args) {
        const project = String(args.project || "").replace(/\.git$/, "").replace(/^\/+|\/+$/g, "");
        if (!PROJECT.test(project) || project.includes("..")) throw new ToolInputError("project must look like group/name");
        const name = args.name || project.split("/").at(-1);
        if (!NAME.test(name) || name === "_wt") throw new ToolInputError("invalid name");
        const dir = path.join(root, name);
        if (fs.existsSync(dir)) throw new ToolInputError(`${name} already exists under ${root}`);
        fs.mkdirSync(root, { recursive: true });
        await git(["clone", "-q", `${HOST}/${project}.git`, dir], { cwd: root, env: await env(), timeout: 10 * 60_000 });
        const { stdout } = await git(["rev-parse", "--abbrev-ref", "HEAD"], { cwd: dir, env: await env(), timeout: 20_000 });
        const lfs = args.lfs ? await lfsFetch(dir, await env()) : {};
        return { repo: name, project, defaultBranch: stdout.trim(), path: dir, ...lfs, source: "git clone" };
      },
    },

    git_fetch: {
      description:
        "Fetch origin for one of the repos (refreshes the branches new chat worktrees start from). update:true also fast-forwards the clone's own checkout when it is clean (never a merge, never a reset).",
      inputSchema: {
        type: "object",
        properties: {
          repo: { type: "string", maxLength: 100 },
          update: { type: "boolean" },
          lfs: { type: "boolean", description: "also download the Git LFS objects of the clone's checked-out branch into its LFS store (files stay pointers until `git lfs checkout` in a worktree)" },
        },
        required: ["repo"],
        additionalProperties: false,
      },
      async execute(args) {
        const cwd = repoDir(args.repo);
        const opts = { cwd, env: await env(), timeout: 120_000 };
        await git(["fetch", "-q", "--prune", "origin"], opts);
        const lfs = args.lfs ? await lfsFetch(cwd, opts.env) : {};
        if (!args.update) return { repo: args.repo, fetched: true, ...lfs, source: "git fetch" };
        const dirty = (await git(["status", "--porcelain", "--untracked-files=no"], opts)).stdout.trim();
        if (dirty) return { repo: args.repo, fetched: true, updated: false, reason: "local changes in the clone", ...lfs, source: "git fetch" };
        // A checkout an agent left on its own branch (detached, no upstream, or with commits of its own)
        // is its work: fetched, not moved. It was logged as an error every 10 minutes on six installs (2026-10-21).
        const skip = (reason) => ({ repo: args.repo, fetched: true, updated: false, reason, ...lfs, source: "git fetch" });
        const upstream = await git(["rev-parse", "--abbrev-ref", "@{upstream}"], opts).catch(() => null);
        if (!upstream) return skip("the checkout is not on a branch that tracks origin");
        if (await git(["merge-base", "--is-ancestor", "HEAD", "@{upstream}"], opts).then(() => false, () => true)) return skip("the checkout has commits of its own");
        await git(["merge", "-q", "--ff-only", "@{upstream}"], opts);
        const head = (await git(["rev-parse", "--short", "HEAD"], opts)).stdout.trim();
        return { repo: args.repo, fetched: true, updated: true, head, ...lfs, source: "git fetch + ff" };
      },
    },

    git_push: {
      description:
        "Push a chat's own branch (<your name>/<id>) of a repo to GitLab — never another branch, never --force. Commits origin does not have yet go out under the token's own GitLab name (re-made before the push when they say someone else; the answer lists them). Git LFS objects the new commits point at are uploaded first (nothing is pushed if that fails; one file may not exceed the install's LFS limit). Returns git's output, which carries the link to open a merge request.",
      inputSchema: {
        type: "object",
        properties: {
          repo: { type: "string", maxLength: 100 },
          branch: { type: "string", maxLength: 100 },
          mrTitle: { type: "string", maxLength: 200, description: "also open a Draft merge request to the default branch with this title (or return the open one for this branch)" },
          mrDescription: { type: "string", maxLength: 20_000 },
          toDefault: { type: "boolean", description: "push the branch's commits straight onto the project's default branch instead (fast-forward only, never force); only for projects this install allows, refused otherwise" },
        },
        required: ["repo", "branch"],
        additionalProperties: false,
      },
      async execute(args) {
        if (!CHAT_BRANCH.test(String(args.branch || ""))) throw new ToolInputError("only a chat branch (<name>/<id8>) can be pushed");
        if (args.toDefault) {
          const project = await originProject(args.repo);
          if (!defaultPush.has(project)) throw new ToolInputError(`${project} is not allowed to take pushes onto its default branch on this install (GRIFFIN_PUSH_TO_DEFAULT); push the chat branch and open an MR`);
          const target = (await (await projectApi(project))("")).default_branch;
          if (!target || !/^[A-Za-z0-9._\/-]{1,100}$/.test(target)) throw new Error(`${project} has no usable default branch`);
          const fixed = await asPusher(repoDir(args.repo), args.branch, await env(true));
          const lfs = await lfsPush(repoDir(args.repo), `refs/heads/${args.branch}`, await env(true));
          const { stdout, stderr } = await git(["push", "--porcelain", "origin", `refs/heads/${args.branch}:refs/heads/${target}`], { cwd: repoDir(args.repo), env: await env(true), timeout: 180_000 });
          return { repo: args.repo, branch: args.branch, pushed: true, target, project, ...fixed, ...lfs, output: `${stdout}${stderr}`.trim().slice(-1500), source: "git push" };
        }
        const fixed = await asPusher(repoDir(args.repo), args.branch, await env(true));
        // LFS objects first: a failed upload throws here, and the branch is not pushed.
        const lfs = await lfsPush(repoDir(args.repo), `refs/heads/${args.branch}`, await env(true));
        const { stdout, stderr } = await git(["push", "--porcelain", "origin", `refs/heads/${args.branch}:refs/heads/${args.branch}`], {
          cwd: repoDir(args.repo),
          env: await env(true),
          timeout: 180_000,
        });
        const mr = /https:\/\/\S+merge_requests\/new\S*/.exec(stderr)?.[0] || null;
        const opened = args.mrTitle ? await openDraft(args) : null;
        return { repo: args.repo, branch: args.branch, pushed: true, mergeRequestUrl: opened?.webUrl || mr, ...(opened ? { mergeRequest: opened } : {}), ...fixed, ...lfs, output: `${stdout}${stderr}`.trim().slice(-1500), source: "git push" };
      },
    },
  };
}
