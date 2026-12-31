// A subscription account's quota on its engine card. The server answers POST /api/providers/:id/usage for a
// Codex account with the plan's own windows ({ windows: [{ label, percentage, resetAt }] }, codex-cli.mjs /
// plan-transports.mjs); the card's bars read Claude's rows ({ id, percent, resetsAt }). Only Codex for now:
// Antigravity answers quotaUnavailable, so its card would ask forever for a quota that never comes.
export const showsPlanQuota = (p) => Boolean(p && p.plan === "codex" && p.enabled && !p.removed);

/** { windows } → the card's rows; an error, no windows or no answer → null (the card keeps its «read» button). */
export function planQuotaRows(usage, now = () => new Date().toISOString()) {
  const windows = Array.isArray(usage?.windows) ? usage.windows : [];
  const rows = windows
    .filter((w) => w && w.percentage != null && Number.isFinite(Number(w.percentage)))
    .map((w) => ({ id: String(w.id || w.label || ""), label: String(w.label || ""), percent: Number(w.percentage), resetsAt: w.resetAt || null }));
  return rows.length ? { rows, updatedAt: now() } : null;
}
