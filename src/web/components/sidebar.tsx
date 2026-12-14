import { useQuery } from "@tanstack/react-query";
import {
  CalendarDaysIcon, InboxIcon, Loader2Icon, MonitorIcon, MoonIcon, PenLineIcon, PenSquareIcon, PlusIcon, SearchIcon, SettingsIcon, SunIcon,
  AlertCircleIcon, ArrowLeftIcon, HourglassIcon, WalletIcon,
} from "lucide-react";
import { pagesOf, SECTIONS } from "@/money/sections";
import { useMoneyShell, useWorkspace } from "@/money/shell";
import { Fragment, useMemo } from "react";
import { motion } from "motion/react";
import { useAccounts } from "@/hooks/data";
import { type ThemePref, nextPref, useTheme } from "@/hooks/theme";
import { api } from "@/lib/api";
import { scopedCounts } from "@/lib/counts";
import { accountTrouble, CATCHING_UP } from "@/lib/format";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";
import { CATEGORY, Dot } from "./bits";
import { CalendarList } from "./calendar";
import { IconButton } from "./ui/icon-button";
import { UpdateNotice } from "./update";
import { Tooltip } from "./ui/tooltip";

const NAV = [
  { view: "needs-reply", label: "Needs reply", kbd: "G R" },
  { view: "starred", label: "Starred", kbd: "G S" },
  { view: "sent", label: "Sent", kbd: "G T" },
  { view: "drafts", label: "Drafts", kbd: "G D" },
  { view: "all", label: "All mail", kbd: "G A" },
  { view: "spam", label: "Spam", kbd: "G !" },
  { view: "trash", label: "Trash", kbd: "G #" },
];

const THEME: Record<ThemePref, { label: string; icon: typeof SunIcon }> = {
  system: { label: "System theme", icon: MonitorIcon },
  light: { label: "Light theme", icon: SunIcon },
  dark: { label: "Dark theme", icon: MoonIcon },
};

/** Find and Money open over what you're writing: pressing them leaves the draft's caret where it is. */
const keepDraftFocus = (event: React.MouseEvent) => {
  if (document.activeElement?.matches(".composer-body")) event.preventDefault();
};
const FIND_KEYS = typeof navigator !== "undefined" && navigator.platform.includes("Mac") ? "⌘⇧F" : "Ctrl ⇧ F";

function Item({
  active, onClick, children, count, hint, filter = false, onMouseDown, disabled, open = false, nested = false,
}: {
  active: boolean; onClick: () => void; children: React.ReactNode; count?: number; filter?: boolean;
  /** A parent whose nested page is the current one: bold, without the selection. */
  open?: boolean;
  /** One of a parent's pages, listed under it. */
  nested?: boolean;
  /** A shortcut, shown quietly while the row is hovered or focused. */
  hint?: string; onMouseDown?: (event: React.MouseEvent) => void; disabled?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      onMouseDown={onMouseDown}
      disabled={disabled}
      aria-current={!filter && active ? "page" : undefined}
      aria-pressed={filter ? active : undefined}
      className={cn(
        "group relative flex h-[30px] w-full items-center gap-2 rounded-md px-2 text-[13.5px] transition-colors duration-75 outline-none focus-visible:ring-2 focus-visible:ring-brand",
        active || open ? "font-medium text-foreground" : "text-foreground/80 hover:bg-accent/60 hover:text-foreground",
        open && "hover:bg-accent/60",
        nested && "pl-5 text-[13px]",
        "disabled:pointer-events-none disabled:opacity-50",
      )}
    >
      {active && !filter && (
        <motion.span layoutId="nav-active" className="pointer-events-none absolute inset-0 rounded-md bg-selected" transition={{ type: "spring", duration: 0.25, bounce: 0.1 }} />
      )}
      <span className="relative flex min-w-0 flex-1 items-center gap-2 [&_svg]:size-[15px] [&_svg]:shrink-0">{children}</span>
      {!!count && <span className="relative text-[12px] tabular-nums text-muted-foreground">{count}</span>}
      {hint && <kbd aria-hidden className="relative opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">{hint}</kbd>}
    </button>
  );
}

/**
 * Tern's sidebar, the same for Mail, Calendar and Money. With Money open, its
 * places take the place of Mail's folders, and Mail's own sections step aside.
 */
export function Sidebar({ className }: { className?: string }) {
  const { view, account, setView, openCompose, set } = useStore();
  const workspace = useWorkspace();
  const money = useMoneyShell();
  const { data } = useAccounts();
  const { pref, cycle } = useTheme();
  const { data: ai } = useQuery({ queryKey: ["ai-status"], queryFn: api.aiStatus, refetchInterval: 15_000 });
  const accounts = data?.accounts ?? [];
  const counts = data?.counts;
  const scoped = scopedCounts(counts, account);
  const ThemeIcon = THEME[pref].icon;
  const calendar = !money && view === "calendar";
  const mail = (next: string) => (money ? money.mail(next) : setView(next));
  // one entry per label name: a label that several accounts have is one view across them
  const labels = useMemo(
    () => [...new Set((data?.labels ?? []).filter((l) => !account || l.account_id === account).map((l) => l.name))],
    [data?.labels, account],
  );

  return (
    <aside className={cn("flex w-(--nav-width) shrink-0 flex-col bg-sidebar", className)}>
      <div className="flex h-14 shrink-0 items-center justify-between px-4">
        <div className="flex items-center gap-2 pl-1">
          <svg viewBox="0 0 32 32" className="size-6">
            <rect width="32" height="32" rx="8" className="fill-foreground" />
            <path d="M6 20c4-1 7-4 10-9 2 4 5 7 10 8-5 0-8 1-10 5-2-3-5-4-10-4z" className="fill-background" />
          </svg>
          <span className="text-[18px] font-semibold tracking-tight">Tern</span>
        </div>
        <IconButton label="New message" kbd={money ? undefined : "C"} onClick={() => (money ? money.compose() : openCompose())}>
          <PenSquareIcon />
        </IconButton>
      </div>

      <nav className="scroll-thin flex-1 space-y-4 overflow-y-auto px-2 pt-1 pb-3">
        <div className="space-y-px">
          {workspace && (
            <Item active={false} onClick={workspace.find} onMouseDown={keepDraftFocus} hint={FIND_KEYS}>
              <SearchIcon /> Find
            </Item>
          )}
          <Item active={!money && view === "inbox"} onClick={() => mail("inbox")} count={scoped.inboxUnread}>
            <InboxIcon /> Inbox
          </Item>
          <Item active={calendar} onClick={() => mail("calendar")}>
            <CalendarDaysIcon /> Calendar
          </Item>
          {workspace && (
            <Item
              active={!!money && (money.section === "/" || !money.linked)}
              onClick={() => (money ? money.go("/") : workspace.money())}
              onMouseDown={keepDraftFocus}
              hint={money ? undefined : "G M"}
            >
              <WalletIcon /> Money
            </Item>
          )}
        </div>
        {money ? (
          // Money's places, where Mail's folders go; they wait until Money can be sent to one
          money.linked && (
            <div className="space-y-px">
              {money.back && (
                <Item active={false} onClick={money.back} hint="Esc">
                  <ArrowLeftIcon /> Back
                </Item>
              )}
              {SECTIONS.map((s) => {
                const here = money.section === s.to;
                const pages = here ? pagesOf(s.to) : [];
                return (
                  <Fragment key={s.to}>
                    <Item active={here && !money.page} open={here && !!money.page} disabled={!money.section} onClick={() => money.go(s.to)}>
                      {s.label}
                    </Item>
                    {pages.length > 0 && (
                      <div role="group" aria-label={s.label} className="space-y-px">
                        {pages.map((p) => (
                          <Item key={p.to} nested active={money.page === p.to} onClick={() => money.go(p.to)}>
                            {p.label}
                          </Item>
                        ))}
                      </div>
                    )}
                  </Fragment>
                );
              })}
            </div>
          )
        ) : <div className="space-y-px">
          {NAV.map((n) => (
            <Item
              key={n.view}
              active={view === n.view}
              onClick={() => setView(n.view)}
              count={n.view === "needs-reply" ? scoped.needsReply : n.view === "drafts" ? scoped.drafts : undefined}
            >
              {n.label}
            </Item>
          ))}
        </div>}

        {money?.resume && (
          <div className="space-y-px">
            <Item active={false} onClick={money.resume}>
              <PenLineIcon /> Resume draft
            </Item>
          </div>
        )}

        {calendar && (
          <div>
            <div className="mb-1 px-2 text-[11px] font-medium text-muted-foreground">Calendars</div>
            <CalendarList />
          </div>
        )}

        {/* mail's own sections step aside for the calendars */}
        {!!labels.length && (
          <div hidden={calendar || !!money}>
            <div className="mb-1 px-2 text-[11px] font-medium text-muted-foreground">Labels</div>
            <div className="space-y-px">
              {labels.map((name) => (
                <Item key={name} active={view === `label:${name}`} onClick={() => setView(`label:${name}`)}>
                  <span className="truncate">{name}</span>
                </Item>
              ))}
            </div>
          </div>
        )}

        <div hidden={calendar || !!money}>
          <div className="mb-1 flex items-center justify-between px-2 text-[11px] font-medium text-muted-foreground">
            Accounts
            <Tooltip label="Add a Gmail account">
              <button aria-label="Add a Gmail account" className="rounded p-0.5 hover:bg-accent hover:text-foreground" onClick={() => set({ settingsOpen: true })}>
                <PlusIcon className="size-3.5" />
              </button>
            </Tooltip>
          </div>
          <div className="space-y-px">
            <Item active={account === null} filter onClick={() => setView(view, null)}>
              <span className="flex size-[15px] items-center justify-center">
                <span className="grid grid-cols-2 gap-[2px]">
                  {accounts.slice(0, 4).map((a) => (
                    <span key={a.id} className="size-[5px] rounded-full" style={{ background: a.color }} />
                  ))}
                </span>
              </span>
              All accounts
            </Item>
            {accounts.map((a) => (
              <Item
                key={a.id}
                active={account === a.id}
                filter
                onClick={() => setView(view, a.id)}
                count={counts?.accounts[a.id]?.inboxUnread}
              >
                <span className="flex size-[15px] items-center justify-center">
                  {a.status === "syncing" ? (
                    <Loader2Icon className="!size-3 animate-spin" style={{ color: a.color }} />
                  ) : a.status === "limited" ? (
                    <Tooltip label={CATCHING_UP} side="right">
                      <span role="img" aria-label={`${a.email}: ${CATCHING_UP}`} className="flex">
                        <HourglassIcon className="!size-3" style={{ color: a.color }} />
                      </span>
                    </Tooltip>
                  ) : a.status === "error" ? (
                    <Tooltip label={`${accountTrouble(a)}. Reconnect it from the list or Settings.`} side="right">
                      <span role="img" aria-label={accountTrouble(a)} className="flex">
                        <AlertCircleIcon className="!size-3.5 text-destructive" />
                      </span>
                    </Tooltip>
                  ) : (
                    <Dot color={a.color} />
                  )}
                </span>
                <span className="truncate">{a.email}</span>
              </Item>
            ))}
          </div>
        </div>
        <details hidden={calendar || !!money} open={view.startsWith("category:") || undefined}>
          <summary className="mb-1 cursor-pointer px-2 text-[12px] font-medium text-muted-foreground hover:text-foreground">Smart views</summary>
          <div className="space-y-px">
            {Object.entries(CATEGORY).map(([key, c]) => (
              <Item key={key} active={view === `category:${key}`} onClick={() => setView(`category:${key}`)} count={scoped.categories[key]}>
                {c.label}
              </Item>
            ))}
          </div>
        </details>
      </nav>

      <UpdateNotice />
      <div className="flex items-center gap-1 px-3 py-2">
        <IconButton label="Settings" kbd="," onClick={() => set({ settingsOpen: true })}>
          <SettingsIcon />
        </IconButton>
        <IconButton label={`${THEME[pref].label} · click for ${THEME[nextPref(pref)].label.toLowerCase()}`} onClick={cycle}>
          <ThemeIcon />
        </IconButton>
        <div className="flex-1" />
        {ai?.enabled && <Tooltip
          label={
            !ai.claudePath
                ? "Install Claude Code to turn on AI"
                : (ai.lastError ?? (ai.mode === "endpoint" ? `Claude Code via your endpoint: ${ai.endpoint}` : `Claude Code on your Claude login: ${ai.claudePath}`))
          }
          side="top"
        >
          <div className="flex items-center gap-1.5 rounded-full px-2 py-1 text-[11px] text-muted-foreground">
            <span
              className={cn(
                "size-1.5 rounded-full",
                !ai.claudePath
                  ? "bg-muted-foreground/40"
                  : ai.lastErrorCode === "rate_limited"
                    ? "bg-amber-500"
                    : ai.lastError
                      ? "bg-red-500"
                      : "bg-emerald-500",
                ai?.busy && "animate-pulse",
              )}
            />
            {ai?.busy ? "Sorting…" : "AI"}
          </div>
        </Tooltip>}
      </div>
    </aside>
  );
}
