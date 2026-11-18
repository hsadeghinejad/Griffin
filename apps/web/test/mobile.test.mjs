import test from "node:test";
import assert from "node:assert/strict";
import { activeChats, barCounts, barLabel, chipCounts, edgeBack, nextWaiting, phoneScreen, replacesHistory, toggleChip } from "../src/mobile.js";
import { chatState, filterChats } from "../src/chat-list.js";

const stateOf = (c) => chatState(c, (x) => Boolean(x.unread));
const chats = [
  { id: "a", title: "دیپلوی", runStatus: "running" },
  { id: "b", title: "مرج", waitingForOwner: true },
  { id: "c", title: "دیسک", runStatus: "error" },
  { id: "d", title: "گزارش", unread: true },
  { id: "e", title: "قدیمی" },
  { id: "f", title: "دوم", waitingForOwner: true },
  { id: "s", title: "کناری", waitingForOwner: true, sideOf: "a" },
];

test("the phone's screen follows the address: list home, compose box, chat, pages", () => {
  assert.equal(phoneScreen({ hash: "", chatId: null, page: null }), "list");
  assert.equal(phoneScreen({ hash: "#/", chatId: null, page: null }), "list");
  assert.equal(phoneScreen({ hash: "#/new", chatId: null, page: null }), "compose");
  assert.equal(phoneScreen({ hash: "#/c/x", chatId: "x", page: null }), "chat");
  assert.equal(phoneScreen({ hash: "#/settings", chatId: null, page: "settings" }), "page");
  assert.equal(replacesHistory("#/new"), true, "the box gives its place to the chat it created");
  assert.equal(replacesHistory("#/c/x"), false);
});

test("a chip counts exactly what its tap shows, and a second tap clears it", () => {
  const isUnread = (c) => Boolean(c.unread);
  const counts = chipCounts(chats, filterChats, isUnread);
  for (const id of ["ask", "running", "unread", "error"]) assert.equal(counts[id], filterChats(chats, id, isUnread).length, id);
  assert.equal(counts.ask, 3);
  assert.equal(toggleChip("all", "ask"), "ask");
  assert.equal(toggleChip("ask", "ask"), "all");
  assert.equal(toggleChip("ask", "error"), "error");
});

test("the switcher lists the other chats that need a look, asking first, never side chats", () => {
  const active = activeChats(chats, stateOf, "b");
  assert.deepEqual(active.map((x) => x.chat.id), ["f", "a", "c", "d"]);
  assert.deepEqual(barCounts(active), { ask: 1, running: 1, error: 1, unread: 1 });
  assert.equal(barLabel({ ask: 0, running: 0, error: 0, unread: 0 }), "");
  assert.match(barLabel(barCounts(active)), /·/);
  assert.equal(barLabel({ ask: 0, running: 0, error: 0, unread: 2 }).length > 0, true, "only unread still shows");
  assert.deepEqual(activeChats([{ id: "x" }], () => ({ id: "read" })), []);
  assert.deepEqual(barCounts([{ state: { id: "background" } }]).running, 1, "a background task is at work");
});

test("«بعدی منتظر شما» goes to the next asking chat after the open one, wrapping round", () => {
  assert.equal(nextWaiting(chats, stateOf, "b"), "f");
  assert.equal(nextWaiting(chats, stateOf, "f"), "b");
  assert.equal(nextWaiting(chats, stateOf, null), "b");
  assert.equal(nextWaiting([{ id: "b", waitingForOwner: true }], stateOf, "b"), null, "not the open one itself");
  assert.equal(nextWaiting(chats.filter((c) => !c.waitingForOwner), stateOf, "a"), null);
});

test("only a sideways swipe from the start edge goes back (the right edge in Persian)", () => {
  const width = 400;
  assert.equal(edgeBack({ startX: 395, startY: 300, endX: 280, endY: 310, width, rtl: true }), true);
  assert.equal(edgeBack({ startX: 300, startY: 300, endX: 150, endY: 300, width, rtl: true }), false, "not from the edge");
  assert.equal(edgeBack({ startX: 395, startY: 300, endX: 360, endY: 300, width, rtl: true }), false, "too short");
  assert.equal(edgeBack({ startX: 395, startY: 300, endX: 300, endY: 450, width, rtl: true }), false, "mostly a scroll");
  assert.equal(edgeBack({ startX: 5, startY: 300, endX: 120, endY: 300, width, rtl: false }), true);
  assert.equal(edgeBack({ startX: 5, startY: 300, endX: 120, endY: 300, width, rtl: true }), false, "the other edge");
});
