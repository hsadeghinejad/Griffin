// The bell at the top of the simple sidebar (Shecan fork): its buttons, rows and badge.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { askChoices, askMode, badgeText, bellLabel, notifyRows } from "../src/notify.js";

const src = (file) => fs.readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");

test("an approval's «بله / نه» read «تأیید / رد» and still send the option's own label", () => {
  const choices = askChoices({ kind: "approval", options: [{ label: "بله" }, { label: "نه" }] });
  assert.deepEqual(choices.map((c) => [c.label, c.send, c.tone]), [["تأیید", "بله", "yes"], ["رد", "نه", "no"]]);
});

test("a question's options keep their labels; no options means a line of text; multiSelect ticks", () => {
  const item = { kind: "question", options: [{ label: "بله" }, { label: "نسخهٔ ۲" }, { label: "" }] };
  assert.deepEqual(askChoices(item).map((c) => [c.label, c.tone]), [["بله", "plain"], ["نسخهٔ ۲", "plain"]]);
  assert.equal(askMode(item), "pick");
  assert.equal(askMode({ ...item, multiSelect: true }), "multi");
  assert.equal(askMode({ kind: "question", options: null }), "text");
});

test("Telegram's waiting drafts fold into one row at the end; the rest keep the server's order", () => {
  const rows = notifyRows([{ id: "a", kind: "approval" }, { id: "t1", kind: "telegram" }, { id: "c", kind: "chore" }, { id: "t2", kind: "telegram" }]);
  assert.deepEqual(rows.map((r) => r.id), ["a", "c", "telegram-sum"]);
  assert.equal(rows.at(-1).count, 2);
  assert.deepEqual(notifyRows(null), []);
});

test("the badge: empty at zero, Persian digits, 99+ past 99", () => {
  assert.equal(badgeText(0), "");
  assert.equal(badgeText(4), "۴");
  assert.equal(badgeText(120), "۹۹+");
  assert.match(bellLabel(0), /چیزی منتظر شما نیست/);
  assert.match(bellLabel(3), /۳/);
});

test("the bell replaces the settings gear at the top; the home page drops its board while the bell shows", () => {
  const sidebar = src("components/CleanSidebar.jsx");
  const top = sidebar.slice(sidebar.indexOf("export function CleanTopButtons"), sidebar.indexOf("export function CleanList"));
  assert.match(top, /<NotifyBell /);
  assert.doesNotMatch(top, /#\/settings/);
  assert.match(src("App.jsx"), /\(!bell && !chatId/);
});
