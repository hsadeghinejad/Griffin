import test from "node:test";
import assert from "node:assert/strict";
import { applyEvent, foldEvents } from "@griffin/timeline";
import { displayRoute } from "../src/chat-route.js";

const claude = { provider: "claude-2", model: "claude-opus-5-6" };
const codex = { provider: "openai-codex2", model: "gpt-6.3-astra" };
const pin = "claude-2:claude-opus-5-6";
const prediction = { pinned: null, run: claude, why: null };
const started = (id, data) => ({ id, runId: String(id), type: "run.started", data });

test("a live handoff and a reopened chat show the same provider, even with a queued user message", () => {
  const events = [started(1, claude), { id: 2, runId: "1", type: "run.finished", data: { status: "error" } },
    started(3, codex), { id: 4, type: "user", data: { text: "next", intent: "queue" } }];
  const restored = JSON.parse(JSON.stringify(foldEvents(events)));
  const streamed = events.slice(1).reduce(applyEvent, foldEvents(events.slice(0, 1)));
  for (const timeline of [streamed, restored]) {
    const last = timeline.messages.findLast(m => m.role === "assistant");
    assert.equal(last.status, "running");
    const active = { provider: last.provider, model: last.model };
    assert.deepEqual(displayRoute(active, prediction, "").run, codex);
    assert.deepEqual(displayRoute(active, { ...prediction, pinned: claude }, pin).run, codex);
  }
});

test("between turns the latest matching prediction wins, including automatic chats", () => {
  assert.equal(displayRoute(null, prediction, ""), prediction);
  const fallback = { pinned: claude, run: codex, why: "limit" };
  assert.equal(displayRoute(null, fallback, pin), fallback);
  assert.equal(displayRoute(null, fallback, ""), null);
  assert.equal(displayRoute(null, prediction, pin), null);
  assert.equal(displayRoute(null, { ...prediction, stale: true }, ""), null);
  assert.equal(displayRoute(codex, fallback, pin).why, "limit");
  assert.equal(displayRoute(claude, fallback, pin).why, null);
});

test("an account switch on the same model updates the provider, old events still show the model", () => {
  const other = { ...claude, provider: "claude-3" };
  assert.equal(displayRoute(other, prediction, "").run.provider, other.provider);
  assert.equal(displayRoute({ model: codex.model }, prediction, "").run.model, codex.model);
  assert.equal(displayRoute({}, prediction, ""), prediction);
});
