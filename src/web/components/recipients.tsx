import { XIcon } from "lucide-react";
import { forwardRef, useEffect, useId, useImperativeHandle, useMemo, useRef, useState } from "react";
import type { Contact } from "@/lib/api";
import { addRecipients, formatRecipient, recipients, removeRecipient, suggest } from "@/lib/compose";
import { cn } from "@/lib/utils";
import { Tooltip } from "./ui/tooltip";

export type RecipientFieldHandle = { focus: () => void; /** Turn what's typed into chips; returns the whole list. */ commit: () => string };

/**
 * A To, Cc or Bcc line: what's settled shows as chips, what you're typing is plain text with the people from your
 * mail that match it under the line. ↑↓ pick one, Enter or Tab take it; a comma, semicolon, Enter or leaving the
 * field makes what's typed a chip; Backspace on an empty line selects the last chip, and again removes it. A chip
 * double-clicked is typed text again, to fix.
 */
export const RecipientField = forwardRef<
  RecipientFieldHandle,
  {
    label: string;
    value: string;
    onChange: (v: string) => void;
    /** What's typed and not yet a chip, kept by the composer so a send or a draft includes it. */
    typed: string;
    onTyped: (v: string) => void;
    contacts: Contact[];
    /** Addresses already on the message, left out of the suggestions. */
    taken: Set<string>;
    placeholder?: string;
    invalid?: boolean;
    children?: React.ReactNode;
  }
>(function RecipientField({ label, value, onChange, typed, onTyped, contacts, taken, placeholder, children }, ref) {
  const input = useRef<HTMLInputElement>(null);
  // a long list scrolls within its line: where you're typing stays in view as chips are added
  useEffect(() => {
    if (document.activeElement === input.current) input.current?.scrollIntoView?.({ block: "nearest" });
  }, [value]);
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const chips = recipients(value);
  const matches = useMemo(() => (focused && !dismissed ? suggest(contacts, typed, taken) : []), [contacts, typed, taken, focused, dismissed]);
  const listId = useId();
  // an address that came without a name (a reply's To, say) shows the name your mail knows it by
  const names = useMemo(() => new Map(contacts.filter((c) => c.name).map((c) => [c.email.toLowerCase(), c.name])), [contacts]);

  const commit = () => {
    if (!typed.trim()) return value;
    const next = addRecipients(value, [typed]);
    onChange(next);
    onTyped("");
    return next;
  };
  useImperativeHandle(ref, () => ({ focus: () => input.current?.focus(), commit }));

  const take = (c: Contact) => {
    onChange(addRecipients(value, [c]));
    onTyped("");
    setActive(0);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key !== "Backspace") setPicked(null);
    if (matches.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      setActive((i) => (i + (e.key === "ArrowDown" ? 1 : matches.length - 1)) % matches.length);
    } else if (matches.length && (e.key === "Enter" || (e.key === "Tab" && !e.shiftKey))) {
      e.preventDefault();
      take(matches[Math.min(active, matches.length - 1)]);
    } else if (e.key === "Enter" || ((e.key === "," || e.key === ";") && (typed.match(/"/g)?.length ?? 0) % 2 === 0)) {
      if (typed.trim()) {
        e.preventDefault();
        commit();
      } else if (e.key !== "Enter") e.preventDefault();
    } else if (e.key === "Escape" && matches.length) {
      // closes the suggestions, not the composer
      e.preventDefault();
      e.stopPropagation();
      setDismissed(true);
    } else if (e.key === "Backspace" && !typed && chips.length) {
      e.preventDefault();
      if (picked === null) setPicked(chips.length - 1);
      else {
        onChange(removeRecipient(value, picked));
        setPicked(null);
      }
    }
  };

  const onPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData("text/plain");
    // a list pasted in becomes chips at once
    if (/[,;\n]/.test(text) || recipients(text).filter((r) => r.valid).length > 1) {
      e.preventDefault();
      onChange(addRecipients(value, [(typed + text).replace(/\n+/g, ", ")]));
      onTyped("");
    }
  };

  return (
    <div className="relative">
      <div
        className="flex min-h-9 items-start gap-3 px-4"
        onMouseDown={(e) => {
          // a click on the line, not on a chip, puts the caret at its end
          if (e.target === e.currentTarget || (e.target as HTMLElement).dataset.fill !== undefined) {
            e.preventDefault();
            input.current?.focus();
          }
        }}
      >
        <label htmlFor={`${listId}-input`} className="w-12 shrink-0 pt-2 leading-5 text-muted-foreground">
          {label}
        </label>
        {/* a long list (a big reply all, a pasted list) scrolls here, so it never pushes the body and Send out of the panel */}
        <div data-fill="" className="scroll-thin flex max-h-[min(104px,14vh)] min-w-0 flex-1 flex-wrap items-center gap-1 overflow-y-auto py-1.5">
          {chips.map((c, i) => {
            const name = c.valid ? c.name || names.get(c.email.toLowerCase()) : "";
            return (
              <span
                key={`${c.raw}-${i}`}
                title={c.valid ? c.email : `“${c.raw}” isn't an email address`}
                onDoubleClick={() => {
                  onChange(removeRecipient(value, i));
                  onTyped(c.valid ? formatRecipient(c) : c.raw);
                  input.current?.focus();
                }}
                className={cn(
                  "group inline-flex h-6 max-w-full items-center gap-1 rounded-[5px] border bg-background pr-0.5 pl-2 text-[12.5px] leading-none transition-colors duration-100",
                  !c.valid && "border-destructive/40 bg-destructive/8 text-destructive",
                  picked === i && "border-foreground/30 bg-accent",
                )}
              >
                <span className="truncate">{c.valid ? name || c.email : c.raw}</span>
                {c.valid && name && <span className="hidden truncate text-muted-foreground @[420px]:inline">{c.email}</span>}
                <Tooltip label={`Remove ${c.valid ? c.email : c.raw}`}>
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label={`Remove ${c.valid ? c.email : c.raw}`}
                    onClick={() => onChange(removeRecipient(value, i))}
                    className="grid size-4 place-items-center rounded-[3px] text-muted-foreground opacity-60 hover:bg-accent hover:text-foreground hover:opacity-100"
                  >
                    <XIcon className="size-3" />
                  </button>
                </Tooltip>
              </span>
            );
          })}
          <input
            ref={input}
            id={`${listId}-input`}
            value={typed}
            onChange={(e) => {
              setDismissed(false);
              setActive(0);
              const v = e.target.value;
              // a separator typed without a key event (an IME, autofill) ends the address too, unless it's in a quoted name
              if (/[,;]\s*$/.test(v) && (v.match(/"/g)?.length ?? 0) % 2 === 0 && v.replace(/[,;\s]+$/, "")) {
                onChange(addRecipients(value, [v]));
                onTyped("");
              } else onTyped(v);
            }}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            onFocus={() => setFocused(true)}
            onBlur={() => {
              setFocused(false);
              setPicked(null);
              setDismissed(false);
              commit();
            }}
            role="combobox"
            aria-expanded={matches.length > 0}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={matches.length ? `${listId}-${Math.min(active, matches.length - 1)}` : undefined}
            autoComplete="off"
            spellCheck={false}
            placeholder={chips.length ? undefined : placeholder}
            className="h-6 min-w-24 flex-1 bg-transparent outline-none placeholder:text-muted-foreground/70"
          />
        </div>
        {children && <div className="flex shrink-0 items-center gap-0.5 pt-2 leading-5">{children}</div>}
      </div>
      {matches.length > 0 && (
        <ul
          id={listId}
          role="listbox"
          aria-label={`People for ${label}`}
          className="absolute top-full right-3 left-[76px] z-20 -mt-1 overflow-hidden rounded-md border bg-popover py-1 shadow-[0_6px_24px_-6px_rgb(0_0_0/0.18)]"
        >
          {matches.map((c, i) => (
            <li
              key={c.email}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === Math.min(active, matches.length - 1)}
              onMouseDown={(e) => {
                e.preventDefault();
                take(c);
              }}
              onMouseMove={() => setActive(i)}
              className="flex h-8 cursor-default items-center gap-2.5 px-3 text-[13px] aria-selected:bg-accent"
            >
              <span className="grid size-5 shrink-0 place-items-center rounded-full bg-muted text-[10px] font-semibold text-muted-foreground uppercase">
                {(c.name || c.email)[0]}
              </span>
              <span className="truncate">
                <Highlight text={c.name || c.email} typed={typed} />
              </span>
              {c.name && (
                <span className="truncate text-muted-foreground">
                  <Highlight text={c.email} typed={typed} />
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
});

/** The text with the first part that matches a typed word in the foreground. */
function Highlight({ text, typed }: { text: string; typed: string }) {
  const words = typed.toLowerCase().trim().split(/[\s,;<>"]+/).filter(Boolean);
  const lower = text.toLowerCase();
  let at = -1, len = 0;
  for (const w of words) {
    const i = lower.indexOf(w);
    if (i >= 0 && (at < 0 || i < at)) [at, len] = [i, w.length];
  }
  if (at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <mark className="bg-transparent font-semibold text-foreground">{text.slice(at, at + len)}</mark>
      {text.slice(at + len)}
    </>
  );
}
