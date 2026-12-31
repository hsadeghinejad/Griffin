import test from "node:test";
import assert from "node:assert/strict";
import { planQuotaRows, showsPlanQuota } from "../src/plan-quota.js";

test("a Codex plan's windows become the card's 5-hour and weekly rows", () => {
  const usage = { provider: "openai", windows: [
    { id: "five_hour", label: "5 ساعته", percentage: 100, resetAt: "2026-12-31T11:01:34.000Z" },
    { id: "seven_day", label: "هفتگی", percentage: 63, resetAt: "2027-01-06T04:45:55.000Z" },
  ] };
  assert.deepEqual(planQuotaRows(usage, () => "T"), { updatedAt: "T", rows: [
    { id: "five_hour", label: "5 ساعته", percent: 100, resetsAt: "2026-12-31T11:01:34.000Z" },
    { id: "seven_day", label: "هفتگی", percent: 63, resetsAt: "2027-01-06T04:45:55.000Z" },
  ] });
});

test("no windows, an error or no answer leave the card's «read quota» button", () => {
  assert.equal(planQuotaRows(null), null);
  assert.equal(planQuotaRows({ error: "codex account authentication required" }), null);
  assert.equal(planQuotaRows({ windows: [{ label: "x", percentage: null }] }), null);
  assert.equal(planQuotaRows({ quotaUnavailable: true, windows: [] }), null);
});

test("only an enabled Codex account asks for its plan quota", () => {
  assert.equal(showsPlanQuota({ plan: "codex", enabled: true }), true);
  assert.equal(showsPlanQuota({ plan: "codex", enabled: false }), false);
  assert.equal(showsPlanQuota({ plan: "antigravity", enabled: true }), false);
  assert.equal(showsPlanQuota({ kind: "claude", enabled: true }), false);
});
