// A chat's issues (components/Issues.jsx; server issues.mjs). Pure logic, so node tests import it directly.
import { t } from "./i18n.js";

// The order on screen: what is being worked on, then what is left, then what is done.
export const GROUPS = ["discussing", "open", "resolved"];

export const STATUS_LABEL = {
  discussing: () => t("در حال بحث"),
  open: () => t("مانده"),
  resolved: () => t("حل‌شده"),
};

/** In screen order: by status (GROUPS), the latest talked about first within each. */
export function sortIssues(issues) {
  const rank = (i) => (GROUPS.includes(i.shown) ? GROUPS.indexOf(i.shown) : GROUPS.length);
  return [...(issues || [])].sort((a, b) => rank(a) - rank(b) || String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
}

/** How many of each status. */
export function chatIssueCounts(issues) {
  const counts = { discussing: 0, open: 0, resolved: 0 };
  for (const i of issues || []) if (i.shown in counts) counts[i.shown] += 1;
  return counts;
}

/** The number on a chat's issues button: what is not resolved yet. */
export const unresolved = (issues) => (issues || []).filter((i) => i.shown !== "resolved").length;

/** What «ادامه» puts in the chat box for one issue: its name and what is still in progress or left, for him to send or edit. */
export function continueText(issue) {
  const left = [...(issue?.doing || []), ...(issue?.todo || [])].map((s) => String(s).trim()).filter(Boolean);
  const head = t("مسئلهٔ «{title}» را ادامه بده.", { title: String(issue?.title || "").trim() });
  return left.length ? `${head}\n${t("مانده: {steps}", { steps: left.join(t("؛ ")) })}` : head;
}
