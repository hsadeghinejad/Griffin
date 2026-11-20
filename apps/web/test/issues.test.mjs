import test from "node:test";
import assert from "node:assert/strict";
import { chatIssueCounts, continueText, sortIssues, unresolved } from "../src/issues.js";

const issues = [
  { id: "i3", title: "خطای ۵۰۲", shown: "resolved", updatedAt: "2026-11-20T12:00:00Z" },
  { id: "i2", title: "گواهی SSL", shown: "open", updatedAt: "2026-11-19T10:00:00Z" },
  { id: "i1", title: "بکاپ شبانه", shown: "discussing", updatedAt: "2026-11-20T09:00:00Z" },
  { id: "i4", title: "دیسک لاگ", shown: "open", updatedAt: "2026-11-20T08:00:00Z" },
];

test("in screen order: discussing, left, resolved; the latest first within each", () => {
  assert.deepEqual(sortIssues(issues).map((i) => i.id), ["i1", "i4", "i2", "i3"]);
  assert.deepEqual(sortIssues(null), []);
  assert.equal(issues[0].id, "i3", "the input is not reordered");
});

test("a chat's counts and its button number", () => {
  assert.deepEqual(chatIssueCounts(issues), { discussing: 1, open: 2, resolved: 1 });
  assert.equal(unresolved(issues), 3);
  assert.equal(unresolved(null), 0);
});

test("«ادامه» writes the issue's name and what is still in progress or left", () => {
  assert.equal(
    continueText({ title: " بکاپ شبانه ", done: ["اسکریپت"], doing: ["تست بازیابی"], todo: ["هشدار", " "] }),
    "مسئلهٔ «بکاپ شبانه» را ادامه بده.\nمانده: تست بازیابی؛ هشدار",
  );
  assert.equal(continueText({ title: "گواهی SSL" }), "مسئلهٔ «گواهی SSL» را ادامه بده.");
});
