import test from "node:test";
import assert from "node:assert/strict";
import { createBotChannel } from "../src/integrations/bots.mjs";

// A document (an Excel workbook, a PDF) the paired owner sends the bot reaches the agent as a file,
// the way a file in the web message box does; it used to be dropped without a word.
function harness({ data = Buffer.from("PK\x03\x04xlsx-bytes", "latin1"), fail = false } = {}) {
  const calls = [];
  const received = [];
  const api = {
    spec: {},
    async call(method, params) {
      calls.push({ method, params });
      return { message_id: calls.length };
    },
    async downloadFile(fileId) {
      calls.push({ method: "download", params: { fileId } });
      if (fail) throw new Error("download http 500");
      return { data, path: "documents/file_9.xlsx" };
    },
  };
  const bridge = { integration: () => ({ settings: { pairedChats: ["7"] } }), receive: async (_id, from, msg) => received.push({ from, ...msg }) };
  const channel = createBotChannel({ integration: { id: "b", kind: "telegram_bot", settings: {} }, api, bridge, log: {} });
  const update = (message) => channel.handleUpdate({ update_id: 1, message: { message_id: 42, chat: { id: 7, type: "private", first_name: "M" }, from: { id: 7, language_code: "fa" }, ...message } });
  const sends = () => calls.filter((c) => c.method === "sendMessage").map((c) => c.params);
  const downloads = () => calls.filter((c) => c.method === "download");
  return { received, update, sends, downloads };
}

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

test("an Excel file from the owner reaches the agent as a kept file with its name", async () => {
  const h = harness();
  await h.update({ document: { file_id: "d1", file_name: "01 فارس 1405-08-10.xlsx", mime_type: XLSX, file_size: 16 } });
  assert.equal(h.received.length, 1);
  const [msg] = h.received;
  assert.equal(msg.text, "این فایل را ببین.");
  assert.equal(msg.files.length, 1);
  assert.equal(msg.files[0].name, "01 فارس 1405-08-10.xlsx");
  assert.equal(msg.files[0].kept, true, "a workbook is saved on disk for the agent's file tools");
  assert.equal(Buffer.from(msg.files[0].data, "base64").toString("latin1"), "PK\x03\x04xlsx-bytes");
});

test("a caption rides with the file; a text file goes inline", async () => {
  const h = harness({ data: Buffer.from("a,b\n1,2", "utf8") });
  await h.update({ document: { file_id: "d2", file_name: "x.csv", mime_type: "text/csv", file_size: 7 }, caption: "این را ایمپورت کن" });
  assert.equal(h.received[0].text, "این را ایمپورت کن");
  assert.equal(h.received[0].files[0].kept, undefined);
});

test("a file over Telegram's 20 MB is refused in Persian and never downloaded", async () => {
  const h = harness();
  await h.update({ document: { file_id: "d3", file_name: "big.xlsx", mime_type: XLSX, file_size: 25 * 1024 * 1024 } });
  assert.match(h.sends()[0].text, /۲۰ مگابایت/);
  assert.equal(h.downloads().length, 0);
  assert.equal(h.received.length, 0);
});

test("a failed download is told to the sender and nothing reaches the agent", async () => {
  const h = harness({ fail: true });
  await h.update({ document: { file_id: "d4", file_name: "a.xlsx", mime_type: XLSX, file_size: 16 } });
  assert.match(h.sends()[0].text, /نتوانستم دریافت کنم/);
  assert.equal(h.received.length, 0);
});

test("a document from a chat that is not paired is never downloaded", async () => {
  const h = harness();
  await h.update({ chat: { id: 999, type: "private" }, from: { id: 999 }, document: { file_id: "d5", file_name: "a.xlsx", mime_type: XLSX, file_size: 16 } });
  assert.equal(h.downloads().length, 0);
  assert.equal(h.received.length, 0);
});

test("the same update delivered twice (a webhook retry) reaches the agent once", async () => {
  const h = harness();
  const doc = { document: { file_id: "d6", file_name: "a.xlsx", mime_type: XLSX, file_size: 16 } };
  await h.update(doc);
  await h.update(doc);
  assert.equal(h.received.length, 1);
  assert.equal(h.downloads().length, 1);
});
