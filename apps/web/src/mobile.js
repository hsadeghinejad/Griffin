// The phone layout (below the md breakpoint, 768px): the chat list is the first screen, a chat opens
// over it and «back» (the arrow, the phone's own back, a swipe from the edge) returns to the list. The
// rules live here as plain functions; App.jsx and MobileShell.jsx only draw what they say.
import { useSyncExternalStore } from "react";
import { num, t } from "./i18n.js";

export const PHONE_QUERY = "(max-width: 767px)";

const media = () => (typeof window !== "undefined" && window.matchMedia ? window.matchMedia(PHONE_QUERY) : null);
const subscribe = (onChange) => {
  const mq = media();
  mq?.addEventListener?.("change", onChange);
  return () => mq?.removeEventListener?.("change", onChange);
};

/** Is the window phone-narrow right now (follows a rotation or a resized window)? */
export function useIsPhone() {
  return useSyncExternalStore(subscribe, () => Boolean(media()?.matches), () => false);
}

/** The same question at the moment of a tap (a callback made before a rotation must not go stale). */
export const phoneNow = () => Boolean(media()?.matches);

// A new chat's box has its own address on a phone, so «back» from it is the list. On a wide screen
// «#/new» draws exactly what «#/» does.
export const COMPOSE_HASH = "#/new";
export const isListHash = (hash) => hash === "" || hash === "#" || hash === "#/";

/**
 * Which phone screen the address asks for: "list" (the home), "compose" (a new chat's box),
 * "chat" (an open chat) or "page" (settings, jobs, … — they keep their own back button).
 */
export function phoneScreen({ hash, chatId, page }) {
  if (page) return "page";
  if (chatId) return "chat";
  return isListHash(hash) ? "list" : "compose";
}

/**
 * Leaving the new chat's box for the chat it created (or anything else) replaces its history entry:
 * the phone's back from that chat lands on the list, not on an empty box.
 */
export const replacesHistory = (currentHash) => currentHash === COMPOSE_HASH;

// The chips above the phone's list: how many chats are in each state, and a tap filters to it.
export const CHIP_STATES = [
  { id: "ask", label: t("منتظر شما"), tone: "signal" },
  { id: "running", label: t("در کار"), tone: "primary" },
  { id: "unread", label: t("نخوانده"), tone: "muted" },
  { id: "error", label: t("خطا"), tone: "bad" },
];

/** Counts per chip, with the list's own filter, so a chip's number is what its tap shows. */
export function chipCounts(list, filterChats, isUnread) {
  const out = {};
  for (const chip of CHIP_STATES) out[chip.id] = filterChats(list || [], chip.id, isUnread).length;
  return out;
}

/** Tapping the chip that is on clears it; any other chip replaces the filter. */
export const toggleChip = (filter, id) => (filter === id ? "all" : id);

// The switcher (the bar under a chat and its sheet): the other chats that need a look, most pressing
// first. A background task counts as at work.
const ACTIVE_ORDER = { ask: 0, running: 1, background: 1, error: 2, unread: 3 };

/** The other chats worth a look, `{ chat, state }`, most pressing first; the list's order within a state. */
export function activeChats(list, stateOf, currentId = null) {
  return (list || [])
    .filter((chat) => chat && chat.id !== currentId && !chat.sideOf)
    .map((chat, index) => ({ chat, state: stateOf(chat), index }))
    .filter((item) => item.state.id in ACTIVE_ORDER)
    .sort((a, b) => ACTIVE_ORDER[a.state.id] - ACTIVE_ORDER[b.state.id] || a.index - b.index)
    .map(({ chat, state }) => ({ chat, state }));
}

/** How many of those wait for him, run, failed or hold something unseen. */
export function barCounts(active) {
  const counts = { ask: 0, running: 0, error: 0, unread: 0 };
  for (const { state } of active || []) {
    const key = state.id === "background" ? "running" : state.id;
    if (key in counts) counts[key] += 1;
  }
  return counts;
}

/** The bar's one line, «۲ منتظر شما · ۳ در کار»; empty when nothing needs a look. */
export function barLabel(counts) {
  const parts = [];
  if (counts.ask) parts.push(t("{n} منتظر شما", { n: num(counts.ask) }));
  if (counts.running) parts.push(t("{n} در کار", { n: num(counts.running) }));
  if (counts.error) parts.push(t("{n} خطا", { n: num(counts.error) }));
  if (!parts.length && counts.unread) parts.push(t("{n} نخوانده", { n: num(counts.unread) }));
  return parts.join(" · ");
}

/** «بعدی منتظر شما»: the next chat that asks him something, after the open one in the list's order. */
export function nextWaiting(list, stateOf, currentId = null) {
  const items = (list || []).filter((chat) => chat && !chat.sideOf);
  const at = items.findIndex((chat) => chat.id === currentId);
  const ordered = at < 0 ? items : [...items.slice(at + 1), ...items.slice(0, at)];
  return ordered.find((chat) => stateOf(chat).id === "ask")?.id || null;
}

/**
 * A swipe from the screen's start edge towards its middle goes back: the right edge in a right-to-left
 * page, the left one otherwise. It must start within `edge` pixels, travel `min` pixels and be mostly
 * sideways, so scrolling the chat never goes back by itself.
 */
export function edgeBack({ startX, startY, endX, endY, width, rtl, edge = 24, min = 72 }) {
  const fromEdge = rtl ? startX >= width - edge : startX <= edge;
  if (!fromEdge) return false;
  const travel = rtl ? startX - endX : endX - startX;
  return travel >= min && Math.abs(endY - startY) * 2 < travel;
}

// «از اینجا نخوانده‌اید»: the first message that came after the chat was last seen. Stamps come both as
// SQLite («2026-10-07 11:00:00», UTC) and ISO; a run that ended within `slack` of the seen stamp is the
// one he saw end (the server bumps updatedAt a moment apart from the run's own stamp).
const stampMs = (value) => {
  if (value == null || value === "") return NaN;
  if (typeof value === "number") return value < 1e12 ? value * 1000 : value;
  const s = String(value);
  return Date.parse(/^\d{4}-\d\d-\d\d \d/.test(s) ? `${s.replace(" ", "T")}Z` : s);
};

/**
 * The id of the first message he has not seen, or null: never seen at all (or marked unread by hand,
 * which has no time), nothing new, or everything new (a line above the first message says nothing).
 */
export function unreadFrom(messages, seenAt, { slack = 2000 } = {}) {
  const seen = stampMs(seenAt);
  if (!Number.isFinite(seen)) return null;
  const list = (messages || []).filter((m) => m && m.id && m.role !== "note");
  const at = list.findIndex((m) => {
    const when = Math.max(...[m.endedAt, m.startedAt, m.at].map(stampMs).filter(Number.isFinite));
    return Number.isFinite(when) && when > seen + slack;
  });
  return at > 0 ? list[at].id : null;
}

// News from the other chats (phone): a chat that now asks him something or just failed gets a small
// note at the top of the screen. The first look only takes stock: nothing is announced on load.
const NEWS = new Set(["ask", "error"]);

/** `{ next, arrived }`: each chat's state now, and the chats that just moved into asking or failing. */
export function stateChanges(prev, list, stateOf) {
  const next = new Map();
  const arrived = [];
  for (const chat of list || []) {
    if (!chat?.id || chat.sideOf) continue;
    const state = stateOf(chat);
    next.set(chat.id, state.id);
    if (prev && NEWS.has(state.id) && prev.get(chat.id) !== state.id) arrived.push({ chat, state });
  }
  return { next, arrived };
}

/** The number on the installed app's icon: the chats that wait for his answer. */
export const badgeCount = (list, stateOf) => (list || []).filter((chat) => chat && !chat.sideOf && stateOf(chat).id === "ask").length;

/** Puts the number on the app's icon (an installed app; Chrome, Edge, Safari 16.4+); 0 clears it. */
export function setIconBadge(count, nav = typeof navigator !== "undefined" ? navigator : null) {
  if (!nav?.setAppBadge) return false;
  (count > 0 ? nav.setAppBadge(count) : nav.clearAppBadge?.() ?? nav.setAppBadge(0))?.catch?.(() => {});
  return true;
}
