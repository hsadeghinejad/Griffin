// Each chat's issues (owner 2026-11-20: «چون تعداد چت ها زیاده مسئله ایی که داریم رو گم میکنم…»; then
// «فقط میخوام داخل چت باشه»): the problems raised in a chat, which are resolved, being discussed or left,
// shown by the chat's «مسائل» button. After a run of one of his own chats ends, a tool-less model reads
// what was said since the last read and updates the list: a new issue, a step done on an old one, an issue
// another chat already raised (one issue, both chats), or resolved. kv "issues" = { seq, items: [issue] };
// kv issuescan:<chatId> = { at } — the time of the last message already read. One chat at a time, one
// queue: the list is one blob, and a burst of finished runs must not become a burst of model calls.
//
// issue = { id, title, summary, status: "open"|"discussing"|"resolved", done[], doing[], todo[], waiting,
//           chats: [chatId], createdAt, updatedAt, closedAt?, by?: "owner" }
// What the chat shows as «مانده» is status open, or «در حال بحث» nobody touched for a day.

import { finalText, foldEvents, wholeRun } from "@griffin/timeline";
import { maskText } from "./redact.mjs";

export const ISSUES_KEY = "issues";
const scanKey = (chatId) => `issuescan:${chatId}`;
export const STATUSES = ["open", "discussing", "resolved"];
const MAX_ITEMS = 400;
const MAX_STEPS = 8;
const STALE_MS = 24 * 3600_000;
const DEBOUNCE_MS = 15_000;
const CHAT_TEXT_CAP = 14_000;

const clean = (text, max = 200) => maskText(String(text ?? "")).replace(/\s+/g, " ").trim().slice(0, max);
const steps = (list) => (Array.isArray(list) ? list : []).map((s) => clean(s, 160)).filter(Boolean).slice(0, MAX_STEPS);

export const ISSUES_PROMPT = `You keep a short list of the ISSUES the owner raised in his chats with his assistant: problems,
requests, things to fix or decide. You get the issues already on the list and the new part of ONE chat. Reply with
ONLY a JSON object, no prose, no code fence:
{"issues":[{"id":"<id of an issue on the list, or omit for a new one>","title":"...","summary":"...","status":"open|discussing|resolved","done":["..."],"doing":["..."],"todo":["..."],"waiting":"..."}]}

Rules:
- List only issues the new part raised or moved. Nothing changed: {"issues":[]}. Small talk, greetings and a
  plain question answered in one go are not issues.
- The same problem already on the list (even from another chat) is that issue: give its id, never a duplicate.
- title: 3 to 9 words naming the problem, not the request ("بکاپ شبانهٔ دیتابیس کامل نمی‌شود").
- summary: one or two plain sentences: what the problem is and where it stands now. Say "احتمالاً" for a guess.
- status: "resolved" only when the chat shows it is fixed, answered or no longer wanted; "discussing" while it
  is being worked on or talked about; "open" when it was raised or left and nobody is working on it now.
- done / doing / todo: short steps (max 5 each), what was done, what is in progress, what is left.
- waiting: who or what it waits on now, in a few words ("تأیید شما", "بازبینی مرج‌ریکوئست"), or "".
- Write every text in the language of the chat (Persian when it is Persian). Never copy a secret, token or password.`;

/** The part of a chat not read yet, as plain lines (the owner's messages and the assistant's answers). */
export function chatDelta(messages, sinceAt = null) {
  const seen = new Set();
  const lines = [];
  let lastAt = sinceAt;
  for (const m of messages || []) {
    const at = m.role === "assistant" ? m.endedAt || m.startedAt : m.at;
    if (m.role === "user") {
      if (sinceAt && at && at <= sinceAt) continue;
      const text = String(m.text || "").trim();
      if (text) lines.push(`Owner: ${text.slice(0, 2000)}`);
    } else if (m.role === "assistant") {
      if (m.status === "running" || seen.has(m.runId)) continue;
      seen.add(m.runId);
      const whole = wholeRun(messages, m.runId) || m;
      const end = whole.endedAt || whole.startedAt;
      if (sinceAt && end && end <= sinceAt) continue;
      const text = finalText(whole).trim();
      if (text) lines.push(`Assistant: ${text.slice(0, 3000)}`);
    } else continue;
    if (at && (!lastAt || at > lastAt)) lastAt = at;
  }
  let text = lines.join("\n\n");
  if (text.length > CHAT_TEXT_CAP) text = `…${text.slice(-CHAT_TEXT_CAP)}`;
  return { text, lastAt };
}

/** The model's answer -> its issues array, or null when it is not the JSON asked for. */
export function parseIssues(raw) {
  const text = String(raw || "").trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(text.slice(start, end + 1));
    return Array.isArray(parsed?.issues) ? parsed.issues : null;
  } catch {
    return null;
  }
}

export const getIssues = (store) => store.getKv(ISSUES_KEY) || { seq: 0, items: [] };
const saveIssues = (store, board) => {
  // The oldest resolved go first when the list grows past its cap.
  let items = board.items;
  if (items.length > MAX_ITEMS) {
    const resolved = items.filter((i) => i.status === "resolved").sort((a, b) => String(a.updatedAt).localeCompare(String(b.updatedAt)));
    const drop = new Set(resolved.slice(0, items.length - MAX_ITEMS).map((i) => i.id));
    items = items.filter((i) => !drop.has(i.id));
  }
  store.setKv(ISSUES_KEY, { ...board, items });
};

/** Merge the model's updates for one chat into the board. Pure on the board; returns { board, changed }. */
export function mergeIssues(board, chatId, updates, now = new Date().toISOString()) {
  const items = board.items.slice();
  let seq = board.seq || 0;
  const changed = [];
  for (const u of Array.isArray(updates) ? updates : []) {
    if (!u || typeof u !== "object") continue;
    const status = STATUSES.includes(u.status) ? u.status : null;
    const at = u.id ? items.findIndex((i) => i.id === String(u.id)) : -1;
    if (at >= 0) {
      const old = items[at];
      const next = {
        ...old,
        title: clean(u.title) || old.title,
        summary: clean(u.summary, 600) || old.summary,
        status: status || old.status,
        done: u.done ? steps(u.done) : old.done,
        doing: u.doing ? steps(u.doing) : old.doing,
        todo: u.todo ? steps(u.todo) : old.todo,
        waiting: u.waiting !== undefined ? clean(u.waiting, 120) : old.waiting,
        chats: old.chats.includes(chatId) ? old.chats : [...old.chats, chatId],
        updatedAt: now,
      };
      if (next.status === "resolved" && old.status !== "resolved") next.closedAt = now;
      if (next.status !== "resolved") delete next.closedAt;
      delete next.by;
      items[at] = next;
      changed.push(next.id);
      continue;
    }
    const title = clean(u.title);
    if (!title) continue;
    seq += 1;
    const issue = {
      id: `i${seq}`,
      title,
      summary: clean(u.summary, 600),
      status: status || "open",
      done: steps(u.done),
      doing: steps(u.doing),
      todo: steps(u.todo),
      waiting: clean(u.waiting, 120),
      chats: [chatId],
      createdAt: now,
      updatedAt: now,
      ...(status === "resolved" ? { closedAt: now } : {}),
    };
    items.push(issue);
    changed.push(issue.id);
  }
  return { board: { ...board, seq, items }, changed };
}

/** What the page calls it: «در حال بحث» nobody touched for a day is «مانده» again. */
export function shownStatus(issue, nowMs = Date.now()) {
  if (issue.status === "discussing" && nowMs - Date.parse(issue.updatedAt || 0) > STALE_MS) return "open";
  return issue.status;
}

/** The list the page reads: newest first, each with its chats' titles and the status it shows. */
export function issuesView(store, { chatId = null, nowMs = Date.now() } = {}) {
  const { items } = getIssues(store);
  const titles = new Map();
  const chatOf = (id) => {
    if (!titles.has(id)) {
      const chat = store.getChat(id);
      titles.set(id, chat ? { id, title: chat.title, archived: Boolean(chat.archived) } : null);
    }
    return titles.get(id);
  };
  const list = items
    .filter((i) => !chatId || i.chats.includes(chatId))
    .map((i) => ({ ...i, shown: shownStatus(i, nowMs), chats: i.chats.map(chatOf).filter(Boolean) }))
    .filter((i) => i.chats.length)
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  const counts = { open: 0, discussing: 0, resolved: 0 };
  for (const i of list) counts[i.shown] += 1;
  return { issues: list, counts };
}

/** His own chats only: not a job's, an ops room's, a colleague's agent's or a simulation. */
export function scansChat(chat) {
  return Boolean(chat) && !chat.job_id && !chat.sim && !chat.side_of && (chat.caller || "owner") === "owner";
}

export function createIssueTracker({ store, generate, timelines = null, log = console, debounceMs = DEBOUNCE_MS }) {
  const timers = new Map();
  const queue = [];
  let busy = false;
  let current = null;
  // A read that failed (no model account, a bad answer) is not retried by opening the chat for a while.
  const failed = new Map();
  const FAIL_PAUSE_MS = 10 * 60_000;

  async function scan(chatId) {
    const chat = store.getChat(chatId);
    if (!scansChat(chat)) return { skipped: true };
    const since = store.getKv(scanKey(chatId))?.at || null;
    const { messages } = timelines ? (await timelines.get(chatId)).timeline : foldEvents(store.allEvents(chatId));
    const { text, lastAt } = chatDelta(messages, since);
    if (!text) {
      // Nothing said yet: marked read, so opening it does not queue it again and again.
      if (!since) store.setKv(scanKey(chatId), { at: lastAt || new Date().toISOString() });
      return { changed: [] };
    }
    const board = getIssues(store);
    // The model sees this chat's issues whole, and the others still open by title, to join a problem
    // another chat already raised instead of listing it twice.
    const mine = board.items.filter((i) => i.chats.includes(chatId));
    const others = board.items.filter((i) => !i.chats.includes(chatId) && i.status !== "resolved").slice(-60);
    const known = [
      ...mine.map((i) => ({ id: i.id, title: i.title, summary: i.summary, status: i.status, done: i.done, doing: i.doing, todo: i.todo, waiting: i.waiting })),
      ...others.map((i) => ({ id: i.id, title: i.title, status: i.status })),
    ];
    const prompt = `${ISSUES_PROMPT}\n\nIssues on the list:\n${JSON.stringify(known)}\n\nChat «${chat.title}», ${since ? "new part" : "the conversation"}:\n${text}`;
    const updates = parseIssues(await generate(prompt));
    if (!updates) throw new Error("the model's answer was not the issues JSON");
    // Read again: the owner may have changed the list while the model was thinking.
    const merged = mergeIssues(getIssues(store), chatId, updates);
    if (merged.changed.length) saveIssues(store, merged.board);
    store.setKv(scanKey(chatId), { at: lastAt || new Date().toISOString() });
    return { changed: merged.changed };
  }

  async function drain() {
    if (busy) return;
    busy = true;
    try {
      while (queue.length) {
        const chatId = queue.shift();
        current = chatId;
        try {
          await scan(chatId);
        } catch (error) {
          log.error?.(`[issues] ${chatId}: ${error.message}`);
          failed.set(chatId, Date.now());
        } finally {
          current = null;
        }
      }
    } finally {
      busy = false;
    }
  }

  const enqueue = (chatId) => {
    if (!queue.includes(chatId)) queue.push(chatId);
    drain();
  };

  return {
    scan,
    /** A run ended: read the chat a little later (a follow-up message often comes right after). */
    onFinished(chatId) {
      const root = store.rootChatId(chatId);
      if (!scansChat(store.getChat(root))) return;
      clearTimeout(timers.get(root));
      timers.set(root, setTimeout(() => {
        timers.delete(root);
        enqueue(root);
      }, debounceMs));
      timers.get(root).unref?.();
    },
    /** His own chats active in the last `days` that were never read: read them, one by one. */
    backfill(days = 14) {
      const since = new Date(Date.now() - days * 86_400_000).toISOString();
      const chats = store.listChats({ archived: false }).filter((c) => scansChat(c) && c.updated_at >= since && !store.getKv(scanKey(c.id)));
      for (const c of chats) enqueue(c.id);
      return chats.length;
    },
    /** Read this chat now (the owner asked from its pane). */
    now(chatId) {
      const root = store.rootChatId(chatId);
      if (scansChat(store.getChat(root))) enqueue(root);
    },
    pending: () => queue.length + (busy ? 1 : 0),
    /** Waiting in the queue or being read right now. */
    queued: (chatId) => queue.includes(chatId) || current === chatId,
    failedLately: (chatId) => Date.now() - (failed.get(chatId) || 0) < FAIL_PAUSE_MS,
  };
}

/** The owner's own changes: a status he sets by hand, or an issue removed as wrongly listed. */
export function editIssue(store, id, change, now = new Date().toISOString()) {
  const board = getIssues(store);
  const at = board.items.findIndex((i) => i.id === id);
  if (at < 0) return { error: "not found" };
  if (change.remove) {
    saveIssues(store, { ...board, items: board.items.filter((i) => i.id !== id) });
    return { removed: true };
  }
  if (!STATUSES.includes(change.status)) return { error: "status must be open, discussing or resolved" };
  const old = board.items[at];
  const next = { ...old, status: change.status, updatedAt: now, by: "owner" };
  if (change.status === "resolved") next.closedAt = old.closedAt || now;
  else delete next.closedAt;
  const items = board.items.slice();
  items[at] = next;
  saveIssues(store, { ...board, items });
  return { issue: next };
}

export function issueRoutes(api, { store, tracker }) {
  api.get("/api/chats/:id/issues", (c) => {
    const chat = store.getChat(c.req.param("id"));
    if (!chat) return c.json({ error: "not found" }, 404);
    const root = store.rootChatId(chat.id);
    // A chat from before the issues existed (or never read): opening its issues reads it now.
    const reading = Boolean(tracker) && scansChat(store.getChat(root)) && !store.getKv(scanKey(root)) && !tracker.queued(root) && !tracker.failedLately(root);
    if (reading) tracker.now(root);
    return c.json({ ...issuesView(store, { chatId: root }), pending: tracker?.pending() || 0, reading: reading || Boolean(tracker?.queued(root)) });
  });
  api.post("/api/issues/backfill", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const days = Math.min(60, Math.max(1, Number(body.days) || 14));
    return c.json({ queued: tracker ? tracker.backfill(days) : 0 });
  });
  api.post("/api/chats/:id/issues/scan", (c) => {
    const chat = store.getChat(c.req.param("id"));
    if (!scansChat(chat)) return c.json({ error: "not found" }, 404);
    tracker?.now(chat.id);
    return c.json({ queued: true });
  });
  api.patch("/api/issues/:id", async (c) => {
    const result = editIssue(store, c.req.param("id"), await c.req.json().catch(() => ({})));
    if (result.error) return c.json({ error: result.error }, result.error === "not found" ? 404 : 400);
    return c.json(result);
  });
}
