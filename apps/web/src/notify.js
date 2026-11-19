// Shecan fork (owner 2026-11-19): the bell beside «+» at the top of the simple sidebar holds what waits for the
// owner (the inbox), answered in place. The rules as plain functions; components/NotifyBell.jsx draws them.
import { num, t } from "./i18n.js";

const norm = (label) => String(label || "").trim().toLowerCase();
const YES = new Set(["بله", "آره", "تأیید", "تایید", "باشه", "اوکی", "yes", "ok", "approve"]); // i18n-ignore: the guard's option words, matched, not shown
const NO = new Set(["نه", "خیر", "رد", "لغو", "no", "reject", "cancel"]); // i18n-ignore

/**
 * A question's or an approval's buttons. An approval (the guard's «بله / نه») reads «تأیید / رد», as the owner
 * asked; what is sent stays the option's own label. `tone`: "yes" (the primary button), "no" (the red one) or
 * "plain" (one of a question's options).
 */
export function askChoices(item) {
  const options = (Array.isArray(item?.options) ? item.options : []).filter((o) => o?.label);
  const approval = item?.kind === "approval";
  return options.map((option) => {
    const key = norm(option.label);
    const tone = approval && YES.has(key) ? "yes" : approval && NO.has(key) ? "no" : "plain";
    const label = tone === "yes" ? t("تأیید") : tone === "no" ? t("رد") : option.label;
    return { label, send: option.label, tone, description: option.description || "" };
  });
}

/** How a question is answered in the panel: buttons, buttons to tick and send, or a line of text. */
export function askMode(item) {
  if (!askChoices(item).length) return "text";
  return item?.multiSelect ? "multi" : "pick";
}

/**
 * The panel's rows in the server's order, except Telegram's waiting messages, which are one row (to the
 * Telegram page) at the end, so a burst of drafts does not bury an approval.
 */
export function notifyRows(items) {
  const list = Array.isArray(items) ? items : [];
  const telegram = list.filter((item) => item?.kind === "telegram");
  const rows = list.filter((item) => item && item.kind !== "telegram");
  return telegram.length ? [...rows, { kind: "telegram-sum", id: "telegram-sum", count: telegram.length }] : rows;
}

/** The bell's badge: nothing at zero, «۹۹+» past 99. */
export function badgeText(count) {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  if (!n) return "";
  return n > 99 ? `${num(99)}+` : num(n);
}

/** The bell's name for a screen reader and its tooltip. */
export function bellLabel(count) {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  return n ? t("اعلان‌ها: {n} مورد منتظر شما", { n: num(n) }) : t("اعلان‌ها: چیزی منتظر شما نیست");
}
