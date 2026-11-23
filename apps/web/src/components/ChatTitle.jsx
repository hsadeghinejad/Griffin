// The open chat's title in its header, renamed in place (owner 2026-11-23: «روی عنوان چت ها میخوام
// امکان ویرایش عنوان داشته باشم»): a click (or Enter on it) turns it into a field; Enter or leaving
// the field saves, Esc puts it back. An empty or unchanged title saves nothing. The server keeps the
// owner's name: the auto titler only replaces a title that is still its own (titles.mjs).
import { useEffect, useRef, useState } from "react";
import { Pencil } from "lucide-react";
import { textDir } from "../dir.js";
import { t } from "../i18n.js";

export const TITLE_MAX = 120; // as PATCH /api/chats/:id cuts it

/** What a rename should save: the trimmed new title, or null when there is nothing to save. */
export function titleToSave(next, current) {
  const title = String(next || "").replace(/\s+/g, " ").trim().slice(0, TITLE_MAX);
  return title && title !== String(current || "").trim() ? title : null;
}

export function ChatTitle({ chat, onRename }) {
  const shown = chat?.title || t("گفتگوی جدید");
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const input = useRef(null);
  const done = useRef(false);
  // Another chat opened while the field was up: the field goes, nothing is saved on the old one.
  useEffect(() => setEditing(false), [chat?.id]);
  useEffect(() => {
    if (editing) input.current?.select();
  }, [editing]);

  if (!chat || !onRename) {
    return <h1 className="min-w-0 flex-1 truncate text-sm font-medium" dir={textDir(shown)}>{shown}</h1>;
  }
  const start = () => {
    done.current = false;
    setValue(chat.title || "");
    setEditing(true);
  };
  const finish = (save) => {
    if (done.current) return; // Enter saves, then the blur that follows does nothing
    done.current = true;
    setEditing(false);
    const title = save ? titleToSave(value, chat.title) : null;
    if (title) onRename(title);
  };
  if (editing) {
    return (
      <h1 className="min-w-0 flex-1 text-sm font-medium">
        <input
          ref={input}
          value={value}
          maxLength={TITLE_MAX}
          dir={textDir(value || shown)}
          aria-label={t("عنوان گفتگو")}
          onChange={(event) => setValue(event.target.value)}
          onBlur={() => finish(true)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Enter") {
              event.preventDefault();
              finish(true);
            } else if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              finish(false);
            }
          }}
          className="w-full rounded-md border bg-background px-2 py-0.5 text-sm font-medium outline-none focus:ring-2 focus:ring-ring/40"
        />
      </h1>
    );
  }
  return (
    <h1 className="flex min-w-0 flex-1 text-sm font-medium">
      <button
        type="button"
        onClick={start}
        title={t("تغییر عنوان")}
        className="group/title flex min-w-0 max-w-full items-center gap-1.5 rounded-md px-1 py-0.5 text-start hover:bg-muted/60"
      >
        <span className="min-w-0 truncate" dir={textDir(shown)}>{shown}</span>
        <Pencil aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover/title:opacity-100 group-focus-visible/title:opacity-100" />
      </button>
    </h1>
  );
}
