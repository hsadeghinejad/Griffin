// The issues board (owner 2026-11-20: one place listing every problem raised in his chats, short and simple:
// which are resolved, which are being discussed, which are left; a click scrolls to its details). The
// server reads each finished run of his chats and keeps the list (apps/server/src/issues.mjs).
// Wide screen: the short list on one side, the details on the other; a click scrolls to the card.
// Phone: one list, a tap opens the details in place. ChatIssues is the same list for one chat (its pane).
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Check, CheckCircle2, ChevronDown, Circle, CircleDot, Loader2, MessageSquare, RefreshCw, RotateCcw, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { api, INBOX_EVENT, navigate } from "../api.js";
import { clockLabel, exactTime } from "../elapsed.js";
import { askConfirm } from "../dialog.jsx";
import { num, t } from "../i18n.js";
import { chatIssueCounts, groupIssues, STATUS_LABEL, unresolved } from "../issues.js";
import { useIsPhone } from "../mobile.js";

const DOT = { discussing: "bg-warn", open: "bg-bad", resolved: "bg-ok" };
const BADGE = { discussing: "bg-warn/15 text-warn", open: "bg-bad/10 text-bad", resolved: "bg-ok/10 text-ok" };
const CHIP = { all: "", discussing: "text-warn", open: "text-bad", resolved: "text-ok" };

/** The list (/api/issues, or a chat's), fresh: read again when the server says it changed, and every 30 s. No path: nothing. */
export function useIssues(path) {
  const [data, setData] = useState(null);
  const load = useCallback(() => (path ? api(path).then(setData, () => {}) : Promise.resolve()), [path]);
  useEffect(() => {
    setData(null);
    if (!path) return undefined;
    load();
    const timer = setInterval(() => { if (!document.hidden) load(); }, 30_000);
    window.addEventListener(INBOX_EVENT, load);
    return () => { clearInterval(timer); window.removeEventListener(INBOX_EVENT, load); };
  }, [load]);
  return [data, load];
}

const Dot = ({ status }) => <span className={`size-2 shrink-0 rounded-full ${DOT[status]}`} />;

function Steps({ title, items, mark }) {
  if (!items?.length) return null;
  return (
    <>
      <div className="pt-0.5 text-xs text-muted-foreground">{title}</div>
      <ul className="space-y-0.5">
        {items.map((s, i) => (
          <li key={i} className="flex items-start gap-1.5" dir="auto">
            <span className="mt-1 shrink-0">{mark}</span>
            <span>{s}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

/** One issue whole: what it is, its steps, what it waits on, its chats, and his own status change. */
function IssueBody({ issue, onChanged, currentChatId = null }) {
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
  const others = issue.chats.filter((c) => c.id !== currentChatId);
  return (
    <div className="space-y-3 text-sm">
      {issue.summary ? <p className="leading-7 text-foreground/85" dir="auto">{issue.summary}</p> : null}
      {issue.done?.length || issue.doing?.length || issue.todo?.length ? (
        <div className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-[6.5rem_1fr]">
          <Steps title={t("انجام‌شده")} items={issue.done} mark={<CheckCircle2 className="size-3.5 text-ok" />} />
          <Steps title={t("در جریان")} items={issue.doing} mark={<Loader2 className="size-3.5 text-warn" />} />
          <Steps title={t("مانده")} items={issue.todo} mark={<Circle className="size-3.5 text-muted-foreground/70" />} />
        </div>
      ) : null}
      {issue.waiting ? <div className="w-fit rounded-lg bg-warn/10 px-2.5 py-1 text-xs font-medium text-warn" dir="auto">{t("منتظرِ: {who}", { who: issue.waiting })}</div> : null}
      <div className="flex flex-wrap items-center gap-1.5">
        {(currentChatId ? others : issue.chats).map((c) => (
          <button key={c.id} type="button" onClick={() => navigate(c.id)} className="press inline-flex max-w-full items-center gap-1 rounded-lg border bg-muted/40 px-2 py-0.5 text-xs text-primary hover:bg-muted">
            <MessageSquare className="size-3 shrink-0" />
            <span className="truncate" dir="auto">{currentChatId ? t("هم در «{title}»", { title: c.title }) : c.title}</span>
          </button>
        ))}
        <span className="ms-auto flex items-center gap-1">
          {issue.shown === "resolved" ? (
            <button type="button" disabled={busy} onClick={() => set({ status: "open" })} className="press inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground">
              <RotateCcw className="size-3.5" /> {t("دوباره باز شود")}
            </button>
          ) : (
            <button type="button" disabled={busy} onClick={() => set({ status: "resolved" })} className="press inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-ok hover:bg-ok/10">
              <Check className="size-3.5" /> {t("حل شد")}
            </button>
          )}
          <button type="button" disabled={busy} onClick={remove} className="press flex size-7 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-bad" title={t("برداشتن از فهرست")} aria-label={t("برداشتن از فهرست")}>
            <Trash2 className="size-3.5" />
          </button>
        </span>
      </div>
      <div className="text-[11px] text-muted-foreground" title={exactTime(issue.updatedAt)}>
        {issue.closedAt
          ? t("شروع {start} · بسته شد {end}", { start: clockLabel(issue.createdAt), end: clockLabel(issue.closedAt) })
          : t("شروع {start} · آخرین حرف {last}", { start: clockLabel(issue.createdAt), last: clockLabel(issue.updatedAt) })}
      </div>
    </div>
  );
}

/** A row of the short list (wide screen) or the head of a card that opens in place (phone, chat pane). */
function Row({ issue, selected, onClick, chats = true, open = null }) {
  const done = issue.shown === "resolved";
  return (
    <button type="button" onClick={onClick} aria-expanded={open ?? undefined} className={`flex w-full items-center gap-2.5 px-3 py-2.5 text-start text-sm hover:bg-muted/60 ${selected ? "bg-primary/10" : ""}`}>
      <Dot status={issue.shown} />
      <span className={`min-w-0 flex-1 ${open ? "font-semibold" : "truncate"} ${done && !open ? "text-muted-foreground line-through decoration-border" : ""}`} dir="auto">{issue.title}</span>
      {chats && issue.chats.length > 1 ? <span className="shrink-0 rounded-md bg-muted px-1.5 text-[11px] text-muted-foreground">{t("{n} چت", { n: num(issue.chats.length) })}</span> : null}
      {open === null ? <span className="shrink-0 text-[11px] text-muted-foreground">{clockLabel(issue.updatedAt)}</span> : <ChevronDown className={`size-4 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} />}
    </button>
  );
}

function GroupHead({ status, count, folded, onFold }) {
  return (
    <div className="flex items-center gap-2 px-3 pb-1 pt-3 text-xs font-semibold text-muted-foreground">
      <Dot status={status} />
      {STATUS_LABEL[status]()}
      <span className="rounded-full bg-muted px-1.5 text-[11px] font-normal tabular-nums">{num(count)}</span>
      {onFold ? (
        <button type="button" onClick={onFold} className="ms-auto font-normal text-primary hover:underline">
          {folded ? t("نمایش") : t("بستن")}
        </button>
      ) : null}
    </div>
  );
}

/** Cards that open in place: the phone's page and a chat's pane. */
function Accordion({ groups, openId, setOpenId, onChanged, currentChatId = null, foldResolved = true }) {
  const [showDone, setShowDone] = useState(!foldResolved);
  const refs = useRef({});
  useEffect(() => {
    if (openId) refs.current[openId]?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [openId]);
  return groups.map((g) => {
    const folded = g.status === "resolved" && !showDone;
    return (
      <section key={g.status}>
        <GroupHead status={g.status} count={g.issues.length} folded={folded} onFold={g.status === "resolved" ? () => setShowDone((v) => !v) : null} />
        {(folded ? [] : g.issues).map((issue) => {
          const open = openId === issue.id;
          return (
            <div key={issue.id} ref={(el) => { refs.current[issue.id] = el; }} className={`mx-2 mb-1.5 overflow-hidden rounded-xl border bg-card ${open ? "border-primary shadow-[0_0_0_3px] shadow-primary/15" : ""}`}>
              <Row issue={issue} chats={!currentChatId} open={open} onClick={() => setOpenId(open ? null : issue.id)} />
              {open ? <div className="border-t border-dashed px-3.5 pb-3 pt-2.5"><IssueBody issue={issue} onChanged={onChanged} currentChatId={currentChatId} /></div> : null}
            </div>
          );
        })}
      </section>
    );
  });
}

function Empty({ pending, onBackfill, busy }) {
  return (
    <div className="mx-auto max-w-md rounded-2xl border border-dashed p-6 text-center text-sm text-muted-foreground">
      <p className="leading-7">{pending ? t("دارم چت‌ها را می‌خوانم ({n} مانده)…", { n: num(pending) }) : t("هنوز مسئله‌ای ثبت نشده. از این به بعد هر گفتگو بعد از جوابش خوانده می‌شود و مسئله‌هایش این‌جا می‌آید.")}</p>
      {pending ? null : (
        <button type="button" disabled={busy} onClick={onBackfill} className="press mt-3 inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-foreground hover:bg-muted">
          <RefreshCw className="size-3.5" /> {t("خواندن چت‌های ۱۴ روز اخیر")}
        </button>
      )}
    </div>
  );
}

export function IssuesPage({ onBack }) {
  const [data, load] = useIssues("/api/issues");
  const isPhone = useIsPhone();
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(null);
  const [showDone, setShowDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const cards = useRef({});
  const issues = data?.issues || [];
  const counts = data?.counts || { open: 0, discussing: 0, resolved: 0 };
  const groups = groupIssues(issues, { filter, query });
  const pending = data?.pending || 0;

  const backfill = async () => {
    setBusy(true);
    try {
      const { queued } = await api("/api/issues/backfill", { method: "POST", body: { days: 14 } });
      toast.success(queued ? t("{n} چت در صف خواندن است؛ مسئله‌ها کم‌کم این‌جا می‌آیند.", { n: num(queued) }) : t("چت تازه‌ای برای خواندن نبود."));
      load();
    } catch (error) {
      toast.error(error.message);
    } finally {
      setBusy(false);
    }
  };
  const pick = (id) => {
    setSelected(id);
    cards.current[id]?.scrollIntoView({ block: "start", behavior: "smooth" });
  };

  const chip = (id, label, count) => (
    <button key={id} type="button" onClick={() => setFilter(id)} aria-pressed={filter === id} className={`press flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${filter === id ? "border-foreground bg-foreground text-background" : `bg-card hover:bg-muted ${CHIP[id]}`}`}>
      {id !== "all" ? <span className={`size-1.5 rounded-full ${DOT[id]}`} /> : null}
      {label}
      <bdi className="tabular-nums">{num(count)}</bdi>
    </button>
  );

  const header = (
    <div className="sticky top-0 z-10 border-b bg-background/95 px-3 pb-2.5 pt-[max(env(safe-area-inset-top),0.75rem)] backdrop-blur sm:px-6">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={onBack} className="press flex size-8 items-center justify-center rounded-full hover:bg-muted" aria-label={t("بازگشت")}>
          <ArrowRight className="rtl-mirror size-4" />
        </button>
        <div className="me-auto">
          <h1 className="text-lg font-semibold leading-tight">{t("مسائل")}</h1>
          <div className="text-[11px] text-muted-foreground">{pending ? t("دارم چت‌ها را می‌خوانم ({n} مانده)…", { n: num(pending) }) : t("جمع‌شده از همهٔ گفتگوها")}</div>
        </div>
        <label className="order-last flex h-8 w-full items-center gap-1.5 rounded-lg border bg-card px-2.5 text-sm sm:order-none sm:w-56">
          <Search className="size-3.5 shrink-0 text-muted-foreground" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("جستجو در مسائل…")} aria-label={t("جستجو در مسائل…")} dir="auto" className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground" />
        </label>
        <button type="button" disabled={busy} onClick={backfill} className="press flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground" title={t("خواندن چت‌های ۱۴ روز اخیر")} aria-label={t("خواندن چت‌های ۱۴ روز اخیر")}>
          <RefreshCw className={`size-4 ${pending ? "animate-spin" : ""}`} />
        </button>
      </div>
      <div className="scrollbar-none -mx-1 mt-2.5 flex gap-1.5 overflow-x-auto px-1">
        {chip("all", t("همه"), issues.length)}
        {chip("open", STATUS_LABEL.open(), counts.open)}
        {chip("discussing", STATUS_LABEL.discussing(), counts.discussing)}
        {chip("resolved", STATUS_LABEL.resolved(), counts.resolved)}
      </div>
    </div>
  );

  let body;
  if (!data) body = <div className="flex justify-center p-10"><Loader2 className="size-5 animate-spin text-muted-foreground" /></div>;
  else if (!issues.length) body = <div className="p-6"><Empty pending={pending} onBackfill={backfill} busy={busy} /></div>;
  else if (!groups.length) body = <p className="p-8 text-center text-sm text-muted-foreground">{t("چیزی با این فیلتر پیدا نشد.")}</p>;
  else if (isPhone) body = <div className="pb-16 pt-1"><Accordion groups={groups} openId={selected} setOpenId={setSelected} onChanged={load} foldResolved={filter !== "resolved"} /></div>;
  else {
    const shownGroups = groups.map((g) => (g.status === "resolved" && filter !== "resolved" && !showDone ? { ...g, issues: g.issues.slice(0, 3), more: g.issues.length - 3 } : g));
    body = (
      <div className="grid grid-cols-[minmax(17rem,24rem)_1fr] items-start gap-5 px-6 pb-16 pt-5">
        <nav className="sticky top-[7.5rem] max-h-[calc(100vh-9rem)] overflow-y-auto rounded-2xl border bg-card py-1 scrollbar-thin" aria-label={t("فهرست مسائل")}>
          {shownGroups.map((g, i) => (
            <section key={g.status} className={i ? "border-t" : ""}>
              <GroupHead status={g.status} count={groups.find((x) => x.status === g.status).issues.length} folded={!showDone} onFold={g.status === "resolved" && filter !== "resolved" && groups.find((x) => x.status === "resolved").issues.length > 3 ? () => setShowDone((v) => !v) : null} />
              {g.issues.map((issue) => <Row key={issue.id} issue={issue} selected={selected === issue.id} onClick={() => pick(issue.id)} />)}
            </section>
          ))}
        </nav>
        <div className="space-y-4">
          {groups.flatMap((g) => g.issues).map((issue) => (
            <article key={issue.id} ref={(el) => { cards.current[issue.id] = el; }} className={`scroll-mt-[7.5rem] rounded-2xl border bg-card px-5 py-4 ${selected === issue.id ? "border-primary shadow-[0_0_0_3px] shadow-primary/15" : ""} ${issue.shown === "resolved" ? "opacity-80" : ""}`}>
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${BADGE[issue.shown]}`}>{STATUS_LABEL[issue.shown]()}</span>
                <h2 className="min-w-0 flex-1 text-[15px] font-semibold" dir="auto">{issue.title}</h2>
              </div>
              <IssueBody issue={issue} onChanged={load} />
            </article>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div className="scrollbar-thin h-full overflow-y-auto bg-background">
      {header}
      {body}
    </div>
  );
}

/** The chat header's button: this chat's issues in its pane, with how many are not resolved yet. */
export function IssuesButton({ data, active, onOpen }) {
  const left = unresolved(data?.issues);
  return (
    <button type="button" onClick={onOpen} aria-pressed={active} className={`g-chip press flex h-[1.875rem] shrink-0 items-center gap-1.5 rounded-lg border px-2 text-xs font-medium ${active ? "border-transparent bg-accent text-primary" : left ? "border-warn/40 bg-warn/10 text-warn" : "text-muted-foreground hover:bg-muted"}`} title={t("مسائل این گفتگو")} aria-label={t("مسائل این گفتگو")}>
      <CircleDot className="size-3.5" />
      <span className={left ? "" : "hidden sm:inline"}>{t("مسائل")}</span>
      {left ? <bdi className="tabular-nums">{num(left)}</bdi> : null}
    </button>
  );
}

/** One chat's issues, in its pane. */
export function ChatIssues({ chatId, data, reload }) {
  const [openId, setOpenId] = useState(null);
  const [busy, setBusy] = useState(false);
  const issues = data?.issues || [];
  const groups = groupIssues(issues);
  const counts = chatIssueCounts(issues);
  useEffect(() => {
    // The first unresolved one opens by itself: that is what he came to read.
    if (!openId && issues.length) setOpenId((issues.find((i) => i.shown !== "resolved") || issues[0]).id);
  }, [issues.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const rescan = async () => {
    setBusy(true);
    try {
      await api(`/api/chats/${chatId}/issues/scan`, { method: "POST" });
      toast.success(t("این گفتگو دوباره خوانده می‌شود."));
      setTimeout(reload, 4000);
    } catch (error) {
      toast.error(error.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto pb-6">
      <div className="flex items-center gap-2 px-3 pt-3">
        <div className="flex flex-wrap gap-1.5 text-[11px] font-semibold">
          {["discussing", "open", "resolved"].filter((s) => counts[s]).map((s) => (
            <span key={s} className={`rounded-full px-2 py-0.5 ${BADGE[s]}`}>{t("{n} {status}", { n: num(counts[s]), status: STATUS_LABEL[s]() })}</span>
          ))}
        </div>
        <button type="button" disabled={busy} onClick={rescan} className="press ms-auto flex size-7 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground" title={t("خواندن دوبارهٔ این گفتگو")} aria-label={t("خواندن دوبارهٔ این گفتگو")}>
          <RefreshCw className={`size-3.5 ${data?.pending ? "animate-spin" : ""}`} />
        </button>
        <a href="#/issues" className="text-xs text-primary hover:underline">{t("همهٔ مسائل")}</a>
      </div>
      {!data ? <div className="flex justify-center p-8"><Loader2 className="size-5 animate-spin text-muted-foreground" /></div> : issues.length ? (
        <Accordion groups={groups} openId={openId} setOpenId={setOpenId} onChanged={reload} currentChatId={chatId} foldResolved={false} />
      ) : (
        <p className="px-4 py-8 text-center text-sm leading-7 text-muted-foreground">{t("هنوز مسئله‌ای از این گفتگو ثبت نشده. بعد از هر جواب خوانده می‌شود؛ یا همین حالا «خواندن دوباره» را بزنید.")}</p>
      )}
    </div>
  );
}
