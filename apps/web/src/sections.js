// An answer that frames a text with a rule («این متن را بفرستید:» --- the draft) means that text is to be
// sent somewhere as is, so the part after each rule is one section with its own copy button (owner
// 2026-12-01). Streamdown splits the answer into blocks (a rule is a block of its own, the blank lines
// between blocks are blocks too, and joined back they are the source); frameSections folds every block
// after a rule, up to the next rule, into one block that starts with that rule, and splitSection reads
// such a block back. No React here: the test reads it as is.

const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;

/** True for a block that is only a thematic break («---», «***», «___»). */
export const isRule = (block) => RULE.test(String(block || "").replace(/^\n+|\n+$/g, ""));

/** Streamdown's blocks with each rule and what follows it (up to the next rule) folded into one block. */
export function frameSections(blocks) {
  const out = [];
  let open = null;
  for (const block of blocks) {
    if (isRule(block)) {
      if (open !== null) out.push(open);
      open = `${block.trim()}\n\n`;
    } else if (open !== null) {
      open += block;
    } else {
      out.push(block);
    }
  }
  if (open !== null) out.push(open);
  return out;
}

/** A folded block as { rule, body } (body is its markdown after the rule); null for any other block. */
export function splitSection(content) {
  const text = String(content || "");
  const end = text.indexOf("\n");
  const first = end < 0 ? text : text.slice(0, end);
  if (!isRule(first)) return null;
  // A setext heading («Title» over «---») is one block that starts with its text, never with the rule.
  return { rule: first.trim(), body: end < 0 ? "" : text.slice(end + 1).replace(/^\n+/, "") };
}
