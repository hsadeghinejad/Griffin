// Numbered and bulleted lists, in an answer and in the box (owner 2026-11-17).
//
// breakInlineLists: an answer that runs «(۱) … (۲) …» inside one paragraph shows each item on its
// own line. continueList: Enter on a list line in the composer starts the next item («2.», «۳-»,
// «-», «•» …); Enter on an empty item ends the list.

const DIGITS = "0-9\\u06F0-\\u06F9\\u0660-\\u0669"; // ASCII, Persian, Arabic-Indic
const SCRIPTS = [
  { zero: 0x30, test: /[0-9]/ },
  { zero: 0x6f0, test: /[\u06F0-\u06F9]/ },
  { zero: 0x660, test: /[\u0660-\u0669]/ },
];

const scriptOf = (digits) => SCRIPTS.find((s) => s.test.test(digits)) || SCRIPTS[0];
const toNumber = (digits) =>
  Number(
    [...digits]
      .map((ch) => {
        const code = ch.charCodeAt(0);
        const s = SCRIPTS.find((x) => code >= x.zero && code <= x.zero + 9);
        return s ? String(code - s.zero) : ch;
      })
      .join(""),
  );
// A number written in the same digits the item before it used.
const inScript = (n, like) => {
  const { zero } = scriptOf(like);
  return [...String(n)].map((d) => String.fromCharCode(zero + Number(d))).join("");
};

const INLINE_MARK = new RegExp(`(^|\\s)(\\(?)([${DIGITS}]{1,2})\\)(?=\\s)`, "g");

/** One paragraph line: a hard break before each item of a «(1) … (2) …» run that starts at 1. */
function breakLine(line) {
  const trimmed = line.trimStart();
  // Headings and table rows keep their shape; a fenced line is handled by the caller.
  if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("|")) return line;
  const marks = [];
  for (const m of line.matchAll(INLINE_MARK)) {
    marks.push({ at: m.index + m[1].length, open: m[2], n: toNumber(m[3]) });
  }
  // The run: 1, 2, 3 … in the same form («(1)» or «1)»), at least two items.
  let run = [];
  let best = [];
  for (const mark of marks) {
    const last = run[run.length - 1];
    if (last && mark.n === last.n + 1 && mark.open === last.open) run.push(mark);
    else if (mark.n === 1) run = [mark];
    if (run.length > best.length) best = run;
  }
  run = best;
  if (run.length < 2) return line;
  let out = "";
  let from = 0;
  for (const mark of run) {
    const head = line.slice(from, mark.at).replace(/\s+$/, "");
    // The first item at the very start of the line needs no break before it.
    out += head.trim() ? `${head}  \n` : head;
    from = mark.at;
  }
  return out + line.slice(from);
}

/** The answer's markdown with inline numbered runs broken onto their own lines (code untouched). */
export function breakInlineLists(text) {
  if (!text || !/\(?[0-9\u06F0-\u06F9\u0660-\u0669]{1,2}\)\s/.test(text)) return text;
  let fence = null;
  return text
    .split("\n")
    .map((line) => {
      const open = line.match(/^\s*(`{3,}|~{3,})/);
      if (open) {
        if (!fence) fence = open[1][0];
        else if (open[1][0] === fence) fence = null;
        return line;
      }
      return fence ? line : breakLine(line);
    })
    .join("\n");
}

// A list line in the box: «- », «* », «+ », «• », «1. », «۱) », «(۲) », «3- ».
const BOX_MARK = new RegExp(`^([ \\t]*)(?:([-*+•])|(\\(?)([${DIGITS}]{1,3})([.)\\-]))[ \\t]+`);

/**
 * What Enter does at the caret on a list line, or null when it is not one.
 * Returns the range to replace and its text: the next item's marker, or nothing on an empty item
 * (the list ends there).
 */
export function continueList(value, start, end = start) {
  if (start !== end) return null;
  const lineStart = value.lastIndexOf("\n", start - 1) + 1;
  const nl = value.indexOf("\n", start);
  const lineEnd = nl === -1 ? value.length : nl;
  const line = value.slice(lineStart, lineEnd);
  const m = line.match(BOX_MARK);
  if (!m) return null;
  // The caret inside the marker itself: an ordinary new line.
  if (start < lineStart + m[0].length) return null;
  const [marker, indent, bullet, open, digits, close] = m;
  if (!line.slice(marker.length).trim()) {
    return { from: lineStart, to: lineEnd, insert: "", caret: lineStart };
  }
  // A «(1)» item closes with «)»; the regex took that as its closer.
  const next = bullet ? bullet : `${open}${inScript(toNumber(digits) + 1, digits)}${close}`;
  const insert = `\n${indent}${next} `;
  return { from: start, to: start, insert, caret: start + insert.length };
}
