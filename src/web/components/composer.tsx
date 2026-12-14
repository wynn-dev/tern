import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BoldIcon, CalendarDaysIcon, ChevronDownIcon, ChevronUpIcon, FileIcon, ItalicIcon, LinkIcon, ListIcon, ListOrderedIcon, Loader2Icon,
  LockIcon, Maximize2Icon, Minimize2Icon, MinusIcon, PaperclipIcon, Trash2Icon, XIcon,
} from "lucide-react";
import { AnimatePresence, motion, useIsPresent } from "motion/react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useAccounts, useThread } from "@/hooks/data";
import { api, upload } from "@/lib/api";
import { addRecipients, bytes, draftInput, initialBody, linkHref, MAX_ATTACHMENTS, recipients } from "@/lib/compose";
import { draftOpened, retryOpenDraft, scheduleSave, sending, unsavedEdits, useSaveState } from "@/lib/drafts";
import type { Route } from "@/lib/route";
import { sendDraft } from "@/lib/outbox";
import { draftFields, editCompose, isDirty, liveDraft, openKey, useStore, type ComposeDraft, type DraftFile } from "@/lib/store";
import { longDate } from "@/lib/format";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { Editor, NO_FORMATS, type EditorHandle, type Format, type Formats } from "./editor";
import { OfferTime } from "./offer-time";
import { RecipientField, type RecipientFieldHandle } from "./recipients";
import { Button } from "./ui/button";
import { IconButton } from "./ui/icon-button";
import { Tooltip } from "./ui/tooltip";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "./ui/dropdown-menu";

/** A panel for each time a draft is opened: one brought back (an Undo, a refused send) as its last one animates away is new, not that one returning. */
export function Composer() {
  const draft = useStore((s) => s.compose);
  // the live draft, when it carries what you'd written over from the reply it replaced
  return <AnimatePresence>{draft && <ComposerPanel key={openKey(draft)} initial={liveDraft()?.id === draft.id ? liveDraft()! : draft} />}</AnimatePresence>;
}

type Line = "to" | "cc" | "bcc";
const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
/** A shortcut as this computer writes it: ⌘⇧8 on a Mac, Ctrl+Shift+8 elsewhere. */
const keys = (k: string, shift = false) => (isMac ? `⌘${shift ? "⇧" : ""}${k}` : `Ctrl+${shift ? "Shift+" : ""}${k}`);

function ComposerPanel({ initial }: { initial: ComposeDraft }) {
  const discard = useStore((s) => s.discardCompose);
  const putAway = useStore((s) => s.putAwayCompose);
  const min = useStore((s) => s.composeMinimized);
  const minimize = useStore((s) => s.minimizeCompose);
  const view = useStore((s) => s.account);
  const { data } = useAccounts();
  const accounts = data?.accounts ?? [];
  const contacts = useQuery({ queryKey: ["contacts"], queryFn: api.contacts, staleTime: 5 * 60_000 }).data ?? [];
  const qc = useQueryClient();
  const [d, setD] = useState(initial);
  const [typed, setTyped] = useState<Record<Line, string>>({ to: "", cc: "", bcc: "" });
  const [shown, setShown] = useState({ cc: !!initial.cc, bcc: !!initial.bcc });
  const [showQuoted, setShowQuoted] = useState(false);
  const [big, setBig] = useState(false);
  const selected = useStore((s) => s.selected);
  const docked = !min && !big && d.mode === "reply" && selected === `${d.accountId}:${d.threadId}`;
  const [details, setDetails] = useState(!initial.to);
  const [offering, setOffering] = useState(false);
  const bookmark = useRef<ReturnType<EditorHandle["bookmark"]> | null>(null);
  const [problem, setProblem] = useState<string | null>(initial.problem ?? null);
  const [formats, setFormats] = useState<Formats>(NO_FORMATS);
  const [link, setLink] = useState<{ href: string; restore: () => void; editing: boolean } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const editor = useRef<EditorHandle>(null);
  const fields = { to: useRef<RecipientFieldHandle>(null), cc: useRef<RecipientFieldHandle>(null), bcc: useRef<RecipientFieldHandle>(null) };
  const fileInput = useRef<HTMLInputElement>(null);

  // a reply or forward stays in its own account: the message it quotes or carries, and its thread, are only there
  const fromLocked = !!(d.quote || d.forward || (d.mode === "reply" && d.threadId));
  const from = accounts.find((a) => a.id === (d.accountId ?? view)) ?? (fromLocked ? undefined : accounts[0]);
  const up = useCallback((p: Partial<ComposeDraft> | ((d: ComposeDraft) => Partial<ComposeDraft>)) =>
    setD((x) => {
      const next = { ...x, ...(typeof p === "function" ? p(x) : p) };
      editCompose(next);
      // kept in Drafts a moment after the last change, once there's something to keep
      scheduleSave(next, isDirty(useStore.getState().compose));
      return next;
    }), []);
  // opened with no account (All accounts): it's from the first one, pinned like any other
  useEffect(() => {
    if (from && d.accountId !== from.id) up({ accountId: from.id });
  }, [from?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const files = d.files ?? [];
  const pending = files.some((f) => f.kind === "upload" && !f.upload && !f.error);
  useLayoutEffect(() => {
    if (initial.id === d.id) return;
    setWaiting(false);
    setShown((shown) => ({ ...shown, cc: !!initial.cc }));
    up({ id: initial.id, to: initial.to, cc: initial.cc });
  }, [initial, d.id, up]);
  const taken = useMemo(
    () => new Set([d.to, d.cc, d.bcc ?? ""].flatMap((l) => recipients(l).filter((r) => r.valid).map((r) => r.email))),
    [d.to, d.cc, d.bcc],
  );

  // the body it opens with: one brought back (Undo) as it was, else what's written for you and the signature (a
  // draft written in Gmail has the one it was written with, if any)
  const [initialHtml] = useState(() => initial.html ?? initialBody(initial.text, initial.original ? "" : (from?.signature ?? "")));
  const signature = useRef(initial.html || initial.original ? null : (from?.signature ?? ""));

  // focus moves into the draft as it opens, and back to where you were (the Reply button, the list) as it
  // closes or is minimized, so a minimized draft never holds the keyboard away from the thread
  const opener = useRef<HTMLElement | null>(null);
  const giveBack = () => {
    const el = opener.current;
    if (el?.isConnected && el !== document.body) el.focus();
    else (document.activeElement as HTMLElement | null)?.blur();
  };
  useEffect(() => {
    opener.current = document.activeElement as HTMLElement | null;
    if (d.to || d.cc || d.bcc) editor.current?.focus(initial.html ? "end" : "start");
    else fields.to.current?.focus();
    // what it holds now, signature in, is where edits count from; one already in Drafts saves again only once edited
    setD((x) => {
      const next = initial.base ? x : { ...x, base: draftFields(x) };
      editCompose(next);
      draftOpened(next);
      return next;
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const panel = useRef<HTMLDivElement>(null);
  const holdsFocus = () => !!panel.current?.contains(document.activeElement);
  const home = useRef<Route | null>(null);
  useLayoutEffect(() => {
    if (d.mode !== "reply" || !d.threadId) return;
    const key = `${d.accountId}:${d.threadId}`;
    return useStore.subscribe((next, prev) => {
      if (next.compose?.id !== d.id || prev.compose !== next.compose || prev.selected !== key) return;
      if (next.selected === key && next.query === prev.query) return;
      home.current ??= { view: prev.view, account: prev.account, selected: key, query: prev.query };
      if (next.selected === key) return;
      bookmark.current ??= editor.current?.bookmark() ?? null;
      setOffering(false);
      if (!next.composeMinimized) minimize(true);
    });
  }, [d.id, d.mode, d.accountId, d.threadId, minimize]);
  const wasMin = useRef(min);
  useLayoutEffect(() => {
    if (liveDraft()?.id !== d.id) return;
    if (wasMin.current && !min) {
      if (home.current) useStore.setState({ ...home.current, cursor: 0 });
      home.current = null;
      if (bookmark.current) bookmark.current();
      else editor.current?.focus("end");
      bookmark.current = null;
    }
    if (!wasMin.current && min && holdsFocus()) giveBack();
    wasMin.current = min;
  }, [min, d.id]);
  // sent or discarded: as it starts to animate away, while the focus is still in it
  const present = useIsPresent();
  const hasComposer = useStore((s) => !!s.compose);
  useEffect(() => {
    if (!present && holdsFocus()) giveBack();
  }, [present]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    // an edit not saved yet, or a file still uploading: the browser asks before the tab goes
    const warn = (e: BeforeUnloadEvent) => {
      if (pendingUploads.current.size || unsavedEdits()) e.preventDefault();
    };
    addEventListener("beforeunload", warn);
    window.addEventListener("online", retryOpenDraft);
    return () => {
      removeEventListener("beforeunload", warn);
      window.removeEventListener("online", retryOpenDraft);
    };
  }, []);

  // ---------- files ----------
  const pendingUploads = useRef(new Map<string, AbortController>());
  useEffect(() => () => pendingUploads.current.forEach((c) => c.abort()), []);
  const patchFile = (key: string, p: Partial<DraftFile>) =>
    up((x) => ({ files: (x.files ?? []).map((f) => (f.key === key ? ({ ...f, ...p } as DraftFile) : f)) }));
  const removeFile = (key: string) => {
    // a send waiting on files stops: removing one is a change of mind, not a go-ahead without it
    setWaiting(false);
    pendingUploads.current.get(key)?.abort();
    up((x) => ({ files: (x.files ?? []).filter((f) => f.key !== key) }));
  };
  const addFiles = (list: File[]) => {
    let total = files.reduce((n, f) => n + f.size, 0);
    const fresh: DraftFile[] = [];
    for (const file of list) {
      const filename = file.name || "Pasted file";
      if (!file.size) {
        toast.error(`${filename} is empty`);
        continue;
      }
      if (total + file.size > MAX_ATTACHMENTS) {
        toast.error(`${filename} doesn't fit`, { description: `A message can carry 25 MB; this one has ${bytes(total)} already.` });
        continue;
      }
      total += file.size;
      const f: DraftFile = { key: crypto.randomUUID(), kind: "upload", filename, size: file.size, mimeType: file.type || "application/octet-stream", progress: 0 };
      fresh.push(f);
      const ac = new AbortController();
      pendingUploads.current.set(f.key, ac);
      upload(file, (progress) => patchFile(f.key, { progress }), ac.signal)
        .then((u) => patchFile(f.key, { upload: u.id, progress: 1 }))
        .catch((e: Error) => !ac.signal.aborted && patchFile(f.key, { error: e.message }))
        .finally(() => pendingUploads.current.delete(f.key));
    }
    if (fresh.length) up((x) => ({ files: [...(x.files ?? []), ...fresh] }));
  };

  const drag = useRef(0);
  const hasFiles = (e: React.DragEvent) => e.dataTransfer.types.includes("Files");
  const dragProps = {
    onDragEnter: (e: React.DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      drag.current++;
      setDragging(true);
    },
    onDragOver: (e: React.DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    },
    onDragLeave: (e: React.DragEvent) => {
      if (!hasFiles(e)) return;
      if (--drag.current > 0) return;
      drag.current = 0;
      setDragging(false);
    },
    onDrop: (e: React.DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      drag.current = 0;
      setDragging(false);
      if (min) minimize(false);
      addFiles([...e.dataTransfer.files]);
    },
  };

  // ---------- sending ----------
  const lines = () => ({
    to: addRecipients(d.to, [typed.to]),
    cc: addRecipients(d.cc, [typed.cc]),
    bcc: addRecipients(d.bcc ?? "", [typed.bcc]),
  });
  // Esc or ×: an address still being typed is kept with the rest, as Send would take it
  const close = () => {
    const now = liveDraft();
    if (now?.id === d.id)
      editCompose({ ...now, to: addRecipients(now.to, [typed.to]), cc: addRecipients(now.cc, [typed.cc]), bcc: addRecipients(now.bcc ?? "", [typed.bcc]) });
    putAway();
  };
  // sent: the panel stays a moment as it animates away, and a second click (a double-click) mustn't send it again
  const sent = useRef(false);
  const trySend = () => {
    if (!from || sent.current || !present || liveDraft()?.id !== d.id) return;
    const l = lines();
    up(l);
    setTyped({ to: "", cc: "", bcc: "" });
    // anything to fix first stops a send that was waiting on files, so Send works again once it's fixed
    const stop = (why: string, field?: Line) => {
      setWaiting(false);
      setProblem(why);
      if (field) {
        setDetails(true);
        requestAnimationFrame(() => fields[field].current?.focus());
      }
    };
    const all = (["to", "cc", "bcc"] as const).map((k) => [k, recipients(l[k])] as const);
    const bad = all.flatMap(([k, rs]) => rs.filter((r) => !r.valid).map((r) => [k, r.raw] as const));
    if (bad.length) return stop(notAddresses(bad.map(([, r]) => r)), bad[0][0]);
    if (!all.some(([, rs]) => rs.length)) return stop("Add someone to send it to.", "to");
    const failed = files.find((f) => f.kind === "upload" && f.error);
    if (failed) return stop(`${failed.filename} didn't attach. Remove it, or drop it in again.`);
    // files still uploading: it goes as soon as they're in
    if (pending) return setWaiting(true);
    if (!d.subject.trim() && !confirm("Send this without a subject?")) return setWaiting(false);
    setWaiting(false);
    sent.current = true;
    // the account it goes from comes back with it (Undo, a refused send), whatever the sidebar shows by then
    const draft = { ...liveDraft()!, ...l, accountId: from.id };
    sending(draft);
    void sendDraft(draft, draftInput(draft, from.id), from.email, qc);
  };
  // the files it waited on are in (or one failed): go on
  useEffect(() => {
    if (waiting && !pending) trySend();
  }, [waiting, pending]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- formatting ----------
  const format = (f: Format) => editor.current?.format(f);
  const openLink = () => {
    const at = editor.current?.linkAt();
    if (at) setLink({ href: at.href.replace(/^mailto:/, ""), restore: at.restore, editing: !!at.href });
  };
  const applyLink = (href: string) => {
    if (!link) return;
    editor.current?.setLink(href ? linkHref(href) : "", link.restore);
    setLink(null);
  };

  const findTime = () => {
    if (!from || min || link || waiting || offering || !editor.current) return;
    bookmark.current = editor.current.bookmark();
    setOffering(true);
  };
  const finishTime = (text?: string) => {
    setOffering(false);
    // Let the modal release its focus trap before restoring the original selection.
    const restore = bookmark.current;
    bookmark.current = null;
    requestAnimationFrame(() => { if (liveDraft()?.id === d.id) restore?.(text); });
  };
  const showLine = (k: "cc" | "bcc") => {
    setDetails(true);
    setShown((s) => ({ ...s, [k]: true }));
    requestAnimationFrame(() => fields[k].current?.focus());
  };

  const onKey = (e: React.KeyboardEvent) => {
    // keys in a menu it opened (From) reach here through the portal: Esc there closes the menu, not the draft
    if (!panel.current?.contains(e.target as Node)) return;
    const mod = e.metaKey || e.ctrlKey;
    if (offering || e.nativeEvent.isComposing) return;
    if (mod && (e.key === ";" || e.code === "Semicolon")) {
      e.preventDefault();
      findTime();
    } else if (mod && e.key === "Enter") {
      e.preventDefault();
      if (!min && !e.repeat) trySend();
    } else if (mod && e.shiftKey && e.key.toLowerCase() === "c") {
      e.preventDefault();
      showLine("cc");
    } else if (mod && e.shiftKey && e.key.toLowerCase() === "b") {
      e.preventDefault();
      showLine("bcc");
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (link) {
        setLink(null);
        link.restore();
      } else close();
    }
  };

  const changeFrom = (id: string) => {
    const next = accounts.find((a) => a.id === id);
    if (!next || next.id === from?.id) return;
    const untouched = !isDirty(useStore.getState().compose);
    // its signature replaces the one there, unless you've changed that one
    if (signature.current !== null && editor.current?.swapSignature(signature.current, next.signature ?? "")) signature.current = next.signature ?? "";
    // the new signature isn't an edit: a draft with nothing written still has nothing to keep
    up((x) => (untouched ? { accountId: id, base: draftFields({ ...x, accountId: id }) } : { accountId: id }));
  };

  const compact = docked && !details && !!d.to && !!from;
  // Never substitute a contact from another account, or mask an edited recipient.
  const { data: conversation } = useThread(docked && d.quote ? selected : null);
  const quoted = conversation?.messages.find((m) => m.id === d.quote);
  const people = useMemo(() => {
    const source = quoted ? [{ email: quoted.from_email, name: quoted.from_name }, ...quoted.to, ...quoted.cc] : [];
    const names = new Map(source.map((p) => [p.email.toLowerCase(), p.name]));
    return [...recipients(d.to), ...recipients(d.cc)].map((r) =>
      r.valid ? names.get(r.email.toLowerCase()) || r.email : r.raw);
  }, [d.to, d.cc, quoted]);
  const blindCount = recipients(d.bcc ?? "").length;
  const copiedAt = recipients(d.to).length;
  const summary = (short: boolean) => people.slice(0, 3).map((name, index) =>
    `${index === copiedAt ? "cc " : ""}${short ? name.split(" ")[0] : name}`).join(", ");
  const addresses = `To: ${d.to}${d.cc ? ` · Cc: ${d.cc}` : ""}`;
  // When the newest mail was mine, Reply quotes the last incoming message. Make
  // that distinction visible even if the earlier message is folded in the reader.
  const earlier = quoted && conversation?.messages.findLast((m) => !m.labels.includes("DRAFT")) !== quoted;
  const quoteLabel = showQuoted ? "Hide quoted text" : earlier
    ? `Show ${quoted.from_name || quoted.from_email}’s message · ${longDate(quoted.internal_date)}`
    : "Show quoted text";
  const title = d.mode === "reply" ? "Reply" : d.mode === "forward" ? "Forward" : "New message";
  const field = (k: Line, label: string, extra?: React.ReactNode) => (
    <RecipientField
      ref={fields[k]}
      label={label}
      value={k === "bcc" ? (d.bcc ?? "") : d[k]}
      onChange={(v) => {
        setProblem(null);
        up({ [k]: v });
      }}
      typed={typed[k]}
      onTyped={(v) => setTyped((t) => ({ ...t, [k]: v }))}
      contacts={contacts}
      taken={taken}
      placeholder={k === "to" ? "Name or address" : undefined}
    >
      {extra}
    </RecipientField>
  );

  return (
    <motion.div
      ref={panel}
      // An exiting reply must never overlap a new set of recipients or act on their draft.
      inert={!present}
      style={!present && hasComposer ? { display: "none" } : undefined}
      role="dialog"
      aria-label={min ? `${title} (minimized)` : title}
      initial={docked ? { opacity: 0 } : { opacity: 0, y: 24, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={docked ? { opacity: 0 } : { opacity: 0, y: 16, scale: 0.98 }}
      transition={docked ? { duration: 0.12 } : { type: "spring", duration: 0.28, bounce: 0.12 }}
      onKeyDown={onKey}
      {...dragProps}
      className={cn(
        "@container flex flex-col overflow-hidden bg-popover text-[13px]",
        docked ? cn("reply-dock", !compact && "reply-expanded") : [
          "fixed right-6 bottom-6 z-40 rounded-lg border",
          !min && "transition-[width,height] duration-200 ease-(--ease-snap)",
          "shadow-[0_1px_2px_rgb(0_0_0/0.04),0_16px_48px_-16px_rgb(0_0_0/0.22)] dark:shadow-[0_16px_48px_-12px_rgb(0_0_0/0.6)]",
          min ? "h-10 w-[320px]" : big ? "h-[min(780px,calc(100vh-48px))] w-[min(900px,calc(100vw-48px))]" : "h-[min(600px,calc(100vh-48px))] w-[min(600px,calc(100vw-48px))]",
        ],
      )}
    >
      <div className={cn("flex h-10 shrink-0 items-center gap-0.5 pr-2 pl-4", !min && !docked && "border-b")}>
        {min ? (
          <button onClick={() => minimize(false)} className="flex min-w-0 flex-1 items-baseline gap-2 self-stretch text-left outline-none" title="Show the draft">
            <span className="shrink-0 font-medium">{title}</span>
            <span className="truncate text-[12px] text-muted-foreground">{d.subject || d.to}</span>
          </button>
        ) : docked ? (
          <button type="button" className="mr-auto flex min-w-0 items-center gap-1.5 text-muted-foreground hover:text-foreground"
            aria-expanded={!compact} title={compact ? `${addresses} · Edit recipients` : "Hide recipients"}
            onClick={() => setDetails(compact)}>
            {compact ? <>
              <span className={cn("flex min-w-0 items-center gap-1.5", people.length > 1 && "@max-[560px]:hidden")}>
                <span className="shrink-0">{d.cc ? "Reply all to" : "Reply to"}</span>
                <span className="truncate font-medium text-foreground">
                  <span className={people.length > 1 ? "@max-[680px]:hidden" : undefined}>{summary(false)}</span>
                  {people.length > 1 && <span className="@[680px]:hidden">{summary(true)}</span>}
                </span>
                {people.length > 3 && <span className="shrink-0">+{people.length - 3}</span>}
              </span>
              {people.length > 1 && <span className="shrink-0 font-medium text-foreground @[560px]:hidden">{people.length} recipients</span>}
              <span className="sr-only"> ({addresses})</span>
              {blindCount > 0 && <span className="shrink-0">Bcc {blindCount}</span>}
            </> : <span className="shrink-0 font-medium text-foreground">Recipients</span>}
            <span className="shrink-0">from</span>
            <span className="max-w-1/2 truncate" title={from?.email}>{from?.email || "No account"}</span>
            {compact ? <ChevronDownIcon className="size-3.5 shrink-0" /> : <ChevronUpIcon className="size-3.5 shrink-0" />}
          </button>
        ) : (
          <>
            <span className="truncate font-medium">{d.subject.trim() || title}</span>
            <div className="flex-1" />
          </>
        )}
        {!min && <div className="w-20 shrink-0 text-right"><SaveStatus id={d.id} /></div>}
        <IconButton label={min ? "Show the draft" : "Minimize"}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (!min) bookmark.current = editor.current?.bookmark() ?? null;
            minimize(!min);
          }}>
          {min ? <ChevronUpIcon className="!size-3.5" /> : <MinusIcon className="!size-3.5" />}
        </IconButton>
        {!min && (
          <IconButton label={big ? "Restore size" : "Maximize"} onClick={() => setBig((b) => !b)}>
            {big ? <Minimize2Icon className="!size-3.5" /> : <Maximize2Icon className="!size-3.5" />}
          </IconButton>
        )}
        <Tooltip label="Close, keeping it in Drafts" kbd="Esc">
          <Button size="icon-sm" variant="ghost" aria-label="Close" onClick={close}>
            <XIcon />
          </Button>
        </Tooltip>
      </div>

      <div className={cn("shrink-0", docked ? "reply-recipients" : "divide-y border-b", (min || compact) && "hidden")}>
        {!docked && (accounts.length > 1 || !from) && (
          <div className="flex h-9 items-center gap-3 px-4">
            <span className="w-12 shrink-0 text-muted-foreground">From</span>
            <DropdownMenu>
              <DropdownMenuTrigger
                disabled={fromLocked}
                title={fromLocked ? (d.mode === "forward" ? "A forward goes from the account the message is in" : "A reply goes from the account the conversation is in") : undefined}
                className="-mx-1.5 flex h-6 items-center gap-1.5 rounded-[5px] px-1.5 outline-none hover:bg-accent focus-visible:bg-accent disabled:hover:bg-transparent"
              >
                {from && <span className="size-1.5 rounded-full" style={{ background: from.color }} />}
                {from?.name && <span>{from.name}</span>}
                <span className={cn(from?.name && "text-muted-foreground")}>{from?.email ?? "No account"}</span>
                {fromLocked ? <LockIcon className="size-3 text-muted-foreground/60" /> : <ChevronDownIcon className="size-3 text-muted-foreground" />}
              </DropdownMenuTrigger>
              {!fromLocked && (
                <DropdownMenuContent align="start">
                  <DropdownMenuLabel>Send from</DropdownMenuLabel>
                  {accounts.map((a) => (
                    <DropdownMenuItem key={a.id} onSelect={() => changeFrom(a.id)}>
                      <span className="size-1.5 rounded-full" style={{ background: a.color }} />
                      {a.email}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              )}
            </DropdownMenu>
          </div>
        )}
        {field(
          "to",
          "To",
          (!shown.cc || !shown.bcc) && (
            <>
              {!shown.cc && <LineToggle onClick={() => showLine("cc")} keys={keys("C", true)}>Cc</LineToggle>}
              {!shown.bcc && <LineToggle onClick={() => showLine("bcc")} keys={keys("B", true)}>Bcc</LineToggle>}
            </>
          ),
        )}
        {shown.cc && field("cc", "Cc")}
        {shown.bcc && field("bcc", "Bcc")}
        {!docked && (
          <label className="flex h-9 items-center gap-3 px-4">
            <span className="w-12 shrink-0 text-muted-foreground">Subject</span>
            <input value={d.subject} onChange={(e) => up({ subject: e.target.value })} className="min-w-0 flex-1 bg-transparent font-medium outline-none" />
          </label>
        )}
      </div>

      {problem && !min && (
        <div role="alert" className="shrink-0 border-b bg-destructive/8 px-4 py-2 text-[12px] text-destructive">
          {problem}
        </div>
      )}

      <div className={cn("scroll-thin relative min-h-0 flex-1 overflow-y-auto", min && "hidden")}>
        {d.note && <div className="mx-4 mt-3 text-[12px] text-muted-foreground">{d.note}</div>}
        <Editor
          ref={editor}
          initialHtml={initialHtml}
          // typing in a draft from Gmail: from then on it's the editor's body that's saved and sent
          onChange={(html, text, typed) => up(typed ? { html, text, original: undefined } : { html, text })}
          onFiles={addFiles}
          onFormats={setFormats}
          onLinkKey={openLink}
          placeholder={d.mode === "forward" ? "Add a note…" : "Write something…"}
        />
        {d.quoted && (
          <div className="px-4 pb-1">
            <button
              onClick={() => setShowQuoted((v) => !v)}
              title={quoteLabel}
              aria-label={quoteLabel}
              aria-expanded={showQuoted}
              className="h-5 max-w-full truncate text-[12px] text-muted-foreground hover:text-foreground hover:underline"
            >
              {quoteLabel}
            </button>
            {showQuoted && <Quoted text={d.quoted} />}
          </div>
        )}
        {d.forwarded && <Forwarded m={d.forwarded} />}
        {files.length > 0 && (
          <ul aria-label="Attachments" className="flex flex-wrap gap-1.5 px-4 pb-4">
            {files.map((f) => (
              <FileChip key={f.key} f={f} onRemove={() => removeFile(f.key)} />
            ))}
          </ul>
        )}
      </div>

      {link && !min && (
        <LinkBox
          initial={link.href}
          editing={link.editing}
          onApply={applyLink}
          onCancel={() => {
            setLink(null);
            link.restore();
          }}
        />
      )}

      {/* A keyboard-opened preview doesn't fire pointerleave. Retire the old toolbar's
          portal tooltips with it, without remounting the editor or its selection. */}
      <div key={offering ? "preview" : "tools"} className={cn("compose-actions flex min-h-12 shrink-0 flex-wrap items-center gap-0.5 px-2.5", !docked && "border-t", min && "hidden")}>
        <Tooltip label="Send" kbd={keys("↵")} side="top">
          <Button onClick={trySend} disabled={!from || waiting} className="mr-1.5 px-4">
            {waiting ? <><Loader2Icon className="animate-spin" /> Attaching…</> : "Send"}
          </Button>
        </Tooltip>
        <Tooltip label="Find time" kbd={keys(";")} side="top">
          <Button variant="ghost" size="sm" disabled={!from || waiting || !!link} onMouseDown={(e) => e.preventDefault()}
            onClick={findTime} aria-haspopup="dialog" className="mr-2 h-8 gap-2 text-[13px] text-foreground @[560px]:mr-5">
            <CalendarDaysIcon /> Find time
          </Button>
        </Tooltip>
        <div className="flex-1" />
        <Tool label="Bold" keys={keys("B")} active={formats.bold} onClick={() => format("bold")}>
          <BoldIcon />
        </Tool>
        <Tool label="Italic" keys={keys("I")} active={formats.italic} onClick={() => format("italic")}>
          <ItalicIcon />
        </Tool>
        <Tool label="Link" keys={keys("K")} active={formats.link || !!link} onClick={openLink}>
          <LinkIcon />
        </Tool>
        <Tool label="Bulleted list" keys={keys("8", true)} active={formats.insertUnorderedList} onClick={() => format("insertUnorderedList")}>
          <ListIcon />
        </Tool>
        <Tool label="Numbered list" keys={keys("7", true)} active={formats.insertOrderedList} onClick={() => format("insertOrderedList")}>
          <ListOrderedIcon />
        </Tool>
        <span className="mx-1 h-4 w-px bg-border" />
        <Tool label="Attach files" onClick={() => fileInput.current?.click()}>
          <PaperclipIcon />
        </Tool>
        <input
          ref={fileInput}
          type="file"
          multiple
          hidden
          aria-label="Attach files"
          onChange={(e) => {
            addFiles([...(e.target.files ?? [])]);
            e.target.value = "";
          }}
        />
        <div className="flex-1" />
        <Tool label="Discard" onClick={discard}>
          <Trash2Icon />
        </Tool>
      </div>

      {offering && from && (
        <OfferTime sender={from.id} subject={d.subject} text={quoted?.text ?? ""} docked={docked} finish={finishTime}
          openCalendar={() => {
            // Keep the existing editor and its bookmark. Calendar, not the picker,
            // owns the explicit consent action; no OAuth redirect on this click.
            setOffering(false);
            minimize(true);
            useStore.getState().setView("calendar");
          }} />
      )}
      <AnimatePresence>
        {dragging && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.12 }}
            className="pointer-events-none absolute inset-1.5 z-30 grid place-items-center rounded-md border border-dashed border-foreground/25 bg-popover/90 backdrop-blur-[2px]"
          >
            <div className="flex flex-col items-center gap-2 text-muted-foreground">
              <PaperclipIcon className="size-5" />
              <span className="text-[13px] font-medium text-foreground">Drop files to attach</span>
              <span className="text-[12px]">Up to 25 MB in all</span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

/** How keeping it in Drafts is going, quietly: nothing until it's first saved. */
function SaveStatus({ id }: { id: string }) {
  const s = useSaveState(id);
  if (!s) return null;
  const [label, title, bad] =
    s.state === "saving" ? ["Saving…", undefined, false]
    : s.state === "failed" ? ["Not saved", `Tern couldn't keep it: ${s.error}. It tries again as you type.`, true]
    : s.state === "gone" ? ["Not in Drafts", "It was sent or deleted elsewhere. Esc keeps what's here in Drafts, as a new draft.", true]
    : s.gmail ? ["Saved in Tern", `Gmail doesn't have it yet: ${s.gmail}. Tern tries again later; it's safe here meanwhile.`, false]
    : ["Saved", "Kept in Drafts, in Gmail too", false];
  return (
    <span role="status" title={title} className={cn("mr-1.5 text-[11.5px] tabular-nums", bad ? "text-destructive" : "text-muted-foreground/80")}>
      {label}
    </span>
  );
}

const notAddresses = (bad: string[]) => `${bad.map((b) => `“${b}”`).join(", ")} ${bad.length > 1 ? "aren't email addresses" : "isn't an email address"}.`;

function LineToggle({ onClick, keys, children }: { onClick: () => void; keys: string; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} title={`Add ${children} (${keys})`} className="rounded-[4px] px-1.5 text-[12px] text-muted-foreground hover:bg-accent hover:text-foreground">
      {children}
    </button>
  );
}

function Tool({ label, keys, active, onClick, children }: { label: string; keys?: string; active?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <Tooltip label={label} kbd={keys} side="top">
      <button
        type="button"
        aria-label={label}
        aria-pressed={active === undefined ? undefined : active}
        // the text keeps its selection: the button acts on it
        onMouseDown={(e) => e.preventDefault()}
        onClick={onClick}
        className={cn(
          "grid size-7 place-items-center rounded-[5px] text-muted-foreground outline-none transition-colors duration-100 hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 [&_svg]:size-[15px]",
          active && "bg-accent text-foreground",
        )}
      >
        {children}
      </button>
    </Tooltip>
  );
}

function LinkBox({ initial, editing, onApply, onCancel }: { initial: string; editing: boolean; onApply: (href: string) => void; onCancel: () => void }) {
  const [v, setV] = useState(initial);
  return (
    <div className="absolute bottom-[52px] left-2.5 z-20 flex h-9 w-[340px] items-center gap-1 rounded-md border bg-popover pr-1 pl-2.5 shadow-[0_6px_24px_-6px_rgb(0_0_0/0.18)]">
      <LinkIcon className="size-3.5 shrink-0 text-muted-foreground" />
      <input
        autoFocus
        value={v}
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            onApply(v);
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            onCancel();
          }
        }}
        aria-label="Link address"
        placeholder="Paste or type a link"
        className="min-w-0 flex-1 bg-transparent px-1 outline-none placeholder:text-muted-foreground/70"
      />
      {editing && (
        <button type="button" onClick={() => onApply("")} className="h-7 rounded-[5px] px-2 text-[12px] text-muted-foreground hover:bg-accent hover:text-foreground">
          Remove
        </button>
      )}
      <button type="button" onClick={() => onApply(v)} disabled={!v.trim()} className="h-7 rounded-[5px] px-2 text-[12px] font-medium hover:bg-accent disabled:opacity-40">
        {editing ? "Update" : "Add"}
      </button>
    </div>
  );
}

/** The message a reply quotes, as it will go under yours. */
function Quoted({ text }: { text: string }) {
  const [head, ...rest] = text.trim().split("\n");
  return (
    <div className="mt-2.5 text-[12.5px] leading-relaxed text-muted-foreground">
      <div>{head}</div>
      <div className="mt-1 border-l pl-3 whitespace-pre-wrap">{rest.join("\n").trim()}</div>
    </div>
  );
}

/** The message a forward carries, under your note: who sent it when, and (opened) what it says. */
function Forwarded({ m }: { m: NonNullable<ComposeDraft["forwarded"]> }) {
  const [open, setOpen] = useState(false);
  const long = m.text.length > 400 || m.text.split("\n").length > 8;
  return (
    <div className="mx-4 mb-4 border-l pl-3 text-[12.5px] leading-relaxed">
      <div className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">Forwarded message</div>
      <div className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 text-muted-foreground">
        <span>From</span>
        <span className="truncate text-foreground">{m.from}</span>
        <span>Date</span>
        <span>{m.date}</span>
        <span>Subject</span>
        <span className="truncate">{m.subject}</span>
      </div>
      {m.text.trim() && (
        <div className={cn("relative mt-2 whitespace-pre-wrap text-muted-foreground", !open && long && "max-h-[7.5em] overflow-hidden")}>
          {m.text.trim()}
          {!open && long && <div className="absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-popover" />}
        </div>
      )}
      {long && (
        <button type="button" onClick={() => setOpen((o) => !o)} className="mt-1 text-[12px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
          {open ? "Show less" : "Show all"}
        </button>
      )}
    </div>
  );
}

function FileChip({ f, onRemove }: { f: DraftFile; onRemove: () => void }) {
  const uploading = f.kind === "upload" && !f.upload && !f.error;
  const failed = f.kind === "upload" && !!f.error;
  return (
    <li
      title={failed ? f.error : `${f.filename}, ${bytes(f.size)}`}
      className={cn(
        "relative flex h-8 max-w-[260px] items-center gap-2 overflow-hidden rounded-md border pr-1 pl-2.5",
        failed && "border-destructive/40 bg-destructive/8 text-destructive",
      )}
    >
      <FileIcon className={cn("size-3.5 shrink-0", failed ? "text-destructive" : "text-muted-foreground")} />
      <span className="truncate text-[12.5px]">{f.filename}</span>
      <span className={cn("shrink-0 text-[11.5px] tabular-nums", failed ? "text-destructive/80" : "text-muted-foreground")}>
        {failed ? "Failed" : uploading ? `${Math.round((f.progress ?? 0) * 100)}%` : bytes(f.size)}
      </span>
      <Tooltip label={`Remove ${f.filename}`}>
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${f.filename}`}
          className="grid size-6 shrink-0 place-items-center rounded-[4px] text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <XIcon className="size-3.5" />
        </button>
      </Tooltip>
      {uploading && (
        <span className="absolute inset-x-0 bottom-0 h-px bg-border">
          <span className="block h-full bg-foreground/60 transition-[width] duration-150" style={{ width: `${(f.progress ?? 0) * 100}%` }} />
        </span>
      )}
    </li>
  );
}
