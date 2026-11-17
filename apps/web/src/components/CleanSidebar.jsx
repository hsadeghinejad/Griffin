// Shecan fork (griffin-dev.shcn.ir): the owner's simple chat list (owner 2026-11-17, mock-up v4, Open WebUI look).
// One flat list of today's chats — title and one status dot, no sections or tabs; earlier days fold under
// «بیشتر». Read-only toward the server's list settings: it never writes /api/list-prefs or /api/ui-prefs, because
// this UI runs on the official install's data and those settings are shared with griffin.shcn.ir.
// Kept in its own file so merges from upstream touch as little of the maker's code as possible.
import { useEffect, useMemo, useRef, useState } from "react";
import { Archive, ArchiveRestore, ChevronDown, Plus, Search, Settings2, X } from "lucide-react";
import { api, navigate } from "../api.js";
import { readSetting, writeSetting } from "../brand.js";
import { textDir } from "../dir.js";
import { chatState, searchChats } from "../chat-list.js";
import { isUnreadChat, seenOf, useSeenVersion } from "../seen.js";
import { isPlainClick } from "../sidebar-width.js";
import { focusText } from "../focus.js";
import { ListStatus } from "./ListStatus.jsx";
import { SearchSnippet } from "./SidebarOneList.jsx";
import { num, t } from "../i18n.js";

export { CLEAN_SIDEBAR } from "../clean-flag.js"; // on: replaces the tabbed list for the owner's own chats (Griffin look)

const isUnread = (chat) => isUnreadChat(chat, seenOf(chat.id));
const stamp = (chat) => new Date(chat.updatedAt || chat.createdAt || 0).getTime() || 0;
const MORE_KEY = "griffin-dev.sidebar.more";
// Chats brought back from the archive: the server keeps their old updatedAt (db.mjs updateChat), so without this an
// old chat would land under «بیشتر» again. Kept in this browser until the chat is archived again.
const BACK_KEY = "griffin-dev.sidebar.restored";
const readBack = () => {
  try {
    return new Set(JSON.parse(readSetting(BACK_KEY, "[]")));
  } catch {
    return new Set();
  }
};
const writeBack = (set) => writeSetting(BACK_KEY, JSON.stringify([...set].slice(-200)));

/**
 * The dot: orange waits for the owner, dark grey is at work, red failed, green has a reply not yet read. A read
 * chat has no dot (owner 2026-11-17: «وقتی خونده میشه دیگه علامتش بره … مگر اینکه دوباره … جوابش بیاد»); a new
 * reply makes it unread again (seen.js compares the chat's updatedAt with when it was last seen).
 */
export function dotOf(chat) {
  const state = chatState(chat, isUnread);
  if (state.id === "ask") return { tone: "ask", label: t("منتظر تأیید شما") };
  if (state.id === "running") return { tone: "run", label: t("در حال کار") };
  if (state.failed) return { tone: "bad", label: t("خطا") };
  if (state.unread) return { tone: "ok", label: t("جواب تازه، خوانده‌نشده") };
  return { tone: "none", label: t("خوانده‌شده") };
}

/**
 * Today's chats on top; anything older that still needs the owner, is at work, is pinned or was brought back from
 * the archive stays there too, so nothing pressing hides under «بیشتر». Newest first.
 */
export function splitToday(list, { activeId = null, now = Date.now(), back = new Set() } = {}) {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const from = start.getTime();
  const today = [];
  const earlier = [];
  for (const chat of [...list].sort((a, b) => stamp(b) - stamp(a))) {
    const tone = dotOf(chat).tone;
    // Not the open chat: opening one under «بیشتر» must not move it out and back (owner 2026-11-17).
    const keep = stamp(chat) >= from || chat.pinned || back.has(chat.id) || tone === "ask" || tone === "run";
    (keep ? today : earlier).push(chat);
  }
  return { today, earlier };
}

/** «+» and the settings gear, beside the agent name at the top of the sidebar. */
export function CleanTopButtons({ onNewChat, onClose }) {
  return (
    <div className="gc-top-buttons ms-auto flex shrink-0 items-center gap-0.5">
      <a
        href="#/"
        onClick={(event) => {
          if (!isPlainClick(event)) return;
          event.preventDefault();
          if (onNewChat) onNewChat(null, {});
          else navigate(null);
          onClose?.();
        }}
        className="gc-icon-btn press"
        title={t("گفتگوی جدید")}
        aria-label={t("گفتگوی جدید")}
      >
        <Plus className="size-[18px]" />
      </a>
      <a
        href="#/settings"
        onClick={(event) => {
          if (!isPlainClick(event)) return;
          event.preventDefault();
          window.location.hash = "/settings";
          onClose?.();
        }}
        className="gc-icon-btn press"
        title={t("تنظیمات")}
        aria-label={t("تنظیمات")}
      >
        <Settings2 className="size-4" />
      </a>
    </div>
  );
}

export function CleanList({ chats, archived = [], loading = false, failed = false, onRetry = null, activeId, onClose }) {
  const [query, setQuery] = useState("");
  const [more, setMore] = useState(() => readSetting(MORE_KEY, "") === "open");
  const seenVersion = useSeenVersion(); // read state changes the dots
  const toggleMore = () =>
    setMore((open) => {
      writeSetting(MORE_KEY, open ? "" : "open"); // this browser only
      return !open;
    });

  // Words inside messages too, like the maker's list: the server's full-text index, a third of a second after
  // the last key (a read, never a write).
  const [bodyHits, setBodyHits] = useState({ q: "", hits: null });
  const searchOffUntil = useRef(0);
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2 || Date.now() < searchOffUntil.current) return undefined;
    let alive = true;
    const timer = setTimeout(() => {
      api(`/api/chats/search?q=${encodeURIComponent(q)}`)
        .then((out) => {
          if (out?.on === false) searchOffUntil.current = Date.now() + 60_000;
          if (alive) setBodyHits({ q, hits: out?.hits || (out?.ids || []).map((id) => ({ id })) });
        })
        .catch(() => {});
    }, 300);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [query]);

  // «کارم تموم شد» (owner 2026-11-17): the row's archive button. The server's own archive (PATCH archived), so it is
  // the same on griffin.shcn.ir and every device; an archived chat sits under «بیشتر» with a button to bring it back.
  // The flip shows at once; the next list read confirms it.
  const [flipped, setFlipped] = useState({});
  const [back, setBack] = useState(readBack);
  const setArchived = (chat, value) => {
    setFlipped((f) => ({ ...f, [chat.id]: value }));
    setBack((b) => {
      const next = new Set(b);
      if (value) next.delete(chat.id);
      else next.add(chat.id);
      writeBack(next);
      return next;
    });
    api(`/api/chats/${chat.id}`, { method: "PATCH", body: { archived: value } }).catch(() =>
      setFlipped((f) => {
        const next = { ...f };
        delete next[chat.id];
        return next;
      }),
    );
  };
  const mine = (c) => !c.global && (c.source || "manual") === "manual";
  const { own, done } = useMemo(() => {
    const live = [];
    const gone = [];
    const seen = new Set();
    for (const c of [...chats, ...archived]) {
      if (!mine(c) || seen.has(c.id)) continue; // a chat between two reads can sit in both lists
      seen.add(c.id);
      const isArchived = c.id in flipped ? flipped[c.id] : Boolean(c.archived || archived.includes(c));
      (isArchived ? gone : live).push(isArchived === Boolean(c.archived) ? c : { ...c, archived: isArchived });
    }
    return { own: live, done: gone };
  }, [chats, archived, flipped]);
  const q = query.trim();
  const found = useMemo(() => (q ? searchChats([...own, ...done], query, bodyHits.q === q ? bodyHits.hits : null) : null), [own, done, query, q, bodyHits]);
  const { today, earlier } = useMemo(() => {
    const split = splitToday(own, { activeId, back });
    const later = [...split.earlier, ...done.map((c) => (c.archived ? c : { ...c, archived: true }))].sort((a, b) => stamp(b) - stamp(a));
    return { today: split.today, earlier: later };
  }, [own, done, activeId, back, seenVersion]);

  const open = (id) => {
    navigate(id);
    if (q && found?.find((c) => c.id === id)?.searchSnippet) focusText(q);
    onClose?.();
  };

  return (
    <>
      <div className="px-2 pb-1">
        <label className="gc-search flex items-center gap-2 px-2.5">
          <Search className="size-4 shrink-0 opacity-60" />
          <input
            data-reload-safe=""
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setQuery("");
            }}
            placeholder={t("جستجو")}
            className="w-full min-w-0 bg-transparent py-1.5 text-sm outline-none placeholder:text-muted-foreground"
          />
          {query ? (
            <button type="button" className="rounded p-0.5 text-muted-foreground hover:bg-background" aria-label={t("پاک کردن جستجو")} onClick={() => setQuery("")}>
              <X className="size-3.5" />
            </button>
          ) : null}
        </label>
      </div>

      <nav className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-2 pb-2" aria-label={t("گفتگوها")}>
        {found ? (
          <Rows chats={found} activeId={activeId} onOpen={open} onArchive={setArchived} />
        ) : (
          <>
            <Rows chats={today} activeId={activeId} onOpen={open} onArchive={setArchived} />
            {earlier.length ? (
              <>
                <button type="button" onClick={toggleMore} className="gc-more press" aria-expanded={more}>
                  <span className="min-w-0 flex-1 truncate text-start">{t("بیشتر")}</span>
                  <span className="text-xs opacity-70">{num(earlier.length)}</span>
                  <ChevronDown className={`size-4 shrink-0 transition-transform ${more ? "rotate-180" : ""}`} />
                </button>
                {more ? <Rows chats={earlier} activeId={activeId} onOpen={open} onArchive={setArchived} /> : null}
              </>
            ) : null}
          </>
        )}
        <ListStatus loading={loading && !chats.length} failed={failed} onRetry={onRetry} empty={!(found ? found.length : today.length + earlier.length)}>
          <p className="px-3 py-6 text-center text-sm text-muted-foreground">{t("گفتگویی نیست.")}</p>
        </ListStatus>
      </nav>
    </>
  );
}

function Rows({ chats, activeId, onOpen, onArchive }) {
  return (
    <ul className="space-y-px">
      {chats.map((chat) => (
        <Row key={chat.id} chat={chat} active={chat.id === activeId} onOpen={onOpen} onArchive={onArchive} />
      ))}
    </ul>
  );
}

function Row({ chat, active, onOpen, onArchive }) {
  const dot = dotOf(chat);
  const unread = isUnread(chat);
  const title = chat.title || t("گفتگوی بی‌نام");
  const label = chat.archived ? t("برگرداندن «{title}» از بایگانی", { title }) : t("کارم تمام شد: بایگانی «{title}»", { title });
  const Icon = chat.archived ? ArchiveRestore : Archive;
  return (
    <li>
      {/* The dot's place is the archive button (owner 2026-11-17): the dot, and on hover the archive icon. No CSS
          transform on it — the maker's :active scale would replace it and move the button out from under the pointer. */}
      <div className="gc-row" data-active={active || undefined} data-unread={unread || undefined}>
        <button type="button" className="gc-slot" onClick={() => onArchive(chat, !chat.archived)} title={label} aria-label={label}>
          {dot.tone === "none" ? <span className="gc-dot" aria-hidden /> : <span className={`gc-dot gc-dot-${dot.tone}`} aria-hidden />}
          <Icon className="gc-slot-icon size-4" aria-hidden />
        </button>
        <a
          href={`#/c/${chat.id}`}
          aria-current={active ? "page" : undefined}
          onClick={(event) => {
            if (!isPlainClick(event)) return;
            event.preventDefault();
            onOpen(chat.id);
          }}
          className="gc-link"
          title={dot.tone === "none" ? title : `${title} · ${dot.label}`}
        >
          <span className="min-w-0 flex-1 truncate" dir={textDir(title)}>{title}</span>
        </a>
      </div>
      {chat.searchSnippet ? <SearchSnippet chat={chat} onOpen={onOpen} /> : null}
    </li>
  );
}
