import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openStore } from "../src/db.mjs";
import { archiveIdleChats, returnFromArchive } from "../src/idle-archive.mjs";
import { createRunner } from "../src/runner.mjs";

test("idle owner chats with a worktree are archived; pinned, busy, recent or tree-less ones are not", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "griffin-idle-"));
  const store = openStore(path.join(dir, "db.sqlite"));
  try {
    const make = (title, extra = {}) => {
      const chat = store.createChat({ title, ...extra });
      store.updateChat(chat.id, { repo: "r", worktreePath: `/wt/${title}` });
      return chat.id;
    };
    const idle = make("idle");
    const pinned = make("pinned");
    store.updateChat(pinned, { pinned: true });
    const busy = make("busy");
    const sideBusy = make("side-busy");
    const side = store.createChat({ title: "side", sideOf: sideBusy });
    const peer = make("peer", { caller: "peer:x" });
    const bare = store.createChat({ title: "bare" }).id;
    const later = Date.now() + 4 * 86_400_000;
    const archived = archiveIdleChats({ store, idleMs: 3 * 86_400_000, now: later, isBusy: (id) => id === busy || id === side.id });
    assert.deepEqual(archived, [idle]);
    assert.equal(store.getChat(idle).archived, 1);
    for (const id of [pinned, busy, sideBusy, peer, bare]) assert.equal(store.getChat(id).archived, 0, id);
    // Not idle long enough: nothing.
    assert.deepEqual(archiveIdleChats({ store, idleMs: 3 * 86_400_000, isBusy: () => false }), []);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("work starting in an archived owner chat brings it out of the archive; other chats stay archived", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "griffin-unarchive-"));
  const store = openStore(path.join(dir, "db.sqlite"));
  try {
    const own = store.createChat({ title: "own" }).id;
    const peer = store.createChat({ title: "peer", caller: "peer:x" }).id;
    const side = store.createChat({ title: "side", sideOf: own }).id;
    const child = store.createChat({ title: "child", parentChatId: own }).id;
    for (const id of [own, peer, side, child]) store.updateChat(id, { archived: true });
    assert.equal(returnFromArchive(store, own), true);
    assert.equal(store.getChat(own).archived, 0);
    assert.ok(store.eventsAfter(own).some((e) => e.type === "note" && /بایگانی بیرون آمد/.test(e.data.text)));
    for (const id of [peer, side, child]) {
      assert.equal(returnFromArchive(store, id), false, id);
      assert.equal(store.getChat(id).archived, 1, id);
    }
    // Not archived: nothing, no note.
    assert.equal(returnFromArchive(store, own), false);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a run started by itself in an archived chat (a wake, a delegated result) unarchives it", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "griffin-unarchive-run-"));
  const store = openStore(path.join(dir, "db.sqlite"));
  try {
    const agent = {
      agentId: "a1",
      async send(_message, options) {
        const run = { id: "sdk-1", supports: () => true, async cancel() {}, async wait() {
          await options.onDelta?.({ update: { type: "text-delta", text: "ok" } });
          return { id: run.id, status: "finished" };
        } };
        return run;
      },
      close() {},
    };
    const sdk = { async create() { return agent; }, async resume() { return agent; } };
    const runner = createRunner({ store, sdk, agentOptions: async () => ({}), log: { error() {} } });
    const chat = store.createChat({ title: "t" });
    store.updateChat(chat.id, { archived: true });
    const { runId } = await runner.send(chat.id, { text: "نتیجهٔ کار پس‌زمینه رسید" });
    assert.equal(store.getChat(chat.id).archived, 0);
    const end = Date.now() + 2000;
    while (!store.eventsAfter(chat.id).some((e) => e.type === "run.finished" && e.runId === runId) && Date.now() < end) await new Promise((r) => setTimeout(r, 5));
    assert.equal(store.getChat(chat.id).archived, 0);
    await runner.shutdown?.();
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
