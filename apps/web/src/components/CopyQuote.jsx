import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { toast } from "sonner";
import { copyText } from "../copy.js";
import { t } from "../i18n.js";

// A blockquote in an answer is usually text meant to go somewhere else (a draft reply for the support
// group, a message for a colleague), so it carries its own copy button (owner 2026-12-01). The button is
// always visible: a phone has no hover. What is copied is the quote's text as read, without the «>».
export function CopyQuote({ children, className, node: _node, ...rest }) {
  const body = useRef(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return undefined;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = async () => {
    const text = String(body.current?.innerText || "").replace(/\n{3,}/g, "\n\n").trim();
    if (text && (await copyText(text))) setCopied(true);
    else toast.error(t("کپی نشد؛ با دست انتخاب کنید"));
  };
  const label = copied ? t("کپی شد") : t("کپی متن");
  return (
    <blockquote
      className={`g-quote relative my-4 border-l-4 border-muted-foreground/30 pl-4 text-muted-foreground italic ${className || ""}`}
      data-streamdown="blockquote"
      {...rest}
    >
      <button
        type="button"
        onClick={copy}
        title={label}
        aria-label={label}
        className="g-quote-copy absolute top-0 end-0 inline-flex size-7 items-center justify-center rounded-md text-muted-foreground not-italic opacity-60 transition hover:bg-muted hover:text-foreground hover:opacity-100 focus-visible:opacity-100"
      >
        {copied ? <Check aria-hidden="true" className="size-3.5" /> : <Copy aria-hidden="true" className="size-3.5" />}
      </button>
      <div ref={body} className="pe-7">{children}</div>
    </blockquote>
  );
}
