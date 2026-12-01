import { useEffect, useRef, useState } from "react";
import { Block, parseMarkdownIntoBlocks } from "streamdown";
import { Check, Copy } from "lucide-react";
import { toast } from "sonner";
import { copyText } from "../copy.js";
import { t } from "../i18n.js";
import { frameSections, splitSection } from "../sections.js";
import { DirBlock } from "./DirBlock.jsx";

// Text in an answer that is meant to go somewhere else (a draft reply for the support group, a message
// for a colleague) carries its own copy button (owner 2026-12-01): a blockquote, or the part after a rule
// (sections.js). The button is always visible — a phone has no hover — and copies the text as read.
function CopyButton({ source }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return undefined;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = async () => {
    const text = String(source.current?.innerText || "").replace(/\n{3,}/g, "\n\n").trim();
    if (text && (await copyText(text))) setCopied(true);
    else toast.error(t("کپی نشد؛ با دست انتخاب کنید"));
  };
  const label = copied ? t("کپی شد") : t("کپی متن");
  return (
    <button
      type="button"
      onClick={copy}
      title={label}
      aria-label={label}
      className="g-copy-btn absolute top-0 end-0 z-[1] inline-flex size-7 items-center justify-center rounded-md text-muted-foreground not-italic opacity-60 transition hover:bg-muted hover:text-foreground hover:opacity-100 focus-visible:opacity-100"
    >
      {copied ? <Check aria-hidden="true" className="size-3.5" /> : <Copy aria-hidden="true" className="size-3.5" />}
    </button>
  );
}

/** Streamdown's blockquote with a copy button (the «>» is not copied). */
export function CopyQuote({ children, className, node: _node, ...rest }) {
  const body = useRef(null);
  return (
    <blockquote
      className={`g-quote relative my-4 border-l-4 border-muted-foreground/30 pl-4 text-muted-foreground italic ${className || ""}`}
      data-streamdown="blockquote"
      {...rest}
    >
      <CopyButton source={body} />
      <div ref={body} className="pe-7">{children}</div>
    </blockquote>
  );
}

/** An answer's blocks: a rule and the part after it (frameSections) as one section with a copy button. */
export const answerBlocks = (markdown) => frameSections(parseMarkdownIntoBlocks(markdown));

export function AnswerBlock(props) {
  const section = splitSection(props.content);
  if (!section) return <DirBlock {...props} />;
  return (
    <>
      <Block {...props} content={section.rule} />
      {section.body.trim() ? <CopySection {...props} body={section.body} /> : null}
    </>
  );
}

function CopySection({ body, content: _content, ...props }) {
  const ref = useRef(null);
  // Each paragraph keeps its own direction (DirBlock), as it would outside a section.
  const parts = parseMarkdownIntoBlocks(body);
  return (
    <div className="g-section relative">
      <CopyButton source={ref} />
      <div ref={ref} className="pe-7">
        {parts.map((part, i) => <DirBlock key={i} {...props} content={part} />)}
      </div>
    </div>
  );
}
