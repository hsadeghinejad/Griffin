// The phone's own pieces (mobile.js has the rules): the state chips over the list, the list's «+»,
// the chat header's back arrow, live state and «⋯» menu, the switcher bar under a chat with its sheet,
// and the swipe from the edge that goes back. Nothing here draws on a wide screen.
import { useEffect, useRef, useState } from "react";
import { ArrowRight, ChevronUp, CircleHelp, EllipsisVertical, Loader2, Plus, X } from "lucide-react";
import { Popover } from "radix-ui";
import { navigate } from "../api.js";
import { textDir } from "../dir.js";
import { isRtl, num, t } from "../i18n.js";
import { CHIP_STATES, activeChats, barCounts, barLabel, chipCounts, edgeBack, isListHash, nextWaiting, toggleChip } from "../mobile.js";

const CHIP_TONES = {
  signal: "border-warn/50 bg-warn/15 text-foreground",
  primary: "border-primary/40 bg-primary/10 text-foreground",
  muted: "border-signal/40 bg-signal/10 text-foreground",
  bad: "border-bad/40 bg-bad/10 text-foreground",
};

/** The chips over the phone's list: each says how many chats are in that state, and filters to it. */
export function PhoneChips({ list, filter, onFilter, filterChats, isUnread }) {
  const counts = chipCounts(list, filterChats, isUnread);
  const shown = CHIP_STATES.filter((chip) => counts[chip.id] > 0 || filter === chip.id);
  if (!shown.length) return null;
  return (
    <div className="scrollbar-none mt-2 flex gap-1.5 overflow-x-auto px-2 pb-0.5 md:hidden" role="group" aria-label={t("فیلتر وضعیت")}>
      {shown.map((chip) => {
        const on = filter === chip.id;
        return (
          <button
            key={chip.id}
            type="button"
            aria-pressed={on}
            onClick={() => onFilter?.(toggleChip(filter, chip.id))}
            className={`press inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-xs ${on ? CHIP_TONES[chip.tone] : "border-border text-muted-foreground"}`}
          >
            <bdi className="font-medium tabular-nums">{num(counts[chip.id])}</bdi>
            <span>{chip.label}</span>
            {on ? <X className="size-3" aria-hidden /> : null}
          </button>
        );
      })}
    </div>
  );
}

/** The list's «+» on a phone: it floats over the rows while they scroll and sits after the last one at the end. */
export function PhoneNewButton({ onClick }) {
  return (
    <div className="pointer-events-none sticky bottom-3 z-10 mt-3 flex justify-end pb-[env(safe-area-inset-bottom)] md:hidden">
      <button
        type="button"
        onClick={onClick}
        className="press pointer-events-auto flex size-12 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg"
        aria-label={t("گفتگوی جدید")}
        title={t("گفتگوی جدید")}
      >
        <Plus className="size-6" />
      </button>
    </div>
  );
}

/** The chat header's way back to the list on a phone. */
export function PhoneBackButton({ onBack, karsara = false }) {
  return (
    <button type="button" onClick={onBack} className={karsara ? "kc-icon-btn md:hidden" : "shrink-0 rounded-lg p-2 hover:bg-muted md:hidden"} aria-label={t("بازگشت به فهرست گفتگوها")}>
      <ArrowRight className={karsara ? "rtl-mirror" : "rtl-mirror size-5"} />
    </button>
  );
}

/** This chat's live state beside its title on a phone: only what needs a look (asks, works, failed). */
export function PhoneChatState({ state }) {
  if (!state || !["ask", "running", "background", "error"].includes(state.id)) return null;
  const tone = state.id === "ask" ? "text-warn" : state.id === "error" ? "text-bad" : "text-primary";
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 text-[11px] md:hidden ${tone}`} title={state.label}>
      {state.id === "ask" ? <CircleHelp className="size-3.5" aria-hidden /> : state.id === "error" ? <span className="size-1.5 rounded-full bg-bad" aria-hidden /> : <Loader2 className="size-3.5 animate-spin" aria-hidden />}
      <span className="max-w-[6rem] truncate">{state.label}</span>
    </span>
  );
}

const menuClass = "g-menu pop z-50 flex max-h-[var(--radix-popover-content-available-height)] w-[min(18rem,calc(100vw-1rem))] flex-col gap-2 rounded-xl border bg-card p-2 shadow-xl";

/** The phone header's «⋯»: the buttons a wide header shows in its row (share, theme, tokens, modules). */
export function PhoneMoreMenu({ children, karsara = false }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button type="button" className={karsara ? "kc-icon-btn md:hidden" : "shrink-0 rounded-lg p-2 hover:bg-muted md:hidden"} aria-label={t("گزینه‌های بیشتر")}>
          <EllipsisVertical className={karsara ? undefined : "size-5"} />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content side="bottom" align="end" sideOffset={6} collisionPadding={8} className={menuClass} dir={isRtl ? "rtl" : "ltr"}>
          <div className="flex flex-wrap items-center gap-2">{children}</div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

const STATE_DOT = { ask: "bg-warn", running: "bg-primary", background: "bg-primary", error: "bg-bad", unread: "bg-signal" };

/**
 * The bar under a chat on a phone, «۲ منتظر شما · ۳ در کار»: it opens a sheet with the other chats that
 * need a look and «بعدی منتظر شما». A chat picked there replaces this one in the history, so back still
 * returns to the list.
 */
export function PhoneSwitchBar({ chats, stateOf, currentId }) {
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [currentId]);
  const active = activeChats(chats, stateOf, currentId);
  const label = barLabel(barCounts(active));
  if (!label) return null;
  const next = nextWaiting(chats, stateOf, currentId);
  const go = (id) => {
    setOpen(false);
    navigate(id, { replace: true });
  };
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="press mx-auto mb-1.5 flex max-w-full items-center gap-1.5 rounded-full border bg-card px-3 py-1 text-xs text-muted-foreground shadow-sm md:hidden"
        aria-haspopup="dialog"
      >
        <span className="truncate">{label}</span>
        <ChevronUp className="size-3.5 shrink-0" aria-hidden />
      </button>
      {open ? (
        <div className="fixed inset-0 z-50 md:hidden" role="dialog" aria-modal="true" aria-label={t("گفتگوهای فعال")}>
          <div className="absolute inset-0 bg-black/40" onClick={() => setOpen(false)} />
          <div className="absolute inset-x-0 bottom-0 flex max-h-[75dvh] flex-col rounded-t-2xl border-t bg-card pb-[max(env(safe-area-inset-bottom),0.75rem)] shadow-xl">
            <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-border" aria-hidden />
            <div className="flex items-center gap-2 px-4 pb-2 pt-3">
              <h2 className="min-w-0 flex-1 truncate text-sm font-medium">{t("گفتگوهای فعال")}</h2>
              {next ? (
                <button type="button" onClick={() => go(next)} className="press shrink-0 rounded-full bg-primary px-3 py-1 text-xs text-primary-foreground">
                  {t("بعدی منتظر شما")}
                </button>
              ) : null}
              <button type="button" onClick={() => setOpen(false)} className="shrink-0 rounded-lg p-1.5 text-muted-foreground hover:bg-muted" aria-label={t("بستن")}>
                <X className="size-4" />
              </button>
            </div>
            <ul className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-2">
              {active.map(({ chat, state }) => (
                <li key={chat.id}>
                  <button type="button" onClick={() => go(chat.id)} className="press flex w-full items-center gap-3 rounded-xl px-3 py-3 text-start hover:bg-muted">
                    <span className={`size-2 shrink-0 rounded-full ${STATE_DOT[state.id] || "bg-border"}`} aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm" dir={textDir(chat.title || "")}>{chat.title || t("گفتگوی جدید")}</span>
                      <span className="block truncate text-[11px] text-muted-foreground">{state.label}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}
    </>
  );
}

/**
 * The phone's «back to the list»: when the list opened this chat, the browser's own back (so the next
 * back leaves as expected); when the chat was opened directly (a notification, a link), the list
 * replaces it.
 */
export function usePhoneBack(screen) {
  const fromList = useRef(false);
  const last = useRef(screen);
  useEffect(() => {
    if (screen === "list") fromList.current = false;
    else if (last.current === "list" && (screen === "chat" || screen === "compose")) fromList.current = true;
    else if (screen === "page") fromList.current = false;
    last.current = screen;
  }, [screen]);
  return () => {
    if (fromList.current && window.history.length > 1) window.history.back();
    else window.location.replace("#/");
    fromList.current = false;
  };
}

/** A swipe from the start edge (the right one in Persian) goes back; `enabled` only on a phone's chat. */
export function useEdgeBack(enabled, onBack) {
  const back = useRef(onBack);
  back.current = onBack;
  useEffect(() => {
    if (!enabled) return undefined;
    let start = null;
    const onStart = (event) => {
      const touch = event.touches[0];
      start = event.touches.length === 1 && touch ? { x: touch.clientX, y: touch.clientY } : null;
    };
    const onEnd = (event) => {
      const touch = event.changedTouches[0];
      if (!start || !touch) return;
      const rtl = document.documentElement.dir === "rtl" || getComputedStyle(document.body).direction === "rtl";
      const go = edgeBack({ startX: start.x, startY: start.y, endX: touch.clientX, endY: touch.clientY, width: window.innerWidth, rtl });
      start = null;
      if (go && !isListHash(window.location.hash)) back.current?.();
    };
    window.addEventListener("touchstart", onStart, { passive: true });
    window.addEventListener("touchend", onEnd, { passive: true });
    return () => {
      window.removeEventListener("touchstart", onStart);
      window.removeEventListener("touchend", onEnd);
    };
  }, [enabled]);
}
