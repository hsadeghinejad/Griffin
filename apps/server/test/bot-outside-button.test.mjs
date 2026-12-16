import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createBotChannel, parseTapCallback, recordBotTap } from "../src/integrations/bots.mjs";

// An outside button: a script on the box sends a message with the bot's token and a button
// `x:<name>:<value>` (the excel queue asks «start the next workbook?»). The owner's tap is written
// down for that script; nobody else's tap counts.
function harness({ mayAnswer = true, fail = false } = {}) {
  const calls = [];
  const taps = [];
  const api = { spec: {}, async call(method, params) { calls.push({ method, params }); return { message_id: 1 }; } };
  const bridge = {
    integration: () => ({ settings: { pairedChats: ["7"] } }),
    mayAnswerIn: () => mayAnswer,
    receive: async () => assert.fail("a tap is not a message to the agent"),
    answerOwnerAsk: async () => assert.fail("a tap is not an answer to a question"),
  };
  const onTap = async (tap) => { if (fail) throw new Error("disk full"); taps.push(tap); };
  const channel = createBotChannel({ integration: { id: "b", kind: "telegram_bot", settings: {} }, api, bridge, onTap, log: {} });
  const tap = (chat, data = "x:excel-queue:go-ab12") => channel.handleUpdate({
    update_id: 5,
    callback_query: {
      id: "q1", data, from: { id: Number(chat) },
      message: { message_id: 99, chat: { id: Number(chat) }, text: "اکسل بعدی: زاگرس", reply_markup: { inline_keyboard: [[{ text: "✅ شروع کن", callback_data: data }]] } },
    },
  });
  const of = (m) => calls.filter((c) => c.method === m).map((c) => c.params);
  return { taps, tap, of };
}

test("the callback format is strict", () => {
  assert.deepEqual(parseTapCallback("x:excel-queue:go-ab12"), { name: "excel-queue", value: "go-ab12" });
  for (const bad of ["x:Excel:go", "x:excel-queue:", "x:../etc:go", "x:a:b/c", "a:abcdef:0", "x:a:b:c", ""]) assert.equal(parseTapCallback(bad), null, bad);
});

test("the owner's tap is recorded, acknowledged and the buttons leave the message", async () => {
  const h = harness();
  await h.tap("7");
  assert.equal(h.taps.length, 1);
  assert.deepEqual({ ...h.taps[0] }, { integrationId: "b", name: "excel-queue", value: "go-ab12", label: "✅ شروع کن", chat: "7", senderId: 7, messageId: 99 });
  assert.equal(h.of("answerCallbackQuery")[0].text, "✅ ثبت شد");
  const [edit] = h.of("editMessageText");
  assert.deepEqual(edit.reply_markup, { inline_keyboard: [] });
  assert.match(edit.text, /زاگرس\n\n☑️ زدید: ✅ شروع کن$/);
});

test("a tap from an unpaired chat or a non-owner in a group is refused and not recorded", async () => {
  const stranger = harness();
  await stranger.tap("8");
  assert.equal(stranger.taps.length, 0);
  assert.match(stranger.of("answerCallbackQuery")[0].text, /فقط صاحب/);
  const member = harness({ mayAnswer: false });
  await member.tap("7");
  assert.equal(member.taps.length, 0);
  assert.equal(member.of("editMessageText").length, 0);
});

test("a failed write keeps the buttons and says so", async () => {
  const h = harness({ fail: true });
  await h.tap("7");
  assert.match(h.of("answerCallbackQuery")[0].text, /ثبت نشد/);
  assert.equal(h.of("editMessageText").length, 0);
});

test("recordBotTap appends one JSON line per tap", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "taps-"));
  await recordBotTap(dir, { integrationId: "b", name: "excel-queue", value: "go-1", label: "ok", chat: "7", senderId: 7, messageId: 3 });
  await recordBotTap(dir, { integrationId: "b", name: "excel-queue", value: "go-2", chat: "7" });
  const lines = fs.readFileSync(path.join(dir, "excel-queue.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.deepEqual(lines.map((l) => l.value), ["go-1", "go-2"]);
  assert.equal(lines[0].message, 3);
  fs.rmSync(dir, { recursive: true });
});
