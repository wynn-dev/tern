import { useQuery } from "@tanstack/react-query";
import {
  CalendarDaysIcon, InboxIcon, Loader2Icon, MonitorIcon, MoonIcon, PenLineIcon, PenSquareIcon, PlusIcon, SearchIcon, SettingsIcon, SunIcon,
  AlertCircleIcon, HourglassIcon, MenuIcon, WalletIcon,
} from "lucide-react";
import { MONEY_GOTO, pagesOf, SECTIONS, SETTINGS } from "@/money/sections";
import { COMPACT, useMedia, useMoneyShell, useWorkspace } from "@/money/shell";
import { Dialog as Sheet } from "radix-ui";
import { Fragment, useMemo, useRef } from "react";
import { motion } from "motion/react";
import { useAccounts } from "@/hooks/data";
import { type ThemePref, nextPref, useTheme } from "@/hooks/theme";
import { api } from "@/lib/api";
import { scopedCounts } from "@/lib/counts";
import { accountTrouble, CATCHING_UP, plainDate } from "@/lib/format";
import { backToMail } from "@/lib/mail-place";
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

const keyOf = (to: string) => {
  const key = Object.keys(MONEY_GOTO).find((k) => MONEY_GOTO[k] === to);
  return key && `G ${key.toUpperCase()}`;
};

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
 * Mail, Calendar and Money side by side in the bar of a phone-wide window, where Tern's sidebar
 * has folded into a drawer: one click to either of the others, no menu first, from any of the three.
 * Mail goes back to the mail view (and thread) Calendar or Money opened over; the one you're in does
 * nothing, so its thread or week stays put.
 */
export function Destinations() {
  const money = useMoneyShell();
  const workspace = useWorkspace();
  const calendar = useStore((s) => s.view === "calendar");
  const compact = useMedia(COMPACT);
  const current = money ? "money" : calendar ? "calendar" : "mail";
  const items = [
    { id: "mail", label: "Mail", icon: InboxIcon, go: () => {
      const { view } = useStore.getState();
      if (money) money.mail(view, view === "calendar" ? backToMail : undefined);
      else if (view === "calendar") backToMail();
    } },
    { id: "calendar", label: "Calendar", icon: CalendarDaysIcon, go: () => {
      if (money) money.mail("calendar");
      else if (!calendar) useStore.getState().setView("calendar");
    } },
    ...(money || workspace ? [{ id: "money", label: "Money", icon: WalletIcon, go: () => (money ? undefined : workspace?.money()) }] : []),
  ];
  // The buttons never move as you switch: the one you're in shows by its background, not by a wider label.
  // Below 360px they're three equal slots of words alone, which still fit "Calendar".
  return (
    <nav aria-label="Tern" className={cn("flex min-w-0 items-center gap-0.5", compact && "flex-1")}>
      {items.map(({ id, label, icon: Icon, go }) => {
        const here = id === current;
        return (
          <button
            key={id}
            type="button"
            onClick={go}
            onMouseDown={id === "money" && !money ? keepDraftFocus : undefined}
            aria-current={here ? "page" : undefined}
            className={cn(
              "relative flex h-9 min-w-0 items-center justify-center gap-1.5 rounded-md outline-none transition-colors duration-75 focus-visible:ring-2 focus-visible:ring-brand [&_svg]:size-[15px] [&_svg]:shrink-0",
              compact ? "flex-1 basis-0 px-1 text-[13px]" : "shrink-0 px-2.5 text-[13.5px]",
              here ? "text-foreground" : "text-foreground/70 hover:bg-accent/60 hover:text-foreground",
            )}
          >
            {here && <span aria-hidden className="pointer-events-none absolute inset-0 rounded-md bg-selected" />}
            {!compact && <Icon aria-hidden className="relative" />}
            <span className="relative truncate">{label}</span>
          </button>
        );
      })}
    </nav>
  );
}

/**
 * The one bar of a phone-wide Tern, the same in Mail, Calendar and Money and in the same place:
 * the drawer's button, the three destinations, and Find.
 */
export function NarrowBar({ menu, opener, onMenu }: {
  menu: boolean;
  opener?: React.Ref<HTMLButtonElement>;
  onMenu: () => void;
}) {
  const workspace = useWorkspace();
  return (
    <div className="flex h-12 shrink-0 items-center gap-0.5 border-b bg-background px-1.5">
      <IconButton ref={opener} label="Menu" data-tern-menu aria-expanded={menu} className="size-9" onClick={onMenu}><MenuIcon /></IconButton>
      <Destinations />
      {workspace && <IconButton label="Find" className="ml-auto size-9" onMouseDown={keepDraftFocus} onClick={workspace.find}><SearchIcon /></IconButton>}
    </div>
  );
}

/** Tern's sidebar, slid in from the left over a phone-wide window. */
export function NarrowDrawer({ open, onOpenChange, onCloseAutoFocus, children }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCloseAutoFocus?: (e: Event) => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <Sheet.Root open={open} onOpenChange={onOpenChange}>
      <Sheet.Portal>
        <Sheet.Overlay className="fixed inset-0 z-50 bg-black/30 duration-150 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <Sheet.Content ref={ref} aria-describedby={undefined}
          // the keyboard lands on where you are, else the first row
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            const rows = ref.current;
            (rows?.querySelector<HTMLElement>('nav [aria-current="page"]') ?? rows?.querySelector<HTMLElement>("nav button:not(:disabled)") ?? rows?.querySelector<HTMLElement>("button:not(:disabled)"))?.focus();
          }}
          onCloseAutoFocus={onCloseAutoFocus}
          className="fixed inset-y-0 left-0 z-50 flex w-[min(280px,85vw)] bg-sidebar shadow-2xl outline-none duration-200 ease-(--ease-snap) data-[state=closed]:animate-out data-[state=closed]:slide-out-to-left data-[state=open]:animate-in data-[state=open]:slide-in-from-left">
          <Sheet.Title className="sr-only">Tern</Sheet.Title>
          {children}
        </Sheet.Content>
      </Sheet.Portal>
    </Sheet.Root>
  );
}

/**
 * Tern's sidebar, the same for Mail, Calendar and Money. With Money open, its
 * places take the place of Mail's folders, and Mail's own sections step aside.
 */
export function Sidebar({ className, drawer = false }: {
  className?: string;
  /** In the narrow drawer, whose bar already holds Mail, Calendar and Money: only the places within the one you're in. */
  drawer?: boolean;
}) {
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
          {/* in the drawer, Inbox stays one of Mail's folders; Money's drawer has its places instead */}
          {!(drawer && money) && (
            <Item active={!money && view === "inbox"} onClick={() => mail("inbox")} count={scoped.inboxUnread}>
              <InboxIcon /> Inbox
            </Item>
          )}
          {!drawer && (
            <Item active={calendar} onClick={() => mail("calendar")}>
              <CalendarDaysIcon /> Calendar
            </Item>
          )}
          {workspace && !drawer && (
            <Item
              active={!!money && (money.section === "/" || !money.section)}
              open={!!money?.section && money.section !== "/"}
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
              {/* the bar's Money stays where you are; the drawer's Home goes to Money's front page */}
              {drawer && (
                <Item active={money.section === "/"} disabled={!money.section} onClick={() => money.go("/")}>
                  Home
                </Item>
              )}
              {(money.section === SETTINGS.to ? [...SECTIONS, SETTINGS] : SECTIONS).map((s) => {
                const here = money.section === s.to;
                const pages = here ? pagesOf(s.to) : [];
                return (
                  <Fragment key={s.to}>
                    <Item active={here && !money.page} open={here && !!money.page} disabled={!money.section} hint={keyOf(s.to)} onClick={() => money.go(s.to)}>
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

        {(money?.resume || !!workspace?.drafts.length) && (
          <div className="space-y-px">
            {money?.resume && (
              <Item active={false} onClick={money.resume}>
                <PenLineIcon /> Resume draft
              </Item>
            )}
            {workspace?.drafts.map((draft) => (
              <Item key={draft.id ?? "new"} active={false} onClick={() => workspace.openDraft(draft)}>
                <WalletIcon /><span className="truncate italic">{draft.title || "New entry"}</span>
                {draft.date && <span className="ml-auto shrink-0 text-[12px] tabular-nums text-muted-foreground"><span className="sr-only">, </span>{plainDate(draft.date)}</span>}
                <span className="sr-only">, unsaved Money edit</span>
              </Item>
            ))}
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
