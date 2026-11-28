import { textDir } from "./dir.js";

// dir="auto" picks a side from the first strong letter, so a Persian line that opens with an English name
// («node_exporter را روی سه سرور نصب کنم؟») was laid out left to right. Every element written with
// dir="auto" (titles, names, notes, tool rows, Telegram messages…) takes its side from textDir (dir.js)
// instead — the same rule as the markdown sheets — and follows its text as it streams or is typed.
// One watcher for the whole page, so a new dir="auto" in any component is covered without a change there.
// React only writes dir when its prop changes, so the side set here stays; a component that later passes
// a dir of its own (not "auto") takes the element back.

export const AUTO_MARK = "data-auto-dir";

// The side for a text: textDir's answer, or "auto" when nothing votes. An empty box goes by its placeholder.
// A long tool output votes with its head: enough to tell, and cheap on every streamed chunk.
export function autoDirOf(text, placeholder = "") {
  const own = textDir(String(text || "").slice(0, 4000));
  if (own !== "auto") return own;
  return placeholder ? textDir(placeholder) : "auto";
}

const set = new WeakMap(); // element → the dir this watcher last wrote
const isField = (el) => el.tagName === "INPUT" || el.tagName === "TEXTAREA";

function apply(el) {
  if (!el.isConnected) return;
  const current = el.getAttribute("dir");
  if (!el.hasAttribute(AUTO_MARK)) {
    if (current !== "auto") return;
    el.setAttribute(AUTO_MARK, "");
  } else if (current !== "auto" && current !== set.get(el)) {
    el.removeAttribute(AUTO_MARK); // its component set a side of its own
    return;
  }
  const want = isField(el) ? autoDirOf(el.value, el.placeholder) : autoDirOf(el.textContent);
  set.set(el, want);
  if (current !== want) el.setAttribute("dir", want);
}

const SELECTOR = `[dir="auto"], [${AUTO_MARK}]`;

export function watchAutoDir(root = document.body) {
  if (typeof MutationObserver === "undefined" || !root) return () => {};
  const pending = new Set();
  let frame = 0;
  const flush = () => {
    frame = 0;
    for (const el of pending) apply(el);
    pending.clear();
  };
  const queue = (el) => {
    pending.add(el);
    if (!frame) frame = requestAnimationFrame(flush);
  };
  // Every auto element that holds this node: its own text changed.
  const up = (node) => {
    let el = (node?.nodeType === 1 ? node : node?.parentElement)?.closest(SELECTOR);
    while (el) {
      queue(el);
      el = el.parentElement?.closest(SELECTOR);
    }
  };
  const down = (node) => {
    if (node.nodeType !== 1) return;
    if (node.matches(SELECTOR)) queue(node);
    for (const el of node.querySelectorAll(SELECTOR)) queue(el);
  };
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === "attributes") queue(record.target);
      else {
        up(record.target);
        for (const node of record.addedNodes) down(node);
      }
    }
  });
  observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["dir", "placeholder"] });
  // Typing changes a field's value, which no mutation reports; a value React sets is caught on focus/blur.
  const onField = (event) => {
    const el = event.target;
    if (el?.nodeType === 1 && isField(el) && el.matches(SELECTOR)) queue(el);
  };
  for (const type of ["input", "focusin", "focusout", "change"]) document.addEventListener(type, onField, true);
  down(root);
  return () => {
    observer.disconnect();
    for (const type of ["input", "focusin", "focusout", "change"]) document.removeEventListener(type, onField, true);
    if (frame) cancelAnimationFrame(frame);
  };
}
