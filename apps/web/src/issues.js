// The issues board (components/Issues.jsx; server issues.mjs). Pure logic, so node tests import it directly.
import { t } from "./i18n.js";

// The order of the groups on the page: what is being worked on, then what is left, then what is done.
export const GROUPS = ["discussing", "open", "resolved"];

export const STATUS_LABEL = {
  discussing: () => t("در حال بحث"),
  open: () => t("مانده"),
  resolved: () => t("حل‌شده"),
};

/** The issues a filter and a search keep, grouped in page order; an empty group is left out. */
export function groupIssues(issues, { filter = "all", query = "" } = {}) {
  const words = String(query || "").trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (issue) => {
    if (!words.length) return true;
    const text = [issue.title, issue.summary, ...(issue.chats || []).map((c) => c.title)].join(" ").toLowerCase();
    return words.every((w) => text.includes(w));
  };
  const kept = (issues || []).filter((i) => (filter === "all" || i.shown === filter) && hit(i));
  return GROUPS.map((status) => ({ status, issues: kept.filter((i) => i.shown === status) })).filter((g) => g.issues.length);
}

/** One chat's issues in a line: «۱ در حال بحث · ۱ حل‌شده» parts, open ones first. */
export function chatIssueCounts(issues) {
  const counts = { discussing: 0, open: 0, resolved: 0 };
  for (const i of issues || []) if (i.shown in counts) counts[i.shown] += 1;
  return counts;
}

/** The number on a chat's issues button: what is not resolved yet. */
export const unresolved = (issues) => (issues || []).filter((i) => i.shown !== "resolved").length;
