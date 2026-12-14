import { WorkspaceButton } from "@/money/workspace";
import { useQuery } from "@tanstack/react-query";
import {
  CalendarDaysIcon, InboxIcon, Loader2Icon, MonitorIcon, MoonIcon, PenSquareIcon, PlusIcon, SettingsIcon, SunIcon, AlertCircleIcon, HourglassIcon,
} from "lucide-react";
import { useMemo } from "react";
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

function Item({
  active, onClick, children, count, filter = false,
}: { active: boolean; onClick: () => void; children: React.ReactNode; count?: number; filter?: boolean }) {
  return (
    <button
      onClick={onClick}
      aria-current={!filter && active ? "page" : undefined}
      aria-pressed={filter ? active : undefined}
      className={cn(
        "group relative flex h-[30px] w-full items-center gap-2 rounded-md px-2 text-[13.5px] transition-colors duration-75 outline-none focus-visible:ring-2 focus-visible:ring-brand",
        active ? "font-medium text-foreground" : "text-foreground/80 hover:bg-accent/60 hover:text-foreground",
      )}
    >
      {active && !filter && (
        <motion.span layoutId="nav-active" className="pointer-events-none absolute inset-0 rounded-md bg-selected" transition={{ type: "spring", duration: 0.25, bounce: 0.1 }} />
      )}
      <span className="relative flex min-w-0 flex-1 items-center gap-2 [&_svg]:size-[15px] [&_svg]:shrink-0">{children}</span>
      {!!count && <span className="relative text-[12px] tabular-nums text-muted-foreground">{count}</span>}
    </button>
  );
}

export function Sidebar() {
  const { view, account, setView, openCompose, set } = useStore();
  const { data } = useAccounts();
  const { pref, cycle } = useTheme();
  const { data: ai } = useQuery({ queryKey: ["ai-status"], queryFn: api.aiStatus, refetchInterval: 15_000 });
  const accounts = data?.accounts ?? [];
  const counts = data?.counts;
  const scoped = scopedCounts(counts, account);
  const ThemeIcon = THEME[pref].icon;
  const calendar = view === "calendar";
  // one entry per label name: a label that several accounts have is one view across them
  const labels = useMemo(
    () => [...new Set((data?.labels ?? []).filter((l) => !account || l.account_id === account).map((l) => l.name))],
    [data?.labels, account],
  );

  return (
    <aside className="flex w-(--nav-width) shrink-0 flex-col bg-sidebar">
      <div className="flex h-14 shrink-0 items-center justify-between px-4">
        <div className="flex items-center gap-2 pl-1">
          <svg viewBox="0 0 32 32" className="size-6">
            <rect width="32" height="32" rx="8" className="fill-foreground" />
            <path d="M6 20c4-1 7-4 10-9 2 4 5 7 10 8-5 0-8 1-10 5-2-3-5-4-10-4z" className="fill-background" />
          </svg>
          <span className="text-[18px] font-semibold tracking-tight">Tern</span>
        </div>
        <IconButton label="New message" kbd="C" onClick={() => openCompose()}>
          <PenSquareIcon />
        </IconButton>
      </div>

      <nav className="scroll-thin flex-1 space-y-4 overflow-y-auto px-2 pt-1 pb-3">
        <div className="space-y-px">
          <WorkspaceButton action="find" />
          <Item active={view === "inbox"} onClick={() => setView("inbox")} count={scoped.inboxUnread}>
            <InboxIcon /> Inbox
          </Item>
          <Item active={calendar} onClick={() => setView("calendar")}>
            <CalendarDaysIcon /> Calendar
          </Item>
          <WorkspaceButton action="money" />
        </div>
        <div className="space-y-px">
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
        </div>

        {calendar && (
          <div>
            <div className="mb-1 px-2 text-[11px] font-medium text-muted-foreground">Calendars</div>
            <CalendarList />
          </div>
        )}

        {/* mail's own sections step aside for the calendars */}
        {!!labels.length && (
          <div hidden={calendar}>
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

        <div hidden={calendar}>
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
        <details hidden={calendar} open={view.startsWith("category:") || undefined}>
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
