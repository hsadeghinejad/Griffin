// A chat's issues (owner 2026-11-20: «فقط میخوام داخل چت باشه»): the problems raised in this chat, which
// are resolved, which are being discussed, which are left. The server reads each finished run and keeps
// them (apps/server/src/issues.mjs). The header's button opens them: in the pane beside the chat on a
// wide screen, in a sheet from the bottom on a phone. On top a one-line-per-issue index; a click scrolls
// to that issue's card below (what it is, done / in progress / left, what it waits on).
import { useCallback, useEffect, useRef, useState } from "react";
import { Check, CheckCircle2, Circle, CircleDot, Loader2, MessageSquare, Play, RefreshCw, RotateCcw, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { api, INBOX_EVENT, navigate } from "../api.js";
import { clockLabel, exactTime } from "../elapsed.js";
import { askConfirm } from "../dialog.jsx";
import { isRtl, num, t } from "../i18n.js";
import { chatIssueCounts, continueText, GROUPS, sortIssues, STATUS_LABEL, unresolved } from "../issues.js";
import { returnToBox } from "../runtime.jsx";

const DOT = { discussing: "bg-warn", open: "bg-bad", resolved: "bg-ok" };
const BADGE = { discussing: "bg-warn/15 text-warn", open: "bg-bad/10 text-bad", resolved: "bg-ok/10 text-ok" };

/** This chat's issues, fresh: read again when the server says they changed, and every 30 s. No chat: nothing. */
export function useChatIssues(chatId) {
  const path = chatId ? `/api/chats/${chatId}/issues` : null;
  const [data, setData] = useState(null);
  const load = useCallback(() => (path ? api(path).then(setData, () => {}) : Promise.resolve()), [path]);
  useEffect(() => {
    setData(null);
    if (!path) return undefined;
    load();
    const timer = setInterval(() => { if (!document.hidden) load(); }, 30_000);
    window.addEventListener(INBOX_EVENT, load);
    return () => { clearInterval(timer); window.removeEventListener(INBOX_EVENT, load); };
  }, [load, path]);
  // Being read (a chat from before the issues, opened now): look again soon, not in 30 s.
  useEffect(() => {
    if (!data?.reading) return undefined;
    const soon = setTimeout(load, 4000);
    return () => clearTimeout(soon);
  }, [data, load]);
  return [data, load];
}

const Dot = ({ status }) => <span className={`size-2 shrink-0 rounded-full ${DOT[status]}`} aria-hidden />;

// «ادامه» (owner: an icon, not a button, so the list stays quiet): the issue's name and what is left go
// in this chat's box, above what he was typing; he sends or edits it.
function ResumeIcon({ onClick, className = "" }) {
  return (
    <button type="button" onClick={onClick} className={`press flex size-6 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-primary/10 hover:text-primary ${className}`} title={t("ادامهٔ این مسئله")} aria-label={t("ادامهٔ این مسئله")}>
      <Play className="size-3 rtl:-scale-x-100" />
    </button>
  );
}

/** The chat header's button: how many of this chat's issues are not resolved yet. */
export function IssuesButton({ data, active, onOpen }) {
  const left = unresolved(data?.issues);
  return (
    <button type="button" onClick={onOpen} aria-pressed={active} className={`g-chip press flex h-[1.875rem] shrink-0 items-center gap-1.5 rounded-lg border px-2 text-xs font-medium ${active ? "border-transparent bg-accent text-primary" : left ? "border-warn/40 bg-warn/10 text-warn" : "text-muted-foreground hover:bg-muted"}`} title={t("مسائل این گفتگو")} aria-label={t("مسائل این گفتگو")}>
      <CircleDot className="size-3.5" />
      <span className="hidden sm:inline">{t("مسائل")}</span>
      {left ? <bdi className="tabular-nums">{num(left)}</bdi> : null}
    </button>
  );
}

function Steps({ items, mark }) {
  return (items || []).map((s, i) => (
    <li key={`${mark.key}${i}`} className="flex items-start gap-1.5" dir="auto">
      <span className="mt-[0.3rem] shrink-0">{mark}</span>
      <span>{s}</span>
    </li>
  ));
}

/** One issue's card: what it is, its steps, what it waits on, other chats that raised it, and his own change. */
function IssueCard({ issue, selected, onChanged, onResume, chatId, cardRef }) {
  const [busy, setBusy] = useState(false);
  const set = async (body) => {
    setBusy(true);
    try {
      await api(`/api/issues/${issue.id}`, { method: "PATCH", body });
      onChanged?.();
    } catch (error) {
      toast.error(error.message);
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (await askConfirm(t("این مسئله از فهرست برداشته شود؟ گفتگوها دست نمی‌خورند."), { danger: true, yes: t("بردار") })) set({ remove: true });
  };
  const others = issue.chats.filter((c) => c.id !== chatId);
  const hasSteps = issue.done?.length || issue.doing?.length || issue.todo?.length;
  return (
    <article ref={cardRef} className={`scroll-mt-3 rounded-xl border bg-card px-3.5 py-3 text-sm ${selected ? "border-primary shadow-[0_0_0_3px] shadow-primary/15" : ""} ${issue.shown === "resolved" && !selected ? "opacity-75" : ""}`}>
      <div className="mb-1.5 flex items-start gap-2">
        <span className={`mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${BADGE[issue.shown]}`}>{STATUS_LABEL[issue.shown]()}</span>
        <h3 className="min-w-0 flex-1 text-[13.5px] font-semibold leading-6" dir="auto">{issue.title}</h3>
      </div>
      {issue.summary ? <p className="mb-2 text-[12.5px] leading-6 text-foreground/80" dir="auto">{issue.summary}</p> : null}
      {hasSteps ? (
        <ul className="space-y-0.5 text-[12.5px] leading-6">
          <Steps items={issue.done} mark={<CheckCircle2 key="d" className="size-3.5 text-ok" />} />
          <Steps items={issue.doing} mark={<Loader2 key="p" className="size-3.5 text-warn" />} />
          <Steps items={issue.todo} mark={<Circle key="t" className="size-3.5 text-muted-foreground/70" />} />
        </ul>
      ) : null}
      {issue.waiting ? <div className="mt-2 w-fit rounded-lg bg-warn/10 px-2.5 py-1 text-xs font-medium text-warn" dir="auto">{t("منتظرِ: {who}", { who: issue.waiting })}</div> : null}
      {others.length ? (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {others.map((c) => (
            <button key={c.id} type="button" onClick={() => navigate(c.id)} className="press inline-flex max-w-full items-center gap-1 rounded-lg border bg-muted/40 px-2 py-0.5 text-[11.5px] text-primary hover:bg-muted">
              <MessageSquare className="size-3 shrink-0" />
              <span className="truncate" dir="auto">{t("هم در «{title}»", { title: c.title })}</span>
            </button>
          ))}
        </div>
      ) : null}
      <div className="mt-2.5 flex items-center gap-1.5">
        {issue.shown === "resolved" ? (
          <button type="button" disabled={busy} onClick={() => set({ status: "open" })} className="press inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11.5px] text-muted-foreground hover:bg-muted hover:text-foreground">
            <RotateCcw className="size-3" /> {t("دوباره باز شود")}
          </button>
        ) : (
          <button type="button" disabled={busy} onClick={() => set({ status: "resolved" })} className="press inline-flex items-center gap-1 rounded-lg border border-ok/30 px-2 py-0.5 text-[11.5px] text-ok hover:bg-ok/10">
            <Check className="size-3" /> {t("حل شد")}
          </button>
        )}
        {issue.shown !== "resolved" ? <ResumeIcon onClick={() => onResume(issue)} className="border" /> : null}
        <button type="button" disabled={busy} onClick={remove} className="press flex size-6 items-center justify-center rounded-lg border text-muted-foreground hover:bg-muted hover:text-bad" title={t("برداشتن از فهرست")} aria-label={t("برداشتن از فهرست")}>
          <Trash2 className="size-3" />
        </button>
        <span className="ms-auto text-[11px] text-muted-foreground" title={exactTime(issue.closedAt || issue.updatedAt)}>
          {issue.closedAt ? t("بسته شد {when}", { when: clockLabel(issue.closedAt) }) : t("آخرین حرف {when}", { when: clockLabel(issue.updatedAt) })}
        </span>
      </div>
    </article>
  );
}

/** The issues of one chat: counts, the short index, the cards. The pane and the phone's sheet both draw it. */
export function ChatIssues({ chatId, data, reload, onResumed }) {
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);
  const cards = useRef({});
  const issues = sortIssues(data?.issues);
  const counts = chatIssueCounts(issues);
  const pick = (id) => {
    setSelected(id);
    cards.current[id]?.scrollIntoView({ block: "start", behavior: "smooth" });
  };
  const resume = (issue) => {
    returnToBox(chatId, continueText(issue));
    onResumed?.();
    setTimeout(() => document.querySelector("main textarea")?.focus(), 0);
    toast(t("در کادر پیام نوشته شد؛ بفرستید یا ویرایش کنید."));
  };
  const rescan = async () => {
    setBusy(true);
    try {
      await api(`/api/chats/${chatId}/issues/scan`, { method: "POST" });
      toast.success(t("این گفتگو دوباره خوانده می‌شود."));
      setTimeout(reload, 5000);
      setTimeout(reload, 15000);
    } catch (error) {
      toast.error(error.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto pb-6">
      <div className="flex items-center gap-1.5 px-3 pb-1 pt-3">
        {GROUPS.filter((s) => counts[s]).map((s) => (
          <span key={s} className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${BADGE[s]}`}>{t("{n} {status}", { n: num(counts[s]), status: STATUS_LABEL[s]() })}</span>
        ))}
        <button type="button" disabled={busy} onClick={rescan} className="press ms-auto flex size-7 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground" title={t("خواندن دوبارهٔ این گفتگو")} aria-label={t("خواندن دوبارهٔ این گفتگو")}>
          <RefreshCw className={`size-3.5 ${busy || data?.reading ? "animate-spin" : ""}`} />
        </button>
      </div>
      {!data || (data.reading && !issues.length) ? (
        <div className="flex flex-col items-center gap-2 p-8 text-sm text-muted-foreground">
          <Loader2 className="size-5 animate-spin" />
          {data?.reading ? t("دارم این گفتگو را می‌خوانم…") : null}
        </div>
      ) : !issues.length ? (
        <p className="px-4 py-8 text-center text-sm leading-7 text-muted-foreground">{t("هنوز مسئله‌ای از این گفتگو ثبت نشده. بعد از هر جواب خوانده می‌شود؛ یا همین حالا «خواندن دوباره» را بزنید.")}</p>
      ) : (
        <>
          <nav className="mx-3 mt-1.5 overflow-hidden rounded-xl border" aria-label={t("فهرست مسائل")}>
            {issues.map((issue) => (
              <div key={issue.id} className={`flex items-center border-b pe-1.5 last:border-b-0 hover:bg-muted/60 ${selected === issue.id ? "bg-primary/10 shadow-[inset_-3px_0_0] shadow-primary" : ""}`}>
                <button type="button" onClick={() => pick(issue.id)} className="flex min-w-0 flex-1 items-center gap-2.5 py-2 ps-3 text-start text-[13px]">
                  <Dot status={issue.shown} />
                  <span className={`min-w-0 flex-1 truncate ${issue.shown === "resolved" ? "text-muted-foreground line-through decoration-border" : ""}`} dir="auto">{issue.title}</span>
                </button>
                {issue.shown !== "resolved" ? <ResumeIcon onClick={() => resume(issue)} /> : null}
              </div>
            ))}
          </nav>
          <div className="mx-4 mb-1.5 mt-3 text-[11px] font-semibold text-muted-foreground">{t("جزئیات")}</div>
          <div className="space-y-2.5 px-3">
            {issues.map((issue) => (
              <IssueCard key={issue.id} issue={issue} chatId={chatId} selected={selected === issue.id} onChanged={reload} onResume={resume} cardRef={(el) => { cards.current[issue.id] = el; }} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/** The phone: the same list in a sheet from the bottom, over the dimmed chat; a tap outside or a pull down closes it. */
export function IssuesSheet({ chatId, data, reload, onClose }) {
  const start = useRef(null);
  const [pull, setPull] = useState(0);
  useEffect(() => {
    const onKey = (event) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const grab = {
    onTouchStart: (e) => { start.current = e.touches[0].clientY; },
    onTouchMove: (e) => { if (start.current !== null) setPull(Math.max(0, e.touches[0].clientY - start.current)); },
    onTouchEnd: () => { if (pull > 90) onClose(); start.current = null; setPull(0); },
  };
  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label={t("مسائل این گفتگو")} dir={isRtl ? "rtl" : "ltr"}>
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div className="absolute inset-x-0 bottom-0 flex max-h-[85dvh] min-h-[50dvh] flex-col rounded-t-2xl border-t bg-card pb-[env(safe-area-inset-bottom)] shadow-xl transition-transform" style={pull ? { transform: `translateY(${pull}px)`, transition: "none" } : undefined}>
        <div {...grab} className="touch-none">
          <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-border" aria-hidden />
          <div className="flex items-center gap-2 px-4 pt-2.5">
            <h2 className="min-w-0 flex-1 truncate text-[15px] font-semibold">{t("مسائل این گفتگو")}</h2>
            <button type="button" onClick={onClose} className="shrink-0 rounded-lg p-1.5 text-muted-foreground hover:bg-muted" aria-label={t("بستن")}>
              <X className="size-4" />
            </button>
          </div>
        </div>
        <ChatIssues chatId={chatId} data={data} reload={reload} onResumed={onClose} />
      </div>
    </div>
  );
}
