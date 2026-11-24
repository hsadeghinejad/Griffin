// Owner chats that work in a worktree and have been idle for a while are archived: the chat goes
// to the archive and the archive gives its worktree back when nothing would be lost (index.mjs).
// Never a pinned chat, nor one whose work is not over: a run (its own or a side chat's), a
// question waiting for an answer, kept messages waiting to be resent, delegated subtasks
// (`isBusy(chatId)`). A side chat's activity counts for its main chat.
export function archiveIdleChats({ store, idleMs, isBusy = () => false, now = Date.now() }) {
  const archived = [];
  for (const row of store.listWorktreeChats()) {
    const last = Math.max(Date.parse(row.updated_at) || now, Date.parse(row.side_updated_at || "") || 0);
    if (now - last < idleMs) continue;
    if ([row.id, ...store.listSideChats(row.id).map((side) => side.id)].some(isBusy)) continue;
    const days = Math.floor((now - last) / 86_400_000).toLocaleString("fa-IR");
    store.appendEvent(row.id, null, "note", { text: `بعد از ${days} روز بی‌کاری بایگانی شد.` });
    store.updateChat(row.id, { archived: true });
    archived.push(row.id);
  }
  return archived;
}

// Work that starts by itself in an archived chat (a `later` wake, a delegated result coming back,
// a scheduled follow-up) brings the chat out of the archive, so its result shows in the list
// instead of an unread badge the owner never sees under «بیشتر» (owner 2026-11-24). Only the
// owner's own top-level chats: a job's hidden chat, a peer's or a person's chat, a side chat or a
// subtask stays where it is. True when the chat came back.
export function returnFromArchive(store, chatId) {
  const chat = store.getChat(chatId);
  if (!chat?.archived || (chat.caller || "owner") !== "owner") return false;
  if (chat.job_id || chat.parent_chat_id || chat.side_of || chat.sim || chat.person_id) return false;
  store.updateChat(chat.id, { archived: false });
  store.appendEvent(chat.id, null, "note", { text: "کار تازه‌ای در این گفتگو شروع شد؛ از بایگانی بیرون آمد." });
  return true;
}
