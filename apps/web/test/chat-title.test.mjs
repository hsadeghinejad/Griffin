// The open chat's title is renamed in place from its header (components/ChatTitle.jsx).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const src = (file) => fs.readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");

// titleToSave is plain JS inside a .jsx file: read it from the source so node runs it without a JSX loader.
const body = /export function titleToSave[\s\S]*?\n}\n/.exec(src("components/ChatTitle.jsx"))[0].replace("export ", "");
const titleToSave = new Function("TITLE_MAX", `${body}; return titleToSave;`)(120);

test("a rename saves the trimmed new title, nothing when empty or unchanged", () => {
  assert.equal(titleToSave("  فضای   دیسک  ", "قدیمی"), "فضای دیسک");
  assert.equal(titleToSave("   ", "قدیمی"), null);
  assert.equal(titleToSave("قدیمی ", "قدیمی"), null);
  assert.equal(titleToSave("x".repeat(200), "").length, 120);
});

test("the chat header uses the editable title and shows the new name at once", () => {
  const app = src("App.jsx");
  assert.match(app, /<ChatTitle chat=\{chat\} onRename=\{[^}]*patchChat\(\{ title \}\)/);
  assert.match(app, /const keys = \[[^\]]*"title"[^\]]*\]/, "the PATCH answer's title sits over the record until the list reloads");
  const title = src("components/ChatTitle.jsx");
  assert.match(title, /event\.key === "Enter"/);
  assert.match(title, /event\.key === "Escape"/);
  assert.match(title, /onBlur=\{\(\) => finish\(true\)\}/);
});
