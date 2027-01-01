// A running turn is authoritative. The route endpoint predicts the *next* turn,
// so it may disagree even on the same account (e.g. the current turn filled it).
export function displayRoute(active, prediction, model) {
  const pin = prediction?.pinned;
  const matches = pin ? model === `${pin.provider}:${pin.model}` : !model?.includes(":");
  const next = matches && !prediction?.stale ? prediction : null;
  if (!active?.model && !active?.provider) return next;
  const same = active.provider === next?.run?.provider && active.model === next?.run?.model;
  return { run: active, why: same ? next?.why : null };
}
