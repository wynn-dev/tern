import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArchiveIcon, ArrowLeftIcon, CheckCircle2Icon, ChevronDownIcon, ChevronRightIcon, DownloadIcon, ForwardIcon, InboxIcon, Loader2Icon, MailIcon, MailOpenIcon,
  MoreHorizontalIcon, OctagonAlertIcon, PaperclipIcon, PencilIcon, ReplyAllIcon, ReplyIcon, SparklesIcon, StarIcon, Trash2Icon, Undo2Icon,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { DropdownMenu as Menu } from "radix-ui";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { markRead, readKey, useAccounts, useActions, useThread } from "@/hooks/data";
import { api, threadKey, type Message, type Thread } from "@/lib/api";
import { discardFromDrafts, openFromDrafts } from "@/lib/drafts";
import { addressLabel, bytes, displayName, longDate, shortDate } from "@/lib/format";
import { type ComposeDraft, useStore } from "@/lib/store";
import { composedText, textToHtml } from "../../server/mime";
import { cn } from "@/lib/utils";
import { toast } from "@/lib/toast";
import { CategoryChip } from "./bits";
import { EmailFrame } from "./email-frame";
import { InviteCards } from "./invite-card";
import { useInboxZero, ZeroPane } from "./inbox-zero";
import { LoadError } from "./load-error";
import { Button } from "./ui/button";
import { IconButton } from "./ui/icon-button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "./ui/dropdown-menu";
import { Tooltip } from "./ui/tooltip";

export function Reader() {
  const selected = useStore((s) => s.selected);
  const { data, isLoading, error, isFetching, refetch } = useThread(selected);
  const { zero } = useInboxZero();
  return (
    <main className={cn("relative flex min-w-0 flex-1 flex-col bg-background", !selected && !zero && "empty-reader")}>
      {/* The selection already changed. No outgoing reader over cached mail, even for one frame. */}
      {!selected ? (
        <div className="flex flex-1 items-center justify-center">
          {zero ? <ZeroPane /> : <NothingOpen />}
        </div>
      ) : error && !data ? (
        <LoadError title="Couldn't open this conversation" error={error} retrying={isFetching} onRetry={() => void refetch()} className="flex-1" />
      ) : isLoading || !data ? (
        <div className="flex-1" />
      ) : (
        <div key={selected} className="flex min-h-0 flex-1 flex-col">
          <ThreadView thread={data.thread} messages={data.messages} />
        </div>
      )}
    </main>
  );
}

function NothingOpen() {
  return (
    <div className="flex flex-col items-center gap-3 text-center text-muted-foreground">
      <MailIcon className="size-8 opacity-25" strokeWidth={1.5} />
      <div className="text-[13px]">Pick a conversation</div>
      <div className="flex items-center gap-1.5 text-[12px]">
        <kbd>J</kbd> <kbd>K</kbd> to move, <kbd>⌘K</kbd> for everything else
      </div>
    </div>
  );
}

const readingPlaces = new WeakMap<ComposeDraft, { expanded: Set<string>; historyOpen: boolean; top: number; end: boolean }>();

function ThreadView({ thread, messages }: { thread: Thread; messages: Message[] }) {
  const act = useActions();
  const { openCompose, select, compose, composeMinimized } = useStore();
  const replying = compose?.mode === "reply" && compose.accountId === thread.account_id && compose.threadId === thread.thread_id;
  // Opening the reply or its address fields shortens a long reader. Keep the end
  // in view unless the user has scrolled back to consult an earlier message.
  const reader = useRef<HTMLDivElement>(null);
  const [place] = useState(() => replying ? readingPlaces.get(compose) : undefined);
  const atEnd = useRef(place?.end ?? true);
  useLayoutEffect(() => {
    if (place && reader.current) reader.current.scrollTop = place.top;
  }, [place]);
  useLayoutEffect(() => {
    const el = reader.current;
    if (!el || !replying || composeMinimized) return;
    const followEnd = () => {
      if (atEnd.current) el.scrollTop = el.scrollHeight;
    };
    followEnd();
    const observer = new ResizeObserver(followEnd);
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, [replying, composeMinimized]);
  // Only fold away this editor’s own synced copy, not another draft on the thread.
  const visible = messages.filter((m) => !replying || !isDraft(m) || m.draft_id !== compose.id);
  const { data } = useAccounts();
  const account = data?.accounts.find((a) => a.id === thread.account_id);
  const [expanded, setExpanded] = useState(() => place?.expanded ?? initialExpanded(visible));
  // Skip the wall of one-line headers in a long conversation, never a draft or an unread message.
  const [historyOpen, setHistoryOpen] = useState(place?.historyOpen ?? false);
  useLayoutEffect(() => {
    const element = reader.current;
    if (!replying || !element) return;
    return () => {
      readingPlaces.set(compose, { expanded, historyOpen, top: element.scrollTop, end: atEnd.current });
    };
  }, [replying, compose, expanded, historyOpen]);
  const firstShown = visible.findIndex((m) => expanded.has(m.id) || isDraft(m) || m.labels.includes("UNREAD"));
  const history = historyOpen ? 0 : Math.max(0, Math.min(visible.length - 4, firstShown));

  // selecting it already marked it read (useReadOnOpen); this marks one opened from the URL, and new mail arriving in
  // the open one, and not every unread change, so "Mark unread" sticks
  useEffect(() => markRead(act, thread), [readKey(thread)]); // eslint-disable-line react-hooks/exhaustive-deps

  const qc = useQueryClient();
  const { data: ai } = useQuery({ queryKey: ["ai-status"], queryFn: api.aiStatus });
  // any AI call can change the status (a sign-in that lapsed, a rate limit): refresh the dot now, not at the next poll
  const summary = useMutation({
    mutationFn: () => api.summarize(thread.account_id, thread.thread_id),
    onSettled: () => qc.invalidateQueries({ queryKey: ["ai-status"] }),
  });
  useEffect(() => summary.reset(), [thread.thread_id]); // eslint-disable-line react-hooks/exhaustive-deps
  // turning AI off hides Summarize, so don't leave its last error behind
  useEffect(() => {
    if (!ai?.enabled && summary.isError) summary.reset();
  }, [ai?.enabled, summary.isError]); // eslint-disable-line react-hooks/exhaustive-deps

  const real = sentMessages(messages);
  const last = real.at(-1);
  const target = account && replyTarget(real, account.email, replying ? compose.quote : undefined);
  const reply = (message: Message, all: boolean) => openCompose(replyDraft(thread, [message], account?.email, all));
  const replyLabel = target ? replyToLabel(target, account?.email) : "Reply";
  const menuReply = useRef<{ id: string; all: boolean } | null>(null);

  return (
    <>
      <header className="flex h-14 shrink-0 items-center gap-0.5 px-5">
        <IconButton label="Close" kbd="Esc" onClick={() => select(null)}>
          <ArrowLeftIcon />
        </IconButton>
        <div className="mx-1 h-4 w-px bg-border" />
        {thread.in_inbox ? (
          <IconButton label="Archive" kbd="E" onClick={() => act([thread], "archive")}>
            <ArchiveIcon />
          </IconButton>
        ) : (
          <IconButton label="Move to inbox" kbd="⇧E" onClick={() => act([thread], "inbox")}>
            <InboxIcon />
          </IconButton>
        )}
        {thread.in_trash ? (
          <IconButton label="Restore" kbd="#" onClick={() => act([thread], "untrash")}>
            <Undo2Icon />
          </IconButton>
        ) : (
          <IconButton label="Trash" kbd="#" onClick={() => act([thread], "trash")}>
            <Trash2Icon />
          </IconButton>
        )}
        <IconButton label={thread.starred ? "Unstar" : "Star"} kbd="S" onClick={() => act([thread], thread.starred ? "unstar" : "star")}>
          <StarIcon className={cn(thread.starred && "fill-amber-400 text-amber-400")} />
        </IconButton>
        <IconButton label={thread.unread ? "Mark read" : "Mark unread"} kbd="U" onClick={() => act([thread], thread.unread ? "read" : "unread")}>
          {thread.unread ? <MailOpenIcon /> : <MailIcon />}
        </IconButton>
        <DropdownMenu>
          <Tooltip label="More">
            <DropdownMenuTrigger asChild>
              <Button size="icon-sm" variant="ghost" aria-label="More">
                <MoreHorizontalIcon />
              </Button>
            </DropdownMenuTrigger>
          </Tooltip>
          <DropdownMenuContent align="start" onCloseAutoFocus={(e) => {
            // Let the menu release focus before the editor takes it. Never change
            // to a different source if mail refreshed while the menu was open.
            const pending = menuReply.current;
            menuReply.current = null;
            if (!pending || useStore.getState().selected !== threadKey(thread)) return;
            const source = replyTarget(real, account?.email, pending.id);
            if (!source) return;
            e.preventDefault();
            reply(source, pending.all);
          }}>
            {account && real.length > 1 && <>
              <ReplyMenu messages={real} me={account?.email} onPick={(id, all) => { menuReply.current = { id, all }; }} />
              <DropdownMenuSeparator />
            </>}
            <DropdownMenuItem onSelect={() => act([thread], thread.in_spam ? "notspam" : "spam")}>
              <OctagonAlertIcon /> {thread.in_spam ? "Not spam" : "Report spam"}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => { setHistoryOpen(true); setExpanded(new Set(messages.map((m) => m.id))); }}>Expand all</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <div className="flex-1" />
        {account && (
          <span className="flex min-w-0 items-center gap-1.5 truncate text-[12px] text-muted-foreground">
            <span className="size-1.5 rounded-full" style={{ background: account.color }} />
            {account.email}
          </span>
        )}
      </header>

      <div ref={reader} className="scroll-thin flex-1 overflow-y-auto" onScroll={({ currentTarget: el }) => {
        atEnd.current = el.scrollHeight - el.clientHeight - el.scrollTop <= 2;
      }}>
        <div className="letter pt-6 pb-10">
          <div className="mb-4 flex items-start gap-3">
            <h2 className="flex-1 text-[25px] leading-tight font-semibold tracking-tight text-balance [overflow-wrap:anywhere]">{thread.subject || "(no subject)"}</h2>
          </div>

          {ai?.enabled && <AiCard thread={thread} summary={summary.data} loading={summary.isPending} error={summary.error?.message} onSummarize={() => summary.mutate()} />}

          <div className="mt-3 empty:hidden">
            <InviteCards thread={thread} />
          </div>

          <div className="mt-5 space-y-1">
            {history > 0 && (
              <button onClick={() => setHistoryOpen(true)} className="flex w-full items-center gap-3 py-3 text-[13px] text-muted-foreground hover:text-foreground">
                <ChevronDownIcon className="size-3.5" /> Show {history} earlier {history === 1 ? "message" : "messages"}
              </button>
            )}
            {visible.slice(history).map((m) => (
              <MessageCard
                key={m.id}
                m={m}
                me={account?.email}
                // a draft that was the whole conversation leaves nothing to show once it's deleted
                onDiscarded={messages.length === 1 ? () => select(null) : undefined}
                open={expanded.has(m.id) || m === visible.at(-1)}
                latest={m === visible.at(-1)}
                onToggle={() =>
                  setExpanded((s) => {
                    const n = new Set(s);
                    n.has(m.id) ? n.delete(m.id) : n.add(m.id);
                    return n;
                  })
                }
              />
            ))}
          </div>

          {last && (!replying || composeMinimized) && <div className="ml-[14px] flex flex-wrap items-center gap-2">
            {target && <Tooltip label={replyLabel} kbd="R">
              <Button variant="ghost" className="max-w-full" onClick={() => reply(target, false)}>
                <ReplyIcon /> <span className="truncate">{replyLabel}</span>
              </Button>
            </Tooltip>}
            {target && replyRecipients(target, account?.email, true).cc && (
              <Tooltip label={`Reply all · ${target.from_name || target.from_email}`} kbd="A">
                <Button variant="ghost" onClick={() => reply(target, true)}>
                  <ReplyAllIcon /> Reply all
                </Button>
              </Tooltip>
            )}
            <Tooltip label="Forward" kbd="F">
              <Button variant="ghost" onClick={() => openCompose(forwardDraft(thread, last))}>
                <ForwardIcon /> Forward
              </Button>
            </Tooltip>
            {ai?.enabled && <AiDraftButton thread={thread} messages={real} me={account?.email} />}
          </div>}
        </div>
      </div>
    </>
  );
}

/** Explicit source overrides live in the existing More menu, not two extra tab stops per message. */
function ReplyMenu({ messages, me, onPick }: { messages: Message[]; me?: string; onPick: (id: string, all: boolean) => void }) {
  const newestFirst = [...messages].reverse();
  return <>{[false, true].map((all) => (
    <Menu.Sub key={String(all)}>
      <Menu.SubTrigger className="flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-[13px] outline-none data-[highlighted]:bg-accent data-[state=open]:bg-accent">
        {all ? <ReplyAllIcon className="size-4" /> : <ReplyIcon className="size-4" />}
        {all ? "Reply all to a message…" : "Reply to a message…"}
        <ChevronRightIcon className="ml-auto size-3.5 text-muted-foreground" />
      </Menu.SubTrigger>
      <Menu.Portal>
        <Menu.SubContent sideOffset={4} collisionPadding={12} className="scroll-thin z-50 max-h-[min(60vh,var(--radix-dropdown-menu-content-available-height))] w-[min(340px,46vw)] overflow-y-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg">
          {newestFirst.map((m) => (
            <DropdownMenuItem key={m.id} onSelect={() => onPick(m.id, all)} className="block">
              <span className="flex items-baseline gap-2">
                <span className="truncate font-medium">{fromMe(m, me) ? `You → ${replyRecipients(m, me, false).to}` : m.from_name || m.from_email}</span>
                <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">{longDate(m.internal_date)}</span>
              </span>
              <span className="block truncate text-[12px] text-muted-foreground">{m.snippet || m.subject}</span>
            </DropdownMenuItem>
          ))}
        </Menu.SubContent>
      </Menu.Portal>
    </Menu.Sub>
  ))}</>;
}

function initialExpanded(messages: Message[]) {
  // Let a short exchange read straight through. Keep older long or HTML messages folded.
  const recent = sentMessages(messages).slice(-3);
  return new Set(messages.filter((m) => isDraft(m) || m.labels.includes("UNREAD") || m === recent.at(-1) ||
    (recent.includes(m) && !m.html && m.text.length <= 180 && !m.attachments.length)).map((m) => m.id));
}

const isDraft = (m: Message) => m.labels.includes("DRAFT");
/** The thread's messages without its drafts: what Reply, Reply all and Forward answer. */
export const sentMessages = (messages: Message[]) => messages.filter((m) => !isDraft(m));

function AiCard({
  thread, summary, loading, error, onSummarize,
}: { thread: Thread; summary?: { summary: string; actions: string[] }; loading: boolean; error?: string; onSummarize: () => void }) {
  if (!thread.summary && !thread.category && !summary && !loading) return null;

  return (
    <motion.div
      layout
      transition={{ duration: 0.18, ease: [0.2, 0.9, 0.1, 1] }}
      className="overflow-hidden border-l-2 border-brand/50 pl-4"
    >
      <div className="flex items-center gap-2">
        {thread.category && <CategoryChip category={thread.category} />}
        {thread.priority !== null && thread.priority >= 2 && (
          <span className="text-[11px] font-medium text-muted-foreground">{thread.priority === 3 ? "Act today" : "Soon"}</span>
        )}
        <div className="flex-1" />
        {!summary && (
          <button onClick={onSummarize} disabled={loading} className="flex items-center gap-1 text-[12px] text-muted-foreground transition-colors hover:text-foreground disabled:opacity-60">
            {loading && <Loader2Icon className="size-3 animate-spin" />}
            {loading ? "Reading the thread…" : "Summarize"}
          </button>
        )}
      </div>
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={summary ? "full" : "short"} initial={{ opacity: 0, y: 3 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
          <p className="mt-1.5 text-[13.5px] leading-relaxed text-foreground/90">{summary?.summary ?? thread.summary}</p>
          {!!summary?.actions.length && (
            <ul className="mt-2 space-y-1">
              {summary.actions.map((a) => (
                <li key={a} className="flex items-start gap-2 text-[13px] text-foreground/85">
                  <CheckCircle2Icon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                  {a}
                </li>
              ))}
            </ul>
          )}
          {error && <p className="mt-1.5 text-[12px] text-destructive">{error}</p>}
        </motion.div>
      </AnimatePresence>
    </motion.div>
  );
}

function MessageCard({ m, me, open, latest, onToggle, onDiscarded }: {
  m: Message; me?: string; open: boolean; latest: boolean; onToggle: () => void; onDiscarded?: () => void;
}) {
  const from = { name: m.from_name, email: m.from_email };
  const mine = fromMe(m, me);
  const draft = isDraft(m);
  const recipients = [...m.to, ...m.cc].map((a) => (a.email === me ? "me" : addressLabel(a))).join(", ");
  const body = useMemo(() => stripQuoted(m.text), [m.text]);
  const rich = useMemo(() => m.html && m.html !== textToHtml(m.text) &&
    (/<(?!\/?(?:div|p|br)\s*\/?>)/i.test(m.html) || composedText(m.html).trim() !== m.text.trim()), [m.html, m.text]);
  const [showQuoted, setShowQuoted] = useState(false);

  return (
    <article className={cn(!open && "hover:bg-accent/40")}>
      <button disabled={latest} aria-expanded={open} onClick={onToggle} className={cn("flex w-full items-center gap-3 text-left", open ? "pt-4 pb-2" : "py-2.5")}>
        <ChevronDownIcon className={cn("size-3.5 shrink-0 text-muted-foreground", !open && "-rotate-90", latest && "invisible")} />
        <div className={cn("min-w-0 flex-1", !open && "flex items-baseline gap-3")}>
          <div className={cn("flex min-w-0 items-baseline gap-2", !open && "max-w-1/3 shrink-0")}>
            {/* in a narrow reader the address gives way first, never the name */}
            <span className={cn("max-w-full shrink-0 truncate", open ? "text-[15px] font-semibold" : "text-[13px] font-medium")}>
              {draft ? <span className="font-medium text-muted-foreground italic">Draft</span> : mine ? "You" : displayName(from)}
            </span>
            {!mine && !draft && open && <span className="truncate text-[12px] text-muted-foreground">{m.from_email}</span>}
          </div>
          <div className="truncate text-[12.5px] text-muted-foreground">{open ? (recipients ? `to ${recipients}` : "No one to send it to yet") : m.snippet}</div>
        </div>
        {m.attachments.length > 0 && <PaperclipIcon className="size-3.5 text-muted-foreground" />}
        <time title={longDate(m.internal_date)} aria-label={longDate(m.internal_date)} className="shrink-0 text-[12px] text-muted-foreground tabular-nums">
          {shortDate(m.internal_date)}
          {new Date(m.internal_date).toDateString() !== new Date().toDateString() && ` ${new Date(m.internal_date).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`}
        </time>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.18, ease: [0.2, 0.9, 0.1, 1] }}
            className="overflow-hidden"
          >
            <div className="letter-body">
              {rich ? (
                <EmailFrame html={m.html} />
              ) : (
                <div className="letter-copy text-[16px] leading-[1.65] whitespace-pre-wrap [overflow-wrap:anywhere]">
                  {(showQuoted ? m.text : body.main).split(/\r?\n\r?\n/).map((part, i) => <p key={i}>{linkify(part)}</p>)}
                  {body.quoted && (
                    <Tooltip label={showQuoted ? "Hide quoted text" : "Show quoted text"}>
                      <button
                        onClick={() => setShowQuoted((v) => !v)}
                        aria-label={showQuoted ? "Hide quoted text" : "Show quoted text"}
                        aria-expanded={showQuoted}
                        className="mt-2 flex h-5 items-center rounded bg-muted px-1.5 text-muted-foreground hover:text-foreground"
                      >
                        <MoreHorizontalIcon className="size-3.5" />
                      </button>
                    </Tooltip>
                  )}
                </div>
              )}
              {m.attachments.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {m.attachments.map((a) => (
                    <a
                      key={a.id}
                      href={`/api/attachments/${m.account_id}/${m.id}/${encodeURIComponent(a.id)}?name=${encodeURIComponent(a.filename)}&type=${encodeURIComponent(a.mimeType)}`}
                      className="group flex items-center gap-2 rounded-lg border bg-background px-3 py-2 text-[12.5px] transition-colors hover:bg-accent"
                    >
                      <PaperclipIcon className="size-3.5 text-muted-foreground" />
                      <span className="max-w-48 truncate font-medium">{a.filename}</span>
                      <span className="text-muted-foreground">{bytes(a.size)}</span>
                      <DownloadIcon className="size-3.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                    </a>
                  ))}
                </div>
              )}
              {draft && (
                <div className="mt-3.5 flex items-center gap-1.5">
                  <Button variant="outline" size="sm" onClick={() => void openFromDrafts(m.account_id, { messageId: m.id })}>
                    <PencilIcon /> Edit
                  </Button>
                  <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={async () => (await discardFromDrafts(m.account_id, { messageId: m.id })) && onDiscarded?.()}>
                    <Trash2Icon /> Delete
                  </Button>
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </article>
  );
}

function stripQuoted(text: string) {
  const lines = text.split("\n");
  const i = lines.findIndex((l, idx) => /^On .{6,}wrote:\s*$/.test(l.trim()) || (l.startsWith(">") && lines.slice(idx).every((x) => !x.trim() || x.startsWith(">"))));
  if (i <= 0) return { main: text.trim(), quoted: false };
  return { main: lines.slice(0, i).join("\n").trim(), quoted: true };
}

function linkify(text: string) {
  return text.split(/(https?:\/\/[^\s<>()]+)/g).map((part, i) =>
    i % 2 ? (
      <a key={i} href={part} target="_blank" rel="noreferrer noopener" className="text-link underline decoration-link/30 underline-offset-2 hover:decoration-link">
        {part.length > 60 ? part.slice(0, 57) + "…" : part}
      </a>
    ) : (
      part
    ),
  );
}

const reSubject = (s: string, p: "Re" | "Fwd") => (new RegExp(`^${p}:`, "i").test(s) ? s : `${p}: ${s}`);

const fromMe = (m: Message, me?: string) => m.labels.includes("SENT") || m.from_email.toLowerCase() === me?.toLowerCase();

/** A normal reply answers the last incoming message. An explicit message (or a
 * minimized draft) must never silently fall through to a different one. */
export function replyTarget(messages: Message[], me?: string, at?: string) {
  if (at) return messages.find((m) => m.id === at && !isDraft(m));
  return messages.findLast((m) => !isDraft(m) && !fromMe(m, me)) ?? messages.findLast((m) => !isDraft(m));
}

function replyRecipients(m: Message, me: string | undefined, all: boolean) {
  const seen = new Set<string>();
  const unique = (email: string) => {
    const key = email.trim().toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  };
  const mine = fromMe(m, me);
  if (me) seen.add(me.trim().toLowerCase());
  if (mine) seen.add(m.from_email.trim().toLowerCase());
  // Use only visible To/Cc. Never recover a Bcc or include a copy to yourself.
  const to = (mine ? m.to.map((a) => a.email) : [m.from_email]).filter(unique);
  const cc = all ? [...m.to, ...m.cc].map((a) => a.email).filter(unique) : [];
  return { to: to.join(", "), cc: cc.join(", ") };
}

function replyToLabel(m: Message, me?: string) {
  const { to } = replyRecipients(m, me, false);
  if (!to) return "Reply · choose recipients";
  return `Reply to ${fromMe(m, me) ? to : m.from_name || to}`;
}

export function replyDraft(thread: Thread, messages: Message[], me: string | undefined, all: boolean) {
  const last = replyTarget(messages, me)!;
  const { to, cc } = replyRecipients(last, me, all);
  // the server quotes it under the reply (quote); this is how the composer shows it
  const quoted = `On ${longDate(last.internal_date)}, ${displayName({ name: last.from_name, email: last.from_email })} wrote:\n${last.text}`;
  return {
    mode: "reply" as const, accountId: thread.account_id, threadId: thread.thread_id, to, cc,
    subject: reSubject(last.subject || thread.subject, "Re"), text: "", quote: last.id, quoted,
  };
}

/** A forward carries the message and its files; the server writes the forwarded block under your note (forward). */
export function forwardDraft(thread: Thread, m: Message) {
  return {
    mode: "forward" as const, accountId: thread.account_id, to: "", cc: "", subject: reSubject(thread.subject, "Fwd"), text: "",
    forward: m.id,
    forwarded: { from: m.from_name ? `${m.from_name} <${m.from_email}>` : m.from_email, date: longDate(m.internal_date), subject: m.subject, text: m.text },
    files: m.attachments.map((a) => ({ kind: "original" as const, key: `${m.id}/${a.id}`, message: m.id, id: a.id, filename: a.filename, size: a.size, mimeType: a.mimeType })),
  };
}

function AiDraftButton({ thread, messages, me }: { thread: Thread; messages: Message[]; me?: string }) {
  const qc = useQueryClient();
  const openCompose = useStore((s) => s.openCompose);
  const [asking, setAsking] = useState(false);
  const [instruction, setInstruction] = useState("");
  const draft = useMutation({
    mutationFn: (i: string) => api.draft(thread.account_id, thread.thread_id, i),
    onSuccess: ({ body }) => {
      setAsking(false);
      setInstruction("");
      openCompose({ ...replyDraft(thread, messages, me, false), text: body, generated: true });
    },
    onError: (e) => toast.error(e.message),
    onSettled: () => qc.invalidateQueries({ queryKey: ["ai-status"] }),
  });

  return (
    <motion.div layout className="flex items-center gap-2" transition={{ duration: 0.15 }}>
      {!asking ? (
        <Button variant="ghost" className="text-brand hover:text-brand" onClick={() => setAsking(true)}>
          <SparklesIcon /> Draft with AI
        </Button>
      ) : (
        <motion.form
          initial={{ opacity: 0, width: 200 }}
          animate={{ opacity: 1, width: 360 }}
          transition={{ duration: 0.18, ease: [0.2, 0.9, 0.1, 1] }}
          onSubmit={(e) => {
            e.preventDefault();
            draft.mutate(instruction);
          }}
          className="flex h-8 items-center gap-2 rounded-md border border-brand/40 bg-background px-2.5 shadow-xs ring-[3px] ring-brand/10"
        >
          {draft.isPending ? <Loader2Icon className="size-3.5 animate-spin text-brand" /> : <SparklesIcon className="size-3.5 text-brand" />}
          <input
            autoFocus
            value={instruction}
            disabled={draft.isPending}
            onChange={(e) => setInstruction(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && setAsking(false)}
            onBlur={() => !instruction && !draft.isPending && setAsking(false)}
            placeholder={draft.isPending ? "Writing…" : "What should it say? (optional, Enter)"}
            className="flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground"
          />
          <ChevronDownIcon className="size-3.5 -rotate-90 text-muted-foreground" />
        </motion.form>
      )}
    </motion.div>
  );
}
