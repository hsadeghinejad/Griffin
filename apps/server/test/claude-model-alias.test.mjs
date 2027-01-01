import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveModel } from "../src/providers/claude.mjs";

// 2026-10-10: the Anthropic API stopped resolving bare aliases ("model: opus" → 404) and every
// colleague thread died with "Unknown Model". The provider must map the short names to a full id.
test("claude model aliases map to current full ids; full ids pass through", () => {
  assert.equal(resolveModel("opus"), "claude-opus-5-5");
  assert.equal(resolveModel("Sonnet"), "claude-sonnet-5-5");
  assert.equal(resolveModel("haiku"), "claude-haiku-5-5");
  assert.equal(resolveModel("claude-opus-5-5"), "claude-opus-5-5");
  assert.equal(resolveModel(""), "");
});

// Karsara's menu reads ۱ Opus 5.5 / ۲ Fable 5.2 / ۳ Sonnet 5.5 / ۴ Haiku 5.5. Fable is an
// alias like the others (bare "fable" 404s like bare "opus" did), and is listed only where the
// install says its plan has it (GRIFFIN_CLAUDE_FABLE), so other installs' menus are unchanged.
test("fable resolves to a full id; the menu lists it after Opus only with GRIFFIN_CLAUDE_FABLE", async () => {
  const { claudeModelList, versionLabel } = await import("../src/providers/claude.mjs");
  assert.equal(resolveModel("fable"), "claude-fable-5-2");
  assert.deepEqual(claudeModelList({}).map((m) => m.id), ["opus", "claude-opus-5-6", "sonnet", "haiku"]);
  assert.deepEqual(claudeModelList({ GRIFFIN_CLAUDE_FABLE: "1" }).map((m) => m.id), ["opus", "claude-opus-5-6", "fable", "sonnet", "haiku"]);
  assert.deepEqual(claudeModelList({ GRIFFIN_CLAUDE_FABLE: "1" }).map((m) => m.label), ["Opus 5.5", "Opus 5.6", "Fable 5.2", "Sonnet 5.5", "Haiku 5.5"]);
  assert.equal(claudeModelList({ GRIFFIN_CLAUDE_FABLE: "0" }).length, 4);
  assert.equal(claudeModelList({}).find((m) => m.id === "opus").name, "Claude Opus");
  assert.equal(versionLabel("claude-opus-4-8"), "Opus 4.8");
  assert.equal(versionLabel("claude-opus-5"), "Opus 5");
  assert.equal(versionLabel("gpt-5"), null);
});

// GRIFFIN_CLAUDE_FABLE used to be read once at start: the Settings key did nothing until a restart.
test("CLAUDE_FABLE is a live Settings key: the provider's model list follows it without a restart", async () => {
  const { createClaudeProvider } = await import("../src/providers/claude.mjs");
  const { setConfigOverrides } = await import("../src/env.mjs");
  const { CONFIG_SCHEMA } = await import("../src/config.mjs");
  const key = CONFIG_SCHEMA.find((k) => k.key === "CLAUDE_FABLE");
  assert.ok(key?.live, "a live Settings key");
  assert.equal(key.options[0], "off", "off first (the default)");
  const provider = createClaudeProvider({ apiKey: "sk-ant-api-test" });
  let settings = {};
  setConfigOverrides(() => settings);
  try {
    assert.deepEqual((await provider.listModels()).map((m) => m.id), ["opus", "claude-opus-5-6", "sonnet", "haiku"]);
    settings = { CLAUDE_FABLE: "on" };
    assert.deepEqual((await provider.listModels()).map((m) => m.id), ["opus", "claude-opus-5-6", "fable", "sonnet", "haiku"]);
    settings = { CLAUDE_FABLE: "off" };
    assert.equal((await provider.listModels()).length, 4);
  } finally {
    setConfigOverrides(null);
  }
});

// Owner 2027-01-01: «Opus 5.6 رو اضافه کن». SDK 0.3.358 knows it; it is its own menu row, and
// «opus» stays on 5.5 so chats and the Excel queue on «opus» do not switch model unasked.
test("Opus 5.6 is its own row after Opus; the opus alias stays on 5.5", async () => {
  const { claudeModelList, defaultEffortOf, withCliModels } = await import("../src/providers/claude.mjs");
  const { priceOf } = await import("../src/pricing.mjs");
  const row = claudeModelList({}).find((m) => m.id === "claude-opus-5-6");
  assert.equal(row.name, "Claude Opus 5.6");
  assert.equal(row.label, "Opus 5.6");
  assert.equal(row.defaultEffort, "medium");
  assert.equal(resolveModel("claude-opus-5-6"), "claude-opus-5-6");
  assert.equal(resolveModel("opus"), "claude-opus-5-5");
  assert.equal(defaultEffortOf("claude-sonnet-5-6"), "medium");
  assert.equal(priceOf("claude-opus-5-6").label, "Opus 5.6");
  assert.equal(priceOf("claude-opus-5-6").output, 20);
  assert.equal(priceOf("opus").label, "Opus 5.5");
  // Claude Code listing the same id (plain or [1m]) adds no second row.
  const menu = withCliModels(claudeModelList({}), [{ value: "claude-opus-5-6" }, { value: "claude-opus-5-6[1m]" }]);
  assert.equal(menu.filter((m) => /opus-5-6/.test(m.id)).length, 1);
  assert.deepEqual(menu.map((m) => m.id).slice(0, 2), ["opus", "claude-opus-5-6"]);
});

// The bundled CLI refuses a model newer than itself, so the installed SDK must know the id.
test("the installed Claude Agent SDK knows claude-opus-5-6", async () => {
  const { readFileSync, readdirSync } = await import("node:fs");
  const { createRequire } = await import("node:module");
  const { dirname, join } = await import("node:path");
  const dir = dirname(createRequire(import.meta.url).resolve("@anthropic-ai/claude-agent-sdk"));
  const hit = readdirSync(dir).filter((f) => f.endsWith(".mjs")).some((f) => readFileSync(join(dir, f), "utf8").includes("claude-opus-5-6"));
  assert.ok(hit, "SDK too old for Opus 5.6");
});
