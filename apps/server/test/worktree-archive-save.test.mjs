// Real git: an archived chat gives its folder back without losing anything (unsaved work is
// committed on its local branch, never pushed, and comes back uncommitted when the chat returns),
// and the daily sweep of trees no chat owns (sweepIdleTrees).
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ARCHIVE_WIP_TRAILER, cleanupChatWorktree, ensureChatWorktree, processInside, sweepIdleTrees } from "../src/worktrees.mjs";

const git = (args, cwd) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const DAY = 86_400_000;

function setupRepo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "griffin-save-"));
  const bare = path.join(root, "origin.git");
  fs.mkdirSync(bare);
  git(["init", "-q", "--bare", "-b", "main", bare]);
  const reposRoot = path.join(root, "repos");
  fs.mkdirSync(reposRoot);
  const repoDir = path.join(reposRoot, "myrepo");
  git(["clone", "-q", bare, repoDir]);
  git(["config", "user.email", "t@t.test"], repoDir);
  git(["config", "user.name", "t"], repoDir);
  fs.writeFileSync(path.join(repoDir, "a.txt"), "1\n");
  fs.writeFileSync(path.join(repoDir, ".gitignore"), "node_modules/\n.env\ndata/\n");
  git(["add", "a.txt", ".gitignore"], repoDir);
  git(["commit", "-q", "-m", "init"], repoDir);
  git(["push", "-q", "origin", "main"], repoDir);
  return { root, reposRoot, repoDir, bare };
}
const quiet = { warn: () => {} };

test("archive: modified and new files are committed on the local branch (never pushed), the folder goes, a return brings them back uncommitted", async () => {
  const { root, reposRoot, repoDir, bare } = setupRepo();
  try {
    const dir = await ensureChatWorktree({ reposRoot, repo: "myrepo", chatId: "save0001" });
    const base = git(["rev-parse", "HEAD"], dir);
    fs.writeFileSync(path.join(dir, "a.txt"), "changed\n");
    fs.mkdirSync(path.join(dir, "notes"));
    fs.writeFileSync(path.join(dir, "notes", "new file.md"), "draft\n");
    fs.mkdirSync(path.join(dir, "node_modules", "x"), { recursive: true });
    fs.writeFileSync(path.join(dir, "node_modules", "x", "index.js"), "// build output\n");

    const out = await cleanupChatWorktree({ reposRoot, repo: "myrepo", chatId: "save0001", log: quiet });
    assert.equal(out.removed, true, JSON.stringify(out));
    assert.equal(out.saved.length, 1);
    assert.equal(out.saved[0].branch, "griffin/save0001");
    assert.equal(fs.existsSync(dir), false, "the folder is given back");
    const body = git(["log", "-1", "--format=%B", "griffin/save0001"], repoDir);
    assert.match(body, new RegExp(`^${ARCHIVE_WIP_TRAILER}: `, "m"));
    assert.equal(git(["show", "griffin/save0001:a.txt"], repoDir), "changed");
    assert.equal(git(["show", "griffin/save0001:notes/new file.md"], repoDir), "draft");
    assert.throws(() => git(["show", "griffin/save0001:node_modules/x/index.js"], repoDir), "ignored build output is not committed");
    assert.equal(git(["ls-remote", "--heads", bare, "griffin/save0001"], repoDir), "", "nothing was pushed");

    const notes = [];
    const back = await ensureChatWorktree({ reposRoot, repo: "myrepo", chatId: "save0001", onNote: (n) => notes.push(n) });
    assert.equal(back, dir);
    assert.equal(git(["rev-parse", "HEAD"], back), base, "the saved commit is undone");
    assert.equal(fs.readFileSync(path.join(back, "a.txt"), "utf8"), "changed\n");
    assert.equal(fs.readFileSync(path.join(back, "notes", "new file.md"), "utf8"), "draft\n");
    const status = git(["status", "--porcelain"], back);
    assert.match(status, /^ ?M a\.txt$/m, "a.txt is modified, not staged or committed");
    assert.match(status, /^\?\? notes\/$/m);
    assert.ok(notes.some((n) => /back as uncommitted changes/.test(n)), notes.join("\n"));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("archive: a commit of the chat's own (no trailer) is never undone on return", async () => {
  const { root, reposRoot } = setupRepo();
  try {
    const dir = await ensureChatWorktree({ reposRoot, repo: "myrepo", chatId: "save0002" });
    fs.writeFileSync(path.join(dir, "b.txt"), "mine\n");
    git(["add", "b.txt"], dir);
    git(["-c", "user.email=t@t.test", "-c", "user.name=t", "commit", "-q", "-m", "mine"], dir);
    const mine = git(["rev-parse", "HEAD"], dir);
    const out = await cleanupChatWorktree({ reposRoot, repo: "myrepo", chatId: "save0002", log: quiet });
    assert.equal(out.removed, true);
    assert.deepEqual(out.saved, []);
    const back = await ensureChatWorktree({ reposRoot, repo: "myrepo", chatId: "save0002" });
    assert.equal(git(["rev-parse", "HEAD"], back), mine);
    assert.equal(git(["status", "--porcelain"], back), "");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("archive: work git cannot hold keeps the tree, with the reason", async (t) => {
  const { root, reposRoot, repoDir } = setupRepo();
  const keeps = async (chatId, prepare, reason) => {
    const dir = await ensureChatWorktree({ reposRoot, repo: "myrepo", chatId });
    const head = git(["rev-parse", "HEAD"], dir);
    prepare(dir);
    const out = await cleanupChatWorktree({ reposRoot, repo: "myrepo", chatId, log: quiet });
    assert.equal(out.removed, false, `${chatId}: ${JSON.stringify(out)}`);
    assert.match(out.reason, reason);
    assert.ok(fs.existsSync(path.join(dir, ".git")), `${chatId}: the tree stays`);
    assert.deepEqual(out.saved, [], `${chatId}: nothing committed`);
    return { dir, head };
  };
  try {
    await t.test("an ignored .env", () => keeps("keep0001", (dir) => fs.writeFileSync(path.join(dir, ".env"), "TOKEN=x\n"), /ignored files git cannot keep: \.env/));
    await t.test("an ignored data folder", () => keeps("keep0002", (dir) => {
      fs.mkdirSync(path.join(dir, "data"));
      fs.writeFileSync(path.join(dir, "data", "db.sqlite"), "x");
    }, /ignored files git cannot keep: data\//));
    await t.test("uncommitted work on another branch", async () => {
      const { dir } = await keeps("keep0003", (d) => {
        git(["checkout", "-q", "-b", "side"], d);
        fs.writeFileSync(path.join(d, "a.txt"), "changed\n");
      }, /uncommitted work on side, not the chat's own branch/);
      assert.equal(git(["rev-parse", "side"], repoDir), git(["rev-parse", "origin/main"], repoDir), "no commit on side");
    });
    await t.test("a merge in progress", () => keeps("keep0004", (d) => {
      fs.writeFileSync(path.join(d, "a.txt"), "changed\n");
      fs.writeFileSync(path.join(git(["rev-parse", "--absolute-git-dir"], d), "MERGE_HEAD"), git(["rev-parse", "HEAD"], d) + "\n");
    }, /in progress \(MERGE_HEAD\)/));
    await t.test("untracked files too big for git", () => keeps("keep0005", (d) => {
      const big = path.join(d, "dump.bin");
      fs.writeFileSync(big, "");
      fs.truncateSync(big, 30 * 1024 * 1024);
    }, /too big to keep in git \(30 MB\)/));
    await t.test("a locked tree", () => keeps("keep0006", (d) => {
      git(["worktree", "lock", "--reason", "mine", d], repoDir);
      fs.writeFileSync(path.join(d, "a.txt"), "changed\n");
    }, /locked \(mine\)/));
    await t.test("own commits on a detached HEAD", () => keeps("keep0007", (d) => {
      git(["checkout", "-q", "--detach"], d);
      fs.writeFileSync(path.join(d, "c.txt"), "x\n");
      git(["add", "c.txt"], d);
      git(["-c", "user.email=t@t.test", "-c", "user.name=t", "commit", "-q", "-m", "detached"], d);
    }, /detached HEAD that no branch holds/));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// --- sweepIdleTrees ---

// Every file and folder of the tree, and its HEAD, last changed `days` ago.
function age(repoDir, dir, days) {
  const when = new Date(Date.now() - days * DAY);
  const walk = (p) => {
    for (const e of fs.readdirSync(p, { withFileTypes: true })) {
      const full = path.join(p, e.name);
      if (e.isDirectory()) walk(full);
      fs.lutimesSync(full, when, when);
    }
  };
  walk(dir);
  const admin = path.join(repoDir, ".git", "worktrees", path.basename(dir));
  for (const f of ["HEAD", path.join("logs", "HEAD")]) if (fs.existsSync(path.join(admin, f))) fs.utimesSync(path.join(admin, f), when, when);
}

function stray(reposRoot, repoDir, name, { days = 10, branch = null } = {}) {
  const dir = path.join(reposRoot, "_wt", name);
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  git(["worktree", "add", "-q", ...(branch ? ["-b", branch] : ["--detach"]), dir, "origin/main"], repoDir);
  if (branch) git(["push", "-q", "origin", branch], dir);
  return { dir, aged: () => age(repoDir, dir, days) };
}

test("idle sweep: a tree no chat owns, untouched for the idle time, clean and pushed, is removed; its branch stays", async () => {
  const { root, reposRoot, repoDir } = setupRepo();
  try {
    const gone = stray(reposRoot, repoDir, "sp-live-speed", { branch: "feat/speed" });
    gone.aged();
    const results = await sweepIdleTrees({ reposRoot, idleMs: 7 * DAY, isBusy: () => false });
    const r = results.find((x) => x.dir === gone.dir);
    assert.equal(r.action, "removed", JSON.stringify(r));
    assert.equal(fs.existsSync(gone.dir), false);
    assert.match(git(["branch", "--list", "feat/speed"], repoDir), /feat\/speed/, "the branch is kept");
    assert.equal(git(["worktree", "list", "--porcelain"], repoDir).includes(gone.dir), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("idle sweep: everything that is in use, recent, unsaved, unpushed or a chat's is kept", async () => {
  const { root, reposRoot, repoDir } = setupRepo();
  try {
    const cases = {};
    const add = (name, opts, prepare = () => {}) => {
      const s = stray(reposRoot, repoDir, name, opts);
      prepare(s.dir);
      s.aged();
      cases[name] = s.dir;
    };
    add("recent", { days: 2 });
    add("dirty", {}, (d) => fs.writeFileSync(path.join(d, "a.txt"), "changed\n"));
    add("has-data", {}, (d) => {
      fs.mkdirSync(path.join(d, "data"));
      fs.writeFileSync(path.join(d, "data", "state.json"), "{}");
    });
    add("unpushed", { branch: "feat/local" }, (d) => {
      fs.writeFileSync(path.join(d, "l.txt"), "x\n");
      git(["add", "l.txt"], d);
      git(["-c", "user.email=t@t.test", "-c", "user.name=t", "commit", "-q", "-m", "local"], d);
    });
    add("teacher-myrepo", {});
    add("locked", {}, (d) => git(["worktree", "lock", d], repoDir));
    add("busy", {});
    // A chat's tree: its id is known, whatever branch it is on.
    add("griffin-abcd1234", {});
    // A chat-shaped tree on its chat branch, even for a chat this install does not list.
    add("griffin-zzzz9999", { branch: "griffin/zzzz9999" });
    // A clone of its own in _wt is not a worktree.
    const clone = path.join(reposRoot, "_wt", "own-clone");
    git(["clone", "-q", repoDir, clone]);
    age(repoDir, clone, 10);
    cases["own-clone"] = clone;

    const results = await sweepIdleTrees({
      reposRoot,
      idleMs: 7 * DAY,
      chatIds: new Set(["abcd1234"]),
      isReferenced: (dir) => path.basename(dir) === "teacher-myrepo",
      isBusy: (dir) => path.basename(dir) === "busy",
    });
    const by = Object.fromEntries(results.map((r) => [path.basename(r.dir), r]));
    const expect = {
      recent: /changed recently/,
      dirty: /uncommitted, untracked or ignored/,
      "has-data": /uncommitted, untracked or ignored/,
      unpushed: /commits no remote has/,
      "teacher-myrepo": /named by a chat or a scheduled job/,
      locked: /^locked$/,
      busy: /a process works in it/,
      "griffin-abcd1234": /a chat's tree/,
      "griffin-zzzz9999": /a chat's tree/,
      "own-clone": /a clone of its own/,
    };
    for (const [name, reason] of Object.entries(expect)) {
      assert.equal(by[name]?.action, "kept", `${name}: ${JSON.stringify(by[name])}`);
      assert.match(by[name].reason, reason, name);
      assert.ok(fs.existsSync(cases[name]), `${name} is still there`);
    }
    assert.deepEqual(await sweepIdleTrees({ reposRoot, idleMs: 0 }), [], "0 = off");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("processInside: this process's own working folder is seen, an unrelated folder is not", { skip: !fs.existsSync("/proc/self/cwd") }, () => {
  assert.equal(processInside(process.cwd()), true);
  assert.equal(processInside(path.join(os.tmpdir(), "griffin-no-such-folder-xyz")), false);
});
