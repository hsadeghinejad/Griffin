// Shecan fork (owner 2026-11-19, mock-up approved): the bell beside «+» at the top of the simple sidebar, in the
// place of the settings gear (settings stays at the bottom, beside the profile). Its badge counts what waits for
// the owner (the inbox, inbox.js); a click opens the list under it — on a phone a sheet from the bottom — where
// an approval is approved or refused, a question answered, an access marked given, without leaving the page.
// The home page no longer shows this list (App.jsx). Rules: notify.js.
import { useEffect, useRef, useState } from "react";
import { Popover } from "radix-ui";
import { Archive, Bell, Check, ExternalLink, RotateCcw, Send, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { api } from "../api.js";
import { refreshInbox, useInbox } from "../inbox.js";
import { cardHead } from "../board.js";
import { ago } from "../chat-list.js";
import { exactTime } from "../elapsed.js";
import { focusChore } from "../focus.js";
import { useIsPhone } from "../mobile.js";
import { askChoices, askMode, badgeText, bellLabel, notifyRows } from "../notify.js";
import { isRtl, num, t } from "../i18n.js";

const TAGS = { approval: t("تأیید"), question: t("سؤال"), telegram: t("تلگرام"), kept: t("پیام نرسید"), note: t("بعداً اجرا نشد"), chore: t("کار شما") };

export function NotifyBell({ onNavigate = null }) {
  const inbox = useInbox();
  const phone = useIsPhone();
  const [open, setOpen] = useState(false);
  const count = inbox.count;
  const close = () => setOpen(false);
  // Opening a chat from the panel closes it, and on a phone the drawer it sits in.
  const leave = () => {
    close();
    onNavigate?.();
  };

  const button = (
    <button
      type="button"
      onClick={phone ? () => setOpen(true) : undefined}
      className="gc-icon-btn gc-bell press relative"
      data-open={open ? "" : undefined}
      title={bellLabel(count)}
      aria-label={bellLabel(count)}
      aria-haspopup="dialog"
      aria-expanded={open}
    >
      <Bell className="size-4" />
      {count ? <span className="gc-badge" aria-hidden>{badgeText(count)}</span> : null}
    </button>
  );

  if (phone) {
    return (
      <>
        {button}
        {open ? <PhoneSheet inbox={inbox} onClose={close} onLeave={leave} /> : null}
      </>
    );
  }
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>{button}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="bottom"
          align="start"
          sideOffset={8}
          collisionPadding={8}
          className="gc-notify pop z-50 flex w-[400px] max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-2xl border bg-card text-sm shadow-xl"
          style={{ maxHeight: "min(72vh, var(--radix-popover-content-available-height))" }}
          dir={isRtl ? "rtl" : "ltr"}
          aria-label={t("منتظر شما")}
        >
          <PanelHead count={count} />
          <PanelList inbox={inbox} onLeave={leave} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

// The phone's sheet: up from the bottom over a dim page; the dim, «بستن», Escape or a pull down on its handle close it.
function PhoneSheet({ inbox, onClose, onLeave }) {
  const [pull, setPull] = useState(0);
  const start = useRef(null);
  useEffect(() => {
    const onKey = (event) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const grab = {
    onTouchStart: (event) => (start.current = event.touches[0].clientY),
    onTouchMove: (event) => start.current !== null && setPull(Math.max(0, event.touches[0].clientY - start.current)),
    onTouchEnd: () => {
      if (pull > 90) onClose();
      start.current = null;
      setPull(0);
    },
  };
  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label={t("منتظر شما")} dir={isRtl ? "rtl" : "ltr"}>
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div
        className="gc-notify absolute inset-x-0 bottom-0 flex max-h-[82dvh] flex-col rounded-t-3xl border-t bg-card pb-[max(env(safe-area-inset-bottom),0.5rem)] text-sm shadow-xl"
        style={pull ? { transform: `translateY(${pull}px)` } : undefined}
      >
        <div {...grab} className="shrink-0 touch-none">
          <div className="mx-auto mt-2 h-1.5 w-10 rounded-full bg-border" aria-hidden />
          <PanelHead count={inbox.count} onClose={onClose} />
        </div>
        <PanelList inbox={inbox} onLeave={onLeave} />
      </div>
    </div>
  );
}

function PanelHead({ count, onClose = null }) {
  return (
    <div className="flex shrink-0 items-center gap-2 border-b px-4 py-2.5">
      <h2 className="text-sm font-semibold">{t("منتظر شما")}</h2>
      {/* The count as a tag: "· ۱" would read as "۱۰" (the Persian zero is a dot). */}
      {count ? <span className="g-tag rounded-md bg-muted px-1.5 text-[11px] text-muted-foreground">{num(count)}</span> : null}
      {onClose ? (
        <button type="button" onClick={onClose} className="ms-auto flex min-h-11 items-center gap-1 rounded-lg px-2 text-xs text-muted-foreground hover:bg-muted" aria-label={t("بستن")}>
          {t("بستن")} <X className="size-4" />
        </button>
      ) : null}
    </div>
  );
}

function PanelList({ inbox, onLeave }) {
  const rows = notifyRows(inbox.items);
  if (!rows.length) {
    return (
      <p className="px-4 py-10 text-center text-sm text-muted-foreground">
        {inbox.loaded ? t("چیزی منتظر شما نیست") : t("در حال بارگذاری…")}
      </p>
    );
  }
  return (
    <ul className="scrollbar-thin min-h-0 flex-1 divide-y overflow-y-auto overscroll-contain px-1.5 py-1">
      {rows.map((item) => (
        <li key={item.id}>{item.kind === "telegram-sum" ? <TelegramRow count={item.count} onLeave={onLeave} /> : <Row item={item} onLeave={onLeave} />}</li>
      ))}
    </ul>
  );
}

function TelegramRow({ count, onLeave }) {
  return (
    <a href="#/telegram" onClick={onLeave} className="flex min-w-0 items-center gap-2 rounded-xl px-2.5 py-3 hover:bg-muted pointer-coarse:min-h-11">
      <span className="gc-ntag">{TAGS.telegram}</span>
      <span className="min-w-0 flex-1 truncate">{t("{n} پیام منتظر شما در تلگرام", { n: num(count) })}</span>
      <ExternalLink className="size-3.5 shrink-0 text-muted-foreground" />
    </a>
  );
}

function Row({ item, onLeave }) {
  const { title, who } = cardHead(item);
  const open = item.sourceChatId || item.chatId;
  const ask = item.kind === "approval" || item.kind === "question";
  const tagClass = item.access ? "gc-ntag gc-ntag-access" : item.kind === "approval" ? "gc-ntag gc-ntag-approval" : item.kind === "question" ? "gc-ntag gc-ntag-question" : "gc-ntag";
  const body = ask ? item.question : item.kind === "chore" ? item.title : item.text || item.detail;
  return (
    <article className="px-2.5 py-3">
      <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
        <span className={tagClass}>{item.access ? t("دسترسی") : TAGS[item.kind] || item.kind}</span>
        <span className="min-w-0 flex-1 truncate font-semibold text-foreground" dir="auto">{title}</span>
        <span className="shrink-0" title={exactTime(item.at)}>{ago(item.at)}</span>
      </div>
      {who ? <p className="mt-0.5 truncate text-xs text-muted-foreground" dir="auto">{who}</p> : null}
      {body ? (
        <p className="mt-1.5 line-clamp-5 whitespace-pre-wrap break-words leading-relaxed" dir="auto">
          {body}
          {item.kind === "kept" && item.count > 1 ? <span className="text-muted-foreground">{t(" ({n} پیام)", { n: num(item.count) })}</span> : null}
        </p>
      ) : null}
      {ask && item.detail ? (
        <details className="mt-1.5 text-xs text-muted-foreground">
          <summary className="cursor-pointer select-none">{t("جزئیات")}</summary>
          <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted p-2 font-sans" dir="auto">{item.detail}</pre>
        </details>
      ) : null}
      {item.kind === "note" && item.error ? <p className="mt-1 text-xs text-bad" dir="auto">{item.error}</p> : null}
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        {ask ? <AskActions item={item} /> : <ItemActions item={item} />}
        {open ? (
          <a
            href={`#/c/${open}`}
            onClick={() => {
              if (item.kind === "chore") focusChore(item);
              onLeave();
            }}
            className="ms-auto inline-flex items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground hover:text-foreground pointer-coarse:min-h-11"
          >
            {t("باز کردن")} <ExternalLink className="size-3.5" />
          </a>
        ) : null}
      </div>
    </article>
  );
}

const BTN = "gc-nbtn press";

// Approve / refuse, pick an option, or a line of text: the same answer the chat's own card sends (Ask.jsx).
function AskActions({ item }) {
  const choices = askChoices(item);
  const mode = askMode(item);
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState([]);
  const [text, setText] = useState("");
  async function answer(selected, typed = "") {
    if (!selected.length && !typed.trim()) return;
    setBusy(true);
    try {
      await api(`/api/chats/${item.chatId}/answer`, {
        method: "POST",
        body: { question: item.question, selected, text: typed.trim(), ...(item.askId ? { askId: item.askId } : {}) },
      });
      toast.success(t("پاسخ رسید"));
    } catch (caught) {
      toast.error(caught.status === 409 ? t("این سؤال دیگر باز نیست") : caught.message || t("انجام نشد"));
    } finally {
      setBusy(false);
      refreshInbox();
    }
  }
  if (mode === "text") {
    return (
      <form
        className="flex min-w-0 flex-1 basis-full items-center gap-1.5"
        onSubmit={(event) => {
          event.preventDefault();
          answer([], text);
        }}
      >
        <input value={text} onChange={(e) => setText(e.target.value)} disabled={busy} dir="auto" placeholder={t("جواب شما…")} className="min-w-0 flex-1 rounded-lg border bg-background px-2.5 py-1.5 text-sm outline-none focus:border-primary pointer-coarse:min-h-11" />
        <button type="submit" disabled={busy || !text.trim()} className={`${BTN} gc-nbtn-primary`} aria-label={t("فرستادن")}>
          <Send className="size-3.5 rtl:-scale-x-100" />
        </button>
      </form>
    );
  }
  return (
    <>
      {choices.map((choice) => {
        const on = picked.includes(choice.send);
        const cls = choice.tone === "yes" ? `${BTN} gc-nbtn-primary` : choice.tone === "no" ? `${BTN} gc-nbtn-no` : `${BTN} gc-nbtn-opt`;
        return (
          <button
            key={choice.send}
            type="button"
            disabled={busy}
            title={choice.description || undefined}
            aria-pressed={mode === "multi" ? on : undefined}
            data-on={on ? "" : undefined}
            onClick={() => (mode === "multi" ? setPicked((list) => (on ? list.filter((l) => l !== choice.send) : [...list, choice.send])) : answer([choice.send]))}
            className={cls}
            dir="auto"
          >
            {choice.tone === "yes" ? <Check className="size-3.5" /> : choice.tone === "no" ? <X className="size-3.5" /> : mode === "multi" && on ? <Check className="size-3.5" /> : null}
            {choice.label}
          </button>
        );
      })}
      {mode === "multi" ? (
        <button type="button" disabled={busy || !picked.length} onClick={() => answer(picked)} className={`${BTN} gc-nbtn-primary`}>
          <Send className="size-3.5 rtl:-scale-x-100" /> {t("فرستادن")}
        </button>
      ) : null}
    </>
  );
}

// The rest, as on the old home-page board (Board.jsx): give an access, resend a message, rerun a note. Telegram's
// drafts are one row to the Telegram page (notifyRows).
function ItemActions({ item }) {
  const [busy, setBusy] = useState(false);
  async function act(request, done = null) {
    setBusy(true);
    try {
      await request();
      if (done) toast.success(done);
    } catch (caught) {
      toast.error(item.kind === "kept" && caught.status === 409 ? t("هنوز در حال کار است") : caught.message || t("انجام نشد"));
    } finally {
      setBusy(false);
      refreshInbox();
    }
  }
  const post = (path, body) => () => api(path, { method: "POST", ...(body ? { body } : {}) });
  if (item.kind === "chore") {
    return (
      <>
        <button type="button" disabled={busy} className={`${BTN} gc-nbtn-primary`} onClick={() => act(post(`/api/inbox/chores/${item.choreId}`, { action: "done" }))}>
          <Check className="size-3.5" /> {item.access ? t("دادم") : t("انجام شد")}
        </button>
        <button type="button" disabled={busy} className={BTN} onClick={() => act(post(`/api/inbox/chores/${item.choreId}`, { action: "dismiss" }))}>
          {t("ولش کن")}
        </button>
      </>
    );
  }
  if (item.kind === "kept") {
    return (
      <>
        <button type="button" disabled={busy} className={`${BTN} gc-nbtn-primary`} onClick={() => act(post(`/api/chats/${item.chatId}/retry`))}>
          <RotateCcw className="size-3.5" /> {t("ارسال دوباره")}
        </button>
        <button type="button" disabled={busy} className={BTN} onClick={() => act(post(`/api/chats/${item.chatId}/resolve`), t("حل شد"))}>
          <Check className="size-3.5" /> {t("حل شد")}
        </button>
        <button type="button" disabled={busy} className={BTN} onClick={() => act(() => api(`/api/chats/${item.chatId}`, { method: "PATCH", body: { archived: true } }))}>
          <Archive className="size-3.5" /> {t("بستن")}
        </button>
      </>
    );
  }
  if (item.kind === "note") {
    return (
      <>
        <button type="button" disabled={busy} className={`${BTN} gc-nbtn-primary`} onClick={() => act(post(`/api/notes/${item.noteId}/run`))}>
          <RotateCcw className="size-3.5" /> {t("دوباره اجرا")}
        </button>
        <button type="button" disabled={busy} className={BTN} onClick={() => act(() => api(`/api/notes/${item.noteId}`, { method: "DELETE" }))}>
          <Trash2 className="size-3.5" /> {t("حذف")}
        </button>
      </>
    );
  }
  return null;
}
