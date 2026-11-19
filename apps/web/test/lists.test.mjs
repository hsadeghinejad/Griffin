// Lists: an inline «(۱) … (۲) …» answer breaks onto lines; Enter in the box continues a list.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { breakInlineLists, continueList } from "../src/lists.js";

test("an inline numbered run in an answer puts each item on its own line", () => {
  const text = "پیشنهاد من: (۱) لاگ را بخوانم. (۲) پیام آماده کنم. هنوز چیزی ثبت نکرده‌ام.";
  assert.equal(breakInlineLists(text), "پیشنهاد من:  \n(۱) لاگ را بخوانم.  \n(۲) پیام آماده کنم. هنوز چیزی ثبت نکرده‌ام.");
  assert.equal(breakInlineLists("Plan: 1) read 2) fix 3) ship"), "Plan:  \n1) read  \n2) fix  \n3) ship");
  assert.equal(breakInlineLists("(1) one (2) two"), "(1) one  \n(2) two", "a run at the line start needs no break before it");
});

test("a single number, a run that does not start at 1, code, headings and tables stay as written", () => {
  for (const text of [
    "فقط یک مورد (۱) اینجا.",
    "مرحلهٔ (2) و (3) مانده است.",
    "```\nfoo (1) a (2) b\n```",
    "## (1) a (2) b",
    "| (1) a (2) b |",
    "",
  ]) {
    assert.equal(breakInlineLists(text), text);
  }
  assert.equal(breakInlineLists("```\n(1) a (2) b\n```\nx (1) a (2) b"), "```\n(1) a (2) b\n```\nx  \n(1) a  \n(2) b");
});

test("Enter on a numbered line starts the next number in the same digits and form", () => {
  const at = (value) => continueList(value, value.length);
  assert.deepEqual(at("1. اول"), { from: 6, to: 6, insert: "\n2. ", caret: 10 });
  assert.equal(at("۹- نهم").insert, "\n۱۰- ");
  assert.equal(at("(۲) دوم").insert, "\n(۳) ");
  assert.equal(at("intro\n  3) c").insert, "\n  4) ");
});

test("Enter on a bullet line repeats the bullet; on an empty item it ends the list", () => {
  assert.equal(continueList("- a", 3).insert, "\n- ");
  assert.equal(continueList("* a", 3).insert, "\n* ");
  assert.equal(continueList("• a", 3).insert, "\n• ");
  assert.deepEqual(continueList("- a\n- ", 6), { from: 4, to: 6, insert: "", caret: 4 });
  assert.deepEqual(continueList("1. a\n2. ", 8), { from: 5, to: 8, insert: "", caret: 5 });
});

test("plain text, a selection or a caret inside the marker is an ordinary Enter", () => {
  assert.equal(continueList("سلام", 4), null);
  assert.equal(continueList("-a", 2), null, "no space after the dash: not a list");
  assert.equal(continueList("2024 was", 8), null);
  assert.equal(continueList("- a", 1, 3), null);
  assert.equal(continueList("1. a", 1), null);
});

test("the answer and the composer are wired to the list helpers", () => {
  const thread = fs.readFileSync(new URL("../src/components/Thread.jsx", import.meta.url), "utf8");
  assert.match(thread, /breakInlineLists\(text\)/);
  assert.match(thread, /continueList\(/);
});
