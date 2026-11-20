import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Hono } from "hono";
import { openStore } from "../src/db.mjs";
import { createIssueTracker, editIssue, getIssues, issueRoutes, issuesView, mergeIssues, parseIssues, scansChat, shownStatus } from "../src/issues.mjs";

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

function freshStore() {
  return openStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "issues-")), "db.sqlite"));
}

function turn(store, chatId, question, answer) {
  store.appendEvent(chatId, null, "user", { text: question });
  const runId = store.startRun(chatId);
  store.appendEvent(chatId, runId, "run.started", {});
  store.appendEvent(chatId, runId, "text", { text: answer });
  store.appendEvent(chatId, runId, "run.finished", { status: "finished" });
}

test("parseIssues takes the JSON out of a fenced or chatty answer and refuses anything else", () => {
  assert.deepEqual(parseIssues('```json\n{"issues":[{"title":"x"}]}\n```'), [{ title: "x" }]);
  assert.deepEqual(parseIssues('here: {"issues":[]} done'), []);
  assert.equal(parseIssues("no json"), null);
  assert.equal(parseIssues('{"other":1}'), null);
});

test("mergeIssues adds new ones, joins another chat's issue by id, and stamps a resolve", () => {
  let { board, changed } = mergeIssues({ seq: 0, items: [] }, "c1", [
    { title: "بکاپ شبانه کامل نمی‌شود", summary: "فضا پر است", status: "discussing", done: ["لاگ خوانده شد"], todo: ["پاک کردن"], waiting: "تأیید شما" },
    { summary: "no title: skipped" },
  ], "2026-11-20T10:00:00.000Z");
  assert.deepEqual(changed, ["i1"]);
  assert.equal(board.items[0].status, "discussing");
  ({ board, changed } = mergeIssues(board, "c2", [{ id: "i1", status: "resolved", done: ["پاک شد", "بکاپ دستی گرفته شد"] }], "2026-11-20T12:00:00.000Z"));
  const issue = board.items[0];
  assert.deepEqual(issue.chats, ["c1", "c2"]);
  assert.equal(issue.title, "بکاپ شبانه کامل نمی‌شود", "an update without a title keeps it");
  assert.equal(issue.closedAt, "2026-11-20T12:00:00.000Z");
  assert.deepEqual(issue.todo, ["پاک کردن"], "fields not sent are kept");
  ({ board } = mergeIssues(board, "c2", [{ id: "i1", status: "discussing" }]));
  assert.equal(board.items[0].closedAt, undefined, "reopened");
  ({ board, changed } = mergeIssues(board, "c2", [{ id: "i9", title: "unknown id is a new issue" }]));
  assert.deepEqual(changed, ["i2"]);
});

test("a discussion nobody touched for a day shows as left", () => {
  const now = Date.parse("2026-11-20T12:00:00Z");
  assert.equal(shownStatus({ status: "discussing", updatedAt: "2026-11-20T08:00:00Z" }, now), "discussing");
  assert.equal(shownStatus({ status: "discussing", updatedAt: "2026-11-18T08:00:00Z" }, now), "open");
  assert.equal(shownStatus({ status: "resolved", updatedAt: "2026-11-01T08:00:00Z" }, now), "resolved");
});

test("only the owner's own chats are read", () => {
  assert.equal(scansChat({ caller: "owner" }), true);
  assert.equal(scansChat({ caller: null }), true);
  assert.equal(scansChat({ caller: "peer:x" }), false);
  assert.equal(scansChat({ caller: "owner", job_id: "j" }), false);
  assert.equal(scansChat({ caller: "owner", sim: 1 }), false);
});

test("the tracker reads a chat, then only what was said after, and the routes serve it", async () => {
  const store = freshStore();
  const prompts = [];
  const answers = [
    '{"issues":[{"title":"بکاپ شبانه کامل نمی‌شود","summary":"احتمالاً فضا پر است","status":"discussing","todo":["پاک کردن بکاپ‌های قدیمی"],"waiting":"تأیید شما"}]}',
    '{"issues":[{"id":"i1","status":"resolved","done":["پاک شد"],"todo":[],"waiting":""}]}',
  ];
  const tracker = createIssueTracker({ store, log: {}, generate: async (p) => { prompts.push(p); return answers.shift(); } });
  const chat = store.createChat({ title: "بکاپ دیتابیس" });
  const other = store.createChat({ title: "سؤال دیگر" });
  turn(store, chat.id, "بکاپ دیشب نصفه موند", "خطای no space left؛ بکاپ‌های قدیمی را پاک کنم؟");
  assert.deepEqual((await tracker.scan(chat.id)).changed, ["i1"]);
  assert.match(prompts[0], /Owner: بکاپ دیشب نصفه موند/);
  assert.match(prompts[0], /Issues on the list:\n\[\]/);
  await pause(5);
  turn(store, chat.id, "اوکی پاکشون کن", "پاک شد و بکاپ دستی سالم بود.");
  await tracker.scan(chat.id);
  assert.doesNotMatch(prompts[1], /بکاپ دیشب نصفه موند/, "the part already read is not sent again");
  assert.match(prompts[1], /Owner: اوکی پاکشون کن/);
  assert.match(prompts[1], /"id":"i1"/);
  const [issue] = getIssues(store).items;
  assert.equal(issue.status, "resolved");
  assert.deepEqual(issue.done, ["پاک شد"]);
  // Nothing new: no model call.
  assert.deepEqual((await tracker.scan(chat.id)).changed, []);
  assert.equal(prompts.length, 2);

  const app = new Hono();
  issueRoutes(app, { store, tracker });
  const all = await (await app.request(`/api/chats/${chat.id}/issues`)).json();
  assert.equal(all.issues.length, 1);
  assert.deepEqual(all.issues[0].chats, [{ id: chat.id, title: "بکاپ دیتابیس", archived: false }]);
  assert.deepEqual(all.counts, { open: 0, discussing: 0, resolved: 1 });
  assert.equal((await (await app.request(`/api/chats/${other.id}/issues`)).json()).issues.length, 0);
  const reopened = await app.request("/api/issues/i1", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ status: "open" }) });
  assert.equal(reopened.status, 200);
  assert.equal(issuesView(store).issues[0].shown, "open");
  assert.equal((await app.request("/api/issues/i1", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ status: "bogus" }) })).status, 400);
  assert.deepEqual(editIssue(store, "i1", { remove: true }), { removed: true });
  assert.equal(issuesView(store).issues.length, 0);
});

test("a bad model answer leaves the chat unread so the next run tries again", async () => {
  const store = freshStore();
  const tracker = createIssueTracker({ store, log: {}, generate: async () => "sorry" });
  const chat = store.createChat({ title: "x" });
  turn(store, chat.id, "q", "a");
  await assert.rejects(tracker.scan(chat.id), /not the issues JSON/);
  assert.equal(store.getKv(`issuescan:${chat.id}`), null);
});

test("opening a chat whose read failed does not queue it again at once; an empty chat is marked read", async () => {
  const store = freshStore();
  let calls = 0;
  const tracker = createIssueTracker({ store, log: {}, generate: async () => { calls += 1; return "no"; } });
  const app = new Hono();
  issueRoutes(app, { store, tracker });
  const chat = store.createChat({ title: "x" });
  turn(store, chat.id, "q", "a");
  assert.equal((await (await app.request(`/api/chats/${chat.id}/issues`)).json()).reading, true);
  while (tracker.pending()) await pause(5);
  assert.equal((await (await app.request(`/api/chats/${chat.id}/issues`)).json()).reading, false);
  assert.equal(calls, 1);
  const empty = store.createChat({ title: "empty" });
  await app.request(`/api/chats/${empty.id}/issues`);
  while (tracker.pending()) await pause(5);
  assert.equal((await (await app.request(`/api/chats/${empty.id}/issues`)).json()).reading, false);
  assert.equal(calls, 1, "nothing to read: no model call");
});

test("backfill queues the owner's recent chats never read, once", async () => {
  const store = freshStore();
  let calls = 0;
  const tracker = createIssueTracker({ store, log: {}, generate: async () => { calls += 1; return '{"issues":[]}'; } });
  const a = store.createChat({ title: "a" });
  turn(store, a.id, "q", "a");
  const peer = store.createChat({ title: "p", caller: "peer:x" });
  turn(store, peer.id, "q", "a");
  assert.equal(tracker.backfill(14), 1);
  while (tracker.pending()) await pause(5);
  assert.equal(calls, 1);
  assert.equal(tracker.backfill(14), 0, "already read");
});

test("opening a chat never read reads it, once", async () => {
  const store = freshStore();
  let calls = 0;
  let release;
  const gate = new Promise((r) => { release = r; });
  const tracker = createIssueTracker({ store, log: {}, generate: async () => { calls += 1; await gate; return '{"issues":[{"title":"قدیمی","status":"open"}]}'; } });
  const app = new Hono();
  issueRoutes(app, { store, tracker });
  const chat = store.createChat({ title: "old" });
  turn(store, chat.id, "q", "a");
  const first = await (await app.request(`/api/chats/${chat.id}/issues`)).json();
  assert.equal(first.reading, true);
  const again = await (await app.request(`/api/chats/${chat.id}/issues`)).json();
  assert.equal(again.reading, true, "still being read");
  release();
  while (tracker.pending()) await pause(5);
  const done = await (await app.request(`/api/chats/${chat.id}/issues`)).json();
  assert.equal(done.reading, false);
  assert.equal(done.issues.length, 1);
  assert.equal(calls, 1);
});
