import test from "node:test";
import assert from "node:assert/strict";
import { createBotChannel, voiceType } from "../src/integrations/bots.mjs";

// A voice to the bot is written down by the speech service (stt.mjs), shown back as a reply to it,
// and reaches the agent as the words that were said.
function harness({ transcribe, html = false } = {}) {
  const calls = [];
  const received = [];
  const api = {
    spec: { html },
    async call(method, params) {
      calls.push({ method, params });
      return { message_id: calls.length };
    },
    async downloadFile(fileId) {
      calls.push({ method: "download", params: { fileId } });
      return { data: Buffer.from([1, 2, 3]), path: "voice/file_1.oga" };
    },
  };
  const bridge = { integration: () => ({ settings: { pairedChats: ["7"] } }), receive: async (_id, from, msg) => received.push({ from, ...msg }) };
  const channel = createBotChannel({ integration: { id: "b", kind: "telegram_bot", settings: {} }, api, bridge, transcribe, log: {} });
  const update = (message) => channel.handleUpdate({ update_id: 1, message: { message_id: 42, chat: { id: 7, type: "private", first_name: "M" }, from: { id: 7, language_code: "fa" }, ...message } });
  const sends = () => calls.filter((c) => c.method === "sendMessage").map((c) => c.params);
  return { calls, received, update, sends };
}

test("a voice is transcribed, the words go back as a reply and reach the agent as the message", async () => {
  const seen = [];
  const h = harness({ transcribe: async (bytes, type) => (seen.push({ bytes: [...bytes], type }), " سلام، دیسک را ببین ") });
  await h.update({ voice: { file_id: "v1", mime_type: "audio/ogg", duration: 3, file_size: 3 } });
  assert.deepEqual(seen, [{ bytes: [1, 2, 3], type: "audio/ogg" }]);
  const [echo] = h.sends();
  assert.match(echo.text, /^🎙 سلام، دیسک را ببین(\n\n— .+)?$/);
  assert.equal(echo.reply_parameters.message_id, 42);
  assert.equal(h.received.length, 1);
  assert.match(h.received[0].text, /وویس/);
  assert.match(h.received[0].text, /سلام، دیسک را ببین$/);
});

test("a caption rides with the voice's words; an audio file goes the same way", async () => {
  const h = harness({ transcribe: async () => "متن صدا" });
  await h.update({ audio: { file_id: "a1", mime_type: "audio/mpeg", file_size: 10 }, caption: "این را گوش کن" });
  assert.match(h.received[0].text, /^این را گوش کن\n\n.*متن صدا$/s);
});

test("a failed or empty transcript is said to the sender in Persian and nothing reaches the agent", async () => {
  const failing = harness({ transcribe: async () => { throw Object.assign(new Error("اعتبار سرویس تبدیل صدا کافی نیست"), { status: 502 }); } });
  await failing.update({ voice: { file_id: "v1", mime_type: "audio/ogg", file_size: 3 } });
  assert.match(failing.sends()[0].text, /اعتبار سرویس/);
  assert.equal(failing.received.length, 0);

  const silent = harness({ transcribe: async () => "" });
  await silent.update({ voice: { file_id: "v1", mime_type: "audio/ogg", file_size: 3 } });
  assert.match(silent.sends()[0].text, /حرفی نشنیدم/);
  assert.equal(silent.received.length, 0);
});

test("no speech service, or a voice over the cap: the sender is told and nothing is downloaded", async () => {
  const none = harness({ transcribe: null });
  await none.update({ voice: { file_id: "v1", mime_type: "audio/ogg", file_size: 3 } });
  assert.match(none.sends()[0].text, /راه نیفتاده/);
  assert.equal(none.calls.filter((c) => c.method === "download").length, 0);
  assert.equal(none.received.length, 0);

  const big = harness({ transcribe: async () => assert.fail("must not transcribe") });
  await big.update({ voice: { file_id: "v1", mime_type: "audio/ogg", file_size: 30 * 1024 * 1024 } });
  assert.match(big.sends()[0].text, /بلند/);
  assert.equal(big.calls.filter((c) => c.method === "download").length, 0);
});

test("a voice from a chat that is not paired is never downloaded", async () => {
  const h = harness({ transcribe: async () => assert.fail("must not transcribe") });
  await h.update({ chat: { id: 999, type: "private" }, from: { id: 999 }, voice: { file_id: "v1", mime_type: "audio/ogg", file_size: 3 } });
  assert.equal(h.calls.filter((c) => c.method === "download").length, 0);
  assert.equal(h.received.length, 0);
});

test("voiceType maps Telegram and Bale mime types (or the file name) to what the speech service takes", () => {
  assert.equal(voiceType({ mime_type: "audio/ogg" }), "audio/ogg");
  assert.equal(voiceType({ mime_type: "audio/opus" }), "audio/ogg");
  assert.equal(voiceType({ mime_type: "audio/mp3" }), "audio/mpeg");
  assert.equal(voiceType({}, "music/a.mp3"), "audio/mpeg");
  assert.equal(voiceType({}, "voice/file_1.oga"), "audio/ogg");
});
