import test from "node:test";
import assert from "node:assert/strict";
import { frameSections, isRule, splitSection } from "../src/sections.js";

// Streamdown's blocks for «intro --- draft --- note»: rules and blank lines are blocks of their own.
const blocks = ["این متن را بفرستید:", "\n\n", "---", "\n\n", "سلام.", "\n\n", "- یک\n- دو", "\n\n", "```\n---\n```", "\n\n", "***", "\n\n", "یادداشت"];

test("the part after a rule, up to the next rule, is one section that starts with the rule", () => {
  assert.deepEqual(frameSections(blocks), ["این متن را بفرستید:", "\n\n", "---\n\n\n\nسلام.\n\n- یک\n- دو\n\n```\n---\n```\n\n", "***\n\n\n\nیادداشت"]);
});

test("a section reads back as its rule and its body; other blocks are not sections", () => {
  const [, , draft, note] = frameSections(blocks);
  assert.deepEqual(splitSection(draft), { rule: "---", body: "سلام.\n\n- یک\n- دو\n\n```\n---\n```\n\n" });
  assert.deepEqual(splitSection(note), { rule: "***", body: "یادداشت" });
  assert.equal(splitSection("سلام."), null);
  // A setext heading starts with its title, and a code block with its fence.
  assert.equal(splitSection("Title\n---"), null);
  assert.equal(splitSection("```\n---\n```"), null);
});

test("an answer without a rule is left as is; a trailing rule is a section with no body", () => {
  assert.deepEqual(frameSections(["a", "\n\n", "b"]), ["a", "\n\n", "b"]);
  assert.deepEqual(splitSection(frameSections(["a", "\n\n", "---"])[2]), { rule: "---", body: "" });
});

test("rules: three or more of one mark, spaces allowed; not a table row or two dashes", () => {
  for (const rule of ["---", "***", "___", "- - -", "-----", "  ---  ", "-- -"]) assert.equal(isRule(rule), true, rule);
  for (const text of ["--", "|---|---|", "--- a", "-*-"]) assert.equal(isRule(text), false, text);
});
