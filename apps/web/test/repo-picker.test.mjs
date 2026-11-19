import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

// 2026-10-28 (Ms. Najafi): a new chat's repo list missed repos cloned after the page loaded; it
// came right only once the first message re-mounted the picker. Opening the list reads it again.
test("the repo picker reads the list again each time it opens", () => {
  const src = fs.readFileSync(new URL("../src/components/RepoChips.jsx", import.meta.url), "utf8");
  assert.match(src, /usePolling\(refresh \? `\/api\/repos\?r=\$\{refresh\}` : null/);
  assert.match(src, /const toggle = \(next\) => \{\s*if \(next\) setRefresh\(\(n\) => n \+ 1\);\s*setOpen\(next\);/);
  assert.match(src, /<Popover\.Root open=\{open\} onOpenChange=\{toggle\}>/);
});

// 2026-11-19 (owner): a repo starred as default did not show up in the next new chat: the chip read
// a cached list up to five minutes old, and a repo picked for an earlier new chat stuck to the next.
test("starring a default repo reaches the new chat's chip at once", () => {
  const chips = fs.readFileSync(new URL("../src/components/RepoChips.jsx", import.meta.url), "utf8");
  assert.match(chips, /setDefaultRepo\(out\.default\);[\s\S]{0,300}refreshPolled\("\/api\/repos"\)/);
  const api = fs.readFileSync(new URL("../src/api.js", import.meta.url), "utf8");
  assert.match(api, /for \(const listener of entry\.listeners\) listener\(value\)/);
  assert.match(api, /entry\.listeners\.add\(listener\)/);
  assert.match(api, /entry\.listeners\.delete\(listener\)/);
});

test("a repo picked for one new chat does not carry into the next one", () => {
  const app = fs.readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8");
  assert.match(app, /if \(chatId \|\| page\) setDraft\(\(d\) => \([^\n]*d\.repo !== null[^\n]*repo: null/);
});
