import test from "node:test";
import assert from "node:assert/strict";
import { chatIssueCounts, groupIssues, unresolved } from "../src/issues.js";

const issues = [
  { id: "i1", title: "بکاپ شبانه", summary: "فضا پر است", shown: "discussing", chats: [{ id: "c1", title: "بکاپ دیتابیس" }] },
  { id: "i2", title: "گواهی SSL", summary: "", shown: "open", chats: [{ id: "c2", title: "دامنه" }] },
  { id: "i3", title: "خطای ۵۰۲", summary: "پورت اشتباه", shown: "resolved", chats: [{ id: "c1", title: "بکاپ دیتابیس" }] },
];

test("groups follow the page order and drop empty ones", () => {
  assert.deepEqual(groupIssues(issues).map((g) => g.status), ["discussing", "open", "resolved"]);
  assert.deepEqual(groupIssues(issues, { filter: "open" }).map((g) => g.issues.map((i) => i.id)), [["i2"]]);
});

test("search reads the title, the summary and the chats' titles", () => {
  assert.deepEqual(groupIssues(issues, { query: "پورت" }).flatMap((g) => g.issues.map((i) => i.id)), ["i3"]);
  assert.deepEqual(groupIssues(issues, { query: "بکاپ دیتابیس" }).flatMap((g) => g.issues.map((i) => i.id)), ["i1", "i3"]);
  assert.deepEqual(groupIssues(issues, { query: "هیچ" }), []);
});

test("a chat's counts and its button number", () => {
  assert.deepEqual(chatIssueCounts(issues), { discussing: 1, open: 1, resolved: 1 });
  assert.equal(unresolved(issues), 2);
  assert.equal(unresolved(null), 0);
});
