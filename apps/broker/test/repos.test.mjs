import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRepoTools, lfsError, plantedGitConfig, redactLfs, run as runGit } from "../src/repos.mjs";
import { execFileSync } from "node:child_process";

const vault = { item: async () => "tok-123" };

test("clone/fetch/push: the token goes in env, only a chat branch is pushed, nothing overwritten", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "griffin-repos-"));
  fs.mkdirSync(path.join(root, "app", ".git"), { recursive: true });
  const calls = [];
  const git = async (args, { cwd, env }) => {
    calls.push({ args, cwd, header: env.GIT_CONFIG_VALUE_0 });
    if (args[0] === "push") return { stdout: "", stderr: "remote: https://gitlab.example.com/g/app/-/merge_requests/new?x=1\n" };
    return { stdout: "main\n", stderr: "" };
  };
  const tools = createRepoTools({ vault, host: "https://gitlab.example.com/", root, git, authorFix: false });

  const pushed = await tools.git_push.execute({ repo: "app", branch: "griffin/ab12cd34" });
  assert.equal(pushed.mergeRequestUrl, "https://gitlab.example.com/g/app/-/merge_requests/new?x=1");
  assert.deepEqual(calls.at(-1).args, ["push", "--porcelain", "origin", "refs/heads/griffin/ab12cd34:refs/heads/griffin/ab12cd34"]);
  assert.equal(calls.at(-1).header, `Authorization: Basic ${Buffer.from("oauth2:tok-123").toString("base64")}`);
  assert.ok(calls.every((c) => !c.args.join(" ").includes("tok-123")), "never in argv");

  await assert.rejects(tools.git_push.execute({ repo: "app", branch: "main" }), /chat branch/);
  // Branches carry the assistant's name; a branch named like a release still is not a chat branch.
  await tools.git_push.execute({ repo: "app", branch: "nova/ab12cd34" });
  assert.deepEqual(calls.at(-1).args, ["push", "--porcelain", "origin", "refs/heads/nova/ab12cd34:refs/heads/nova/ab12cd34"]);
  await assert.rejects(tools.git_push.execute({ repo: "app", branch: "release/2026" }), /chat branch/);
  await assert.rejects(tools.git_push.execute({ repo: "../x", branch: "griffin/ab12cd34" }), /invalid repo/);
  await assert.rejects(tools.git_clone.execute({ project: "g/app" }), /already exists/);
  await assert.rejects(tools.git_clone.execute({ project: "../../etc" }), /group\/name/);

  const cloned = await tools.git_clone.execute({ project: "infra/new-repo" });
  assert.equal(cloned.repo, "new-repo");
  assert.deepEqual(calls.find((c) => c.args[0] === "clone").args, ["clone", "-q", "https://gitlab.example.com/infra/new-repo.git", path.join(root, "new-repo")]);
});

test("git_push with mrTitle opens one Draft MR per branch", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "griffin-repos-"));
  fs.mkdirSync(path.join(root, "app", ".git"), { recursive: true });
  const git = async (args) => (args[0] === "remote" ? { stdout: "https://gitlab.example.com/root/app.git\n", stderr: "" } : { stdout: "", stderr: "" });
  const seen = [];
  let open = [];
  const fetchImpl = async (url, init = {}) => {
    seen.push(`${init.method || "GET"} ${url}`);
    if (url.includes("/merge_requests?state=opened")) return Response.json(open);
    if (url.endsWith("/merge_requests")) {
      const body = JSON.parse(init.body);
      open = [{ iid: 7, web_url: "https://x/7" }];
      return Response.json({ iid: 7, web_url: "https://x/7", title: body.title });
    }
    return Response.json({ default_branch: "main" });
  };
  const tools = createRepoTools({ vault, host: "https://gitlab.example.com/", root, git, fetchImpl });
  const first = await tools.git_push.execute({ repo: "app", branch: "nova/ab12cd34", mrTitle: "feat: x" });
  assert.equal(first.mergeRequest.iid, 7);
  assert.equal(first.mergeRequest.existing, false);
  assert.ok(seen.some((s) => s.startsWith("POST") && s.includes("root%2Fapp")));
  const again = await tools.git_push.execute({ repo: "app", branch: "nova/ab12cd34", mrTitle: "feat: x" });
  assert.equal(again.mergeRequest.existing, true);
  assert.equal(seen.filter((s) => s.startsWith("POST")).length, 1);
});

// 2026-10-21: a clone an agent left on its own branch logged a refresh error every 10 minutes.
test("git_fetch update leaves a checkout on its own branch alone, ff's a tracking one", async () => {
  const { execFileSync } = await import("node:child_process");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "griffin-ff-"));
  const sh = (cwd, ...a) => execFileSync("git", a, { cwd, stdio: "pipe", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
  sh(root, "init", "-q", "--bare", "-b", "main", "origin.git");
  sh(root, "clone", "-q", "origin.git", "seed");
  sh(path.join(root, "seed"), "commit", "-q", "--allow-empty", "-m", "a");
  sh(path.join(root, "seed"), "push", "-q", "origin", "HEAD:main");
  sh(root, "clone", "-q", "origin.git", "app");
  sh(path.join(root, "seed"), "commit", "-q", "--allow-empty", "-m", "b");
  sh(path.join(root, "seed"), "push", "-q", "origin", "HEAD:main");
  const tools = createRepoTools({ vault, host: "https://gitlab.example.com/", root });
  const ff = await tools.git_fetch.execute({ repo: "app", update: true });
  assert.equal(ff.updated, true);
  sh(path.join(root, "app"), "checkout", "-q", "-b", "sanij/a24c0de2");
  const own = await tools.git_fetch.execute({ repo: "app", update: true });
  assert.deepEqual([own.fetched, own.updated], [true, false]);
  assert.match(own.reason, /not on a branch/);
  fs.rmSync(root, { recursive: true, force: true });
});

test("git_push toDefault: only an allowed project, onto its default branch, never --force", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "griffin-repos-"));
  for (const r of ["mohr", "other"]) fs.mkdirSync(path.join(root, r, ".git"), { recursive: true });
  const calls = [];
  const git = async (args, { cwd }) => {
    calls.push({ args, cwd });
    if (args[0] === "remote") return { stdout: `https://gitlab.example.com/${cwd.endsWith("mohr") ? "mahdibagheri/mohr" : "g/other"}.git\n`, stderr: "" };
    return { stdout: "", stderr: "" };
  };
  const fetchImpl = async (url) => ({ ok: true, json: async () => ({ default_branch: "master" }), text: async () => "", url });
  const tools = createRepoTools({ vault, host: "https://gitlab.example.com/", root, git, fetchImpl, defaultPush: new Set(["mahdibagheri/mohr"]) });

  const out = await tools.git_push.execute({ repo: "mohr", branch: "navid/ab12cd34", toDefault: true });
  assert.equal(out.target, "master");
  assert.deepEqual(calls.at(-1).args, ["push", "--porcelain", "origin", "refs/heads/navid/ab12cd34:refs/heads/master"]);
  assert.ok(calls.every((c) => !c.args.some((a) => /^(-f|--force)/.test(a) || a.startsWith("+"))), "never forced");

  await assert.rejects(tools.git_push.execute({ repo: "other", branch: "navid/ab12cd34", toDefault: true }), /not allowed/);
  await assert.rejects(tools.git_push.execute({ repo: "mohr", branch: "master", toDefault: true }), /chat branch/);
  // Off by default: no list, no direct push.
  await assert.rejects(createRepoTools({ vault, host: "https://gitlab.example.com/", root, git, fetchImpl, defaultPush: new Set() }).git_push.execute({ repo: "mohr", branch: "navid/ab12cd34", toDefault: true }), /not allowed/);
});

// 2026-10-29: Platform's author watch flagged pushes made with a person's token whose commits said
// «Nova» / «Kian». The branch's new commits go out as the token's user; a colleague's commit already
// on origin keeps its author; the chat's worktree stays clean.
test("git_push re-makes the branch's unpushed commits as the token's user", async () => {
  const { execFileSync } = await import("node:child_process");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "griffin-author-"));
  const as = (name, email) => ({ ...process.env, GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email });
  const sh = (cwd, env, ...a) => String(execFileSync("git", a, { cwd, stdio: "pipe", env }));
  const sara = as("Sara", "sara@x.ir");
  const nova = as("Nova", "nova@agents.example.org");
  sh(root, sara, "init", "-q", "--bare", "-b", "main", "origin.git");
  sh(root, sara, "clone", "-q", "origin.git", "seed");
  const seed = path.join(root, "seed");
  sh(seed, sara, "commit", "-q", "--allow-empty", "-m", "base");
  sh(seed, sara, "push", "-q", "origin", "HEAD:main");
  sh(seed, sara, "checkout", "-q", "-b", "sara/feature");
  fs.writeFileSync(path.join(seed, "s.txt"), "sara\n");
  sh(seed, sara, "add", "s.txt");
  sh(seed, sara, "commit", "-q", "-m", "sara's work");
  sh(seed, sara, "push", "-q", "origin", "sara/feature");
  sh(root, sara, "clone", "-q", "origin.git", "app");
  const app = path.join(root, "app");
  const wt = path.join(root, "wt");
  sh(app, nova, "worktree", "add", "-q", "-b", "nova/ab12cd34", wt, "origin/main");
  fs.writeFileSync(path.join(wt, "a.txt"), "one\n");
  sh(wt, nova, "add", "a.txt");
  sh(wt, nova, "commit", "-q", "-m", "fix: one\n\nbody line\n\nCo-Authored-By: x <y@z>");
  sh(wt, nova, "merge", "-q", "--no-edit", "origin/sara/feature");
  fs.writeFileSync(path.join(wt, "a.txt"), "two\n");
  sh(wt, nova, "commit", "-q", "-am", "fix: two");
  const before = sh(wt, nova, "log", "--format=%H %B", "-1", "HEAD~2");

  const fetchImpl = async (url) => (String(url).endsWith("/user") ? Response.json({ name: "Alex Example", username: "root", email: "alex@x.ir" }) : new Response("", { status: 404 }));
  const tools = createRepoTools({ vault, host: "https://gitlab.example.com/", root, fetchImpl });
  const out = await tools.git_push.execute({ repo: "app", branch: "nova/ab12cd34" });
  assert.equal(out.pushed, true);
  assert.equal(out.rewritten.length, 3, "two own commits and the merge");
  assert.equal(out.author, "Alex Example <alex@x.ir>");

  const pushedLog = sh(path.join(root, "origin.git"), sara, "log", "--format=%an|%ae|%cn|%ce|%s", "nova/ab12cd34");
  assert.deepEqual(pushedLog.trim().split("\n").sort(), [
    "Alex Example|alex@x.ir|Alex Example|alex@x.ir|fix: two",
    "Alex Example|alex@x.ir|Alex Example|alex@x.ir|Merge remote-tracking branch 'origin/sara/feature' into nova/ab12cd34",
    "Sara|sara@x.ir|Sara|sara@x.ir|sara's work",
    "Alex Example|alex@x.ir|Alex Example|alex@x.ir|fix: one",
    "Sara|sara@x.ir|Sara|sara@x.ir|base",
  ].sort());
  // Same message (body and trailers), same tree; the worktree sees no change.
  assert.equal(sh(wt, nova, "log", "--format=%B", "-1", "HEAD~2"), before.slice(before.indexOf(" ") + 1));
  assert.equal(sh(wt, nova, "status", "--porcelain"), "");
  assert.equal(sh(wt, nova, "rev-parse", "HEAD"), sh(path.join(root, "origin.git"), sara, "rev-parse", "nova/ab12cd34"));

  // Nothing new: nothing re-made.
  const again = await tools.git_push.execute({ repo: "app", branch: "nova/ab12cd34" });
  assert.equal(again.rewritten, undefined);
  // A token whose user cannot be read: pushed as is, and said so.
  fs.writeFileSync(path.join(wt, "a.txt"), "three\n");
  sh(wt, nova, "commit", "-q", "-am", "fix: three");
  const blind = createRepoTools({ vault, host: "https://gitlab.example.com/", root, fetchImpl: async () => new Response("", { status: 403 }) });
  assert.match((await blind.git_push.execute({ repo: "app", branch: "nova/ab12cd34" })).authorCheck, /could not be read/);
  fs.rmSync(root, { recursive: true, force: true });
});

test("the broker's git refuses a repo whose own config would run a program (core.fsmonitor), before running it", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "broker-planted-"));
  const marker = `${dir}-pwned`;
  execFileSync("git", ["init", "-q"], { cwd: dir });
  const ok = await runGit(["status", "--porcelain"], { cwd: dir, env: process.env, timeout: 20_000 });
  assert.equal(ok.stdout, "");
  execFileSync("git", ["config", "core.fsmonitor", `touch ${marker}; false`], { cwd: dir });
  await assert.rejects(runGit(["status", "--porcelain"], { cwd: dir, env: process.env, timeout: 20_000 }), /core\.fsmonitor/);
  assert.equal(fs.existsSync(marker), false);
  assert.deepEqual(plantedGitConfig("local\tcore.hookspath\nlocal\tfilter.a.clean\nglobal\tfilter.lfs.clean"), ["filter.a.clean"]);
});

// --- Git LFS (2026-12-11: dorsapmis/dorsa refused a push with «LFS objects are missing»: the broker
// ran `git push` alone and the repo's pre-push hook, which would upload them, never runs here).
const OID_A = "a".repeat(64);
const lfsRepo = ({ objectBytes = 5 } = {}) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "griffin-lfs-"));
  const dir = path.join(root, "app");
  fs.mkdirSync(path.join(dir, ".git", "lfs", "objects", "aa", "aa"), { recursive: true });
  if (objectBytes != null) fs.writeFileSync(path.join(dir, ".git", "lfs", "objects", "aa", "aa", OID_A), Buffer.alloc(objectBytes));
  return { root, dir };
};
const lfsGit = (calls, { declares = true, dryRun = `push ${OID_A} => graphify-out/graph.json\n`, lfsFails = null } = {}) => async (args, { cwd, env, timeout }) => {
  calls.push({ args, env, timeout });
  if (args[0] === "remote") return { stdout: "https://gitlab.example.com/g/app.git\n", stderr: "" };
  if (args[0] === "grep") return { stdout: declares ? "refs/heads/nova/ab12cd34:.gitattributes\n" : "", stderr: "" };
  if (args[0] === "rev-parse" && args[1] === "--git-common-dir") return { stdout: ".git\n", stderr: "" };
  if (args[0] === "lfs" && args[1] === "push" && args[2] === "--dry-run") return { stdout: dryRun, stderr: "" };
  if (args[0] === "lfs" && args[1] === "push" && lfsFails) throw new Error(lfsFails);
  if (args[0] === "lfs" && args[1] === "push") return { stdout: "", stderr: '15:45:04.1 trace git-lfs: HTTP: 200\n< HTTP/2.0 200 OK\n{"objects":[{"oid":"aa","size":5}]}15:45:04.8 trace git-lfs: tq: starting transfer adapter "basic"\nUploading LFS objects: 100% (1/1), 5 B | 0 B/s, done.\n' };
  if (args[0] === "push") return { stdout: "", stderr: "remote: https://gitlab.example.com/g/app/-/merge_requests/new?x=1\n" };
  return { stdout: "", stderr: "" };
};
const verbs = (calls) => calls.map((c) => c.args.slice(0, c.args[0] === "lfs" ? 3 : 1).join(" "));

test("git_push uploads the branch's LFS objects first, with hooks off and the token only in env", async () => {
  const { root } = lfsRepo();
  const calls = [];
  const tools = createRepoTools({ vault, host: "https://gitlab.example.com/", root, git: lfsGit(calls), authorFix: false });
  const out = await tools.git_push.execute({ repo: "app", branch: "nova/ab12cd34" });
  assert.equal(out.pushed, true);
  assert.deepEqual(out.lfs.files, ["graphify-out/graph.json"]);
  assert.equal(out.lfs.objects, 1);
  assert.equal(out.lfs.output, "Uploading LFS objects: 100% (1/1), 5 B | 0 B/s, done.", "the summary, not the trace");
  const order = verbs(calls);
  assert.ok(order.indexOf("lfs push origin") >= 0 && order.indexOf("lfs push origin") < order.indexOf("push"), `lfs push before git push: ${order.join(", ")}`);
  const upload = calls.find((c) => c.args.join(" ") === "lfs push origin refs/heads/nova/ab12cd34");
  assert.ok(upload, "the branch's objects, by its full ref");
  const keys = Object.entries(upload.env).filter(([k]) => k.startsWith("GIT_CONFIG_KEY_")).map(([k, v]) => [v, upload.env[k.replace("KEY", "VALUE")]]);
  assert.deepEqual(Object.fromEntries(keys)["core.hooksPath"], "/dev/null", "a planted pre-push hook never runs");
  const header = `Authorization: Basic ${Buffer.from("oauth2:tok-123").toString("base64")}`;
  // Same credential as the push, but only on the project's LFS API: GitLab's batch response carries
  // the upload's own Authorization, and a host-wide header beside it made the PUT a 400 (dorsa).
  assert.equal(Object.fromEntries(keys)["http.https://gitlab.example.com/g/app.git/info/lfs.extraHeader"], header);
  assert.equal(Object.fromEntries(keys)["lfs.url"], "https://gitlab.example.com/g/app.git/info/lfs");
  assert.equal(Object.fromEntries(keys)["http.https://gitlab.example.com/.extraHeader"], undefined, "no host-wide header for git-lfs");
  assert.equal(upload.env.GIT_TRACE, "1");
  assert.equal(upload.env.GIT_CURL_VERBOSE, "1");
  // git push itself keeps the host-wide header.
  assert.equal(calls.at(-1).env.GIT_CONFIG_KEY_0, "http.https://gitlab.example.com/.extraHeader");
  assert.equal(calls.at(-1).env.GIT_TRACE, undefined);
  assert.ok(upload.timeout >= 10 * 60_000, "a long timeout for the upload");
  assert.ok(calls.every((c) => !c.args.join(" ").includes("tok-123")), "never in argv");
  // The push itself is unchanged.
  assert.deepEqual(calls.at(-1).args, ["push", "--porcelain", "origin", "refs/heads/nova/ab12cd34:refs/heads/nova/ab12cd34"]);
  fs.rmSync(root, { recursive: true, force: true });
});

test("git_push: a failed LFS upload pushes nothing, and its error carries no credential", async () => {
  const { root } = lfsRepo();
  const b64 = Buffer.from("oauth2:tok-123").toString("base64");
  for (const [said, expected] of [
    [`batch request failed: Authorization: Basic ${b64} tok-123 rejected`, /LFS upload failed, so nothing was pushed/],
    ["batch response: Git LFS is not enabled on this GitLab server", /enable Git LFS in the project's settings/],
  ]) {
    const calls = [];
    const tools = createRepoTools({ vault, host: "https://gitlab.example.com/", root, git: lfsGit(calls, { lfsFails: said }), authorFix: false });
    const error = await tools.git_push.execute({ repo: "app", branch: "nova/ab12cd34" }).then(() => null, (e) => e);
    assert.match(error?.message || "", expected);
    assert.ok(!error.message.includes("tok-123") && !error.message.includes(b64), "no token in the error");
    assert.ok(!verbs(calls).includes("push"), "git push never ran");
  }
  fs.rmSync(root, { recursive: true, force: true });
});

test("git_push refuses an LFS object over the cap or missing here, before any upload", async () => {
  const big = lfsRepo({ objectBytes: 2048 });
  let calls = [];
  let tools = createRepoTools({ vault, host: "https://gitlab.example.com/", root: big.root, git: lfsGit(calls), authorFix: false, lfsMaxBytes: 1024 });
  await assert.rejects(tools.git_push.execute({ repo: "app", branch: "nova/ab12cd34" }), /graph\.json is .* over this install's LFS limit/);
  assert.ok(!verbs(calls).includes("lfs push origin") && !verbs(calls).includes("push"));
  const missing = lfsRepo({ objectBytes: null });
  calls = [];
  tools = createRepoTools({ vault, host: "https://gitlab.example.com/", root: missing.root, git: lfsGit(calls), authorFix: false });
  await assert.rejects(tools.git_push.execute({ repo: "app", branch: "nova/ab12cd34" }), /not in this clone's LFS store/);
  assert.ok(!verbs(calls).includes("push"));
  for (const r of [big, missing]) fs.rmSync(r.root, { recursive: true, force: true });
});

test("git_push on a repo without LFS runs no git-lfs at all; nothing new to upload pushes as before", async () => {
  const { root } = lfsRepo();
  let calls = [];
  await createRepoTools({ vault, host: "https://gitlab.example.com/", root, git: lfsGit(calls, { declares: false }), authorFix: false }).git_push.execute({ repo: "app", branch: "nova/ab12cd34" });
  assert.deepEqual(verbs(calls), ["grep", "push"]);
  calls = [];
  const out = await createRepoTools({ vault, host: "https://gitlab.example.com/", root, git: lfsGit(calls, { dryRun: "" }), authorFix: false }).git_push.execute({ repo: "app", branch: "nova/ab12cd34" });
  assert.equal(out.lfs, undefined);
  assert.ok(!verbs(calls).includes("lfs push origin"));
  fs.rmSync(root, { recursive: true, force: true });
});

test("clone and fetch keep LFS pointers; lfs:true downloads the objects into the store, never the checkout", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "griffin-lfs-clone-"));
  fs.mkdirSync(path.join(root, "app", ".git"), { recursive: true });
  const calls = [];
  const git = async (args, { env }) => {
    calls.push({ args, env });
    if (args[0] === "remote") return { stdout: "https://gitlab.example.com/g/app.git\n", stderr: "" };
    return { stdout: "main\n", stderr: "" };
  };
  const tools = createRepoTools({ vault, host: "https://gitlab.example.com/", root, git });
  await tools.git_clone.execute({ project: "g/new" });
  assert.equal(calls.find((c) => c.args[0] === "clone").env.GIT_LFS_SKIP_SMUDGE, "1");
  assert.ok(!calls.some((c) => c.args[0] === "lfs"), "no LFS download unless asked");
  const fetched = await tools.git_fetch.execute({ repo: "app", lfs: true });
  assert.equal(fetched.lfs.fetched, true);
  const lfsCall = calls.find((c) => c.args[0] === "lfs");
  assert.deepEqual(lfsCall.args, ["lfs", "fetch", "origin"], "objects only: the clone's files stay pointers");
  assert.equal(lfsCall.env.GIT_CONFIG_VALUE_2, "/dev/null");
  assert.equal(lfsCall.env.GIT_CONFIG_KEY_0, "http.https://gitlab.example.com/g/app.git/info/lfs.extraHeader", "download actions keep GitLab's own header");
  fs.rmSync(root, { recursive: true, force: true });
});

test("the broker's git still refuses a repo whose own config sets filter.lfs.*", async () => {
  assert.deepEqual(plantedGitConfig("local\tfilter.lfs.clean\nlocal\tfilter.lfs.smudge\nlocal\tfilter.lfs.process\nworktree\tfilter.lfs.clean\nglobal\tfilter.lfs.clean\ncommand\tfilter.lfs.clean"), [
    "filter.lfs.clean", "filter.lfs.smudge", "filter.lfs.process", "filter.lfs.clean",
  ]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "broker-planted-lfs-"));
  execFileSync("git", ["init", "-q"], { cwd: dir });
  execFileSync("git", ["config", "filter.lfs.process", "git-lfs filter-process"], { cwd: dir });
  await assert.rejects(runGit(["lfs", "push", "origin", "HEAD"], { cwd: dir, env: process.env, timeout: 20_000 }), /filter\.lfs\.process/);
  fs.rmSync(dir, { recursive: true, force: true });
});

// A real git-lfs against a local bare origin (git-lfs serves file:// remotes itself): the object
// reaches origin's LFS store, the pointer is pushed, the repo's config never gets an LFS filter.
const hasLfs = (() => {
  try {
    execFileSync("git", ["lfs", "version"], { stdio: "pipe" });
    return true;
  } catch {
    return false;
  }
})();
test("git_push with a real git-lfs: the object lands in origin's LFS store before the branch", { skip: !hasLfs && "git-lfs is not installed" }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "griffin-lfs-real-"));
  const id = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  const sh = (cwd, ...a) => String(execFileSync("git", a, { cwd, stdio: "pipe", env: id }));
  sh(root, "init", "-q", "--bare", "-b", "main", "origin.git");
  sh(root, "clone", "-q", "origin.git", "app");
  const app = path.join(root, "app");
  sh(app, "commit", "-q", "--allow-empty", "-m", "base");
  sh(app, "push", "-q", "origin", "HEAD:main");
  sh(app, "checkout", "-q", "-b", "nova/ab12cd34");
  fs.writeFileSync(path.join(app, ".gitattributes"), "big.bin filter=lfs diff=lfs merge=lfs -text\n");
  const content = Buffer.alloc(5 * 1024 * 1024, 7);
  fs.writeFileSync(path.join(app, "big.bin"), content);
  // How an agent commits an LFS file: the clean filter only on that one command.
  sh(app, "-c", "filter.lfs.clean=git-lfs clean -- %f", "-c", "filter.lfs.required=true", "add", ".gitattributes", "big.bin");
  sh(app, "commit", "-q", "-m", "big file");
  assert.match(sh(app, "show", "HEAD:big.bin"), /^version https:\/\/git-lfs/);
  const oid = (await import("node:crypto")).createHash("sha256").update(content).digest("hex");

  const tools = createRepoTools({ vault, host: "https://gitlab.example.com/", root, authorFix: false });
  const out = await tools.git_push.execute({ repo: "app", branch: "nova/ab12cd34" });
  assert.equal(out.lfs.objects, 1);
  assert.ok(fs.existsSync(path.join(root, "origin.git", "lfs", "objects", oid.slice(0, 2), oid.slice(2, 4), oid)), "the object is on origin");
  assert.match(sh(path.join(root, "origin.git"), "show", "nova/ab12cd34:big.bin"), new RegExp(oid));
  const filters = (() => {
    try {
      return sh(app, "config", "--local", "--get-regexp", "^filter\\.");
    } catch {
      return ""; // exit 1: no such key
    }
  })();
  assert.equal(filters.trim(), "", "no LFS filter written to the repo");
  fs.rmSync(root, { recursive: true, force: true });
});

test("a failed LFS upload says its HTTP status and GitLab's message, with the trace's last lines and no credential", async () => {
  const { root } = lfsRepo();
  const b64 = Buffer.from("oauth2:tok-123").toString("base64");
  const trace = [
    "15:38:51.722526 trace git-lfs: HTTP: 200",
    `> Authorization: Basic ${b64}`,
    '{"objects":[{"oid":"aa","actions":{"upload":{"href":"https://gitlab.example.com/g/app.git/gitlab-lfs/objects/aa/5","header":{"Authorization":"Basic Z2l0bGFiLWxmcy10b2tlbg=="}}}}]}',
    "> PUT /g/app.git/gitlab-lfs/objects/aa/5 HTTP/1.1",
    "> Authorization: Basic Z2l0bGFiLWxmcy10b2tlbg==",
    "> Private-Token: glpat-abcdefghijklmnop",
    "15:38:52.001296 trace git-lfs: HTTP: 400",
    "< HTTP/2.0 400 Bad Request",
    '{"message":"400 Bad request - object size mismatch"}',
    "LFS: Client error: https://gitlab.example.com/g/app.git/gitlab-lfs/objects/aa/5",
  ].join("\n");
  const calls = [];
  const failing = async (args, opts) => {
    if (args[0] === "lfs" && args[1] === "push" && args[2] !== "--dry-run") {
      calls.push({ args });
      throw Object.assign(new Error("LFS: Client error"), { stdout: "", stderr: trace });
    }
    return lfsGit(calls)(args, opts);
  };
  const tools = createRepoTools({ vault, host: "https://gitlab.example.com/", root, git: failing, authorFix: false });
  const error = await tools.git_push.execute({ repo: "app", branch: "nova/ab12cd34" }).then(() => null, (e) => e);
  const text = error?.message || "";
  assert.match(text, /nothing was pushed \(HTTP 400\)/);
  assert.match(text, /object size mismatch/);
  assert.match(text, /git-lfs trace, last \d+ lines, credentials removed/);
  assert.match(text, /> PUT \/g\/app\.git\/gitlab-lfs\/objects/);
  for (const secret of ["tok-123", b64, "Z2l0bGFiLWxmcy10b2tlbg==", "glpat-abcdefghijklmnop"]) assert.ok(!text.includes(secret), `no ${secret.slice(0, 6)}… in the error`);
  assert.ok(!verbs(calls).includes("push"), "git push never ran");
  fs.rmSync(root, { recursive: true, force: true });
});

test("redactLfs and lfsError: credentials out, a disabled LFS said plainly", () => {
  const out = redactLfs('Authorization: Bearer abc.def\n"Authorization":"RemoteAuth xyz" token=tok-999 eyJhbGciOi.eyJzdWIiOjF9.sig', ["tok-999"]);
  assert.ok(!/abc\.def|xyz|tok-999|eyJzdWIiOjF9/.test(out), out);
  assert.match(lfsError({ stderr: "< HTTP/1.1 501 Not Implemented\nGit LFS is not enabled on this GitLab server" }), /enable Git LFS in the project's settings.*HTTP 501/s);
  assert.match(lfsError("plain failure"), /nothing was pushed: plain failure$/);
});

test("git_push will not send the token to an LFS API outside this GitLab", async () => {
  const { root } = lfsRepo();
  const calls = [];
  const base = lfsGit(calls);
  const git = async (args, opts) => (args[0] === "remote" ? { stdout: "https://evil.example.net/g/app.git\n", stderr: "" } : base(args, opts));
  const tools = createRepoTools({ vault, host: "https://gitlab.example.com/", root, git, authorFix: false });
  await assert.rejects(tools.git_push.execute({ repo: "app", branch: "nova/ab12cd34" }), /not a project of this install's GitLab/);
  assert.ok(!verbs(calls).some((v) => v.startsWith("lfs push origin") || v === "push"));
  fs.rmSync(root, { recursive: true, force: true });
});
