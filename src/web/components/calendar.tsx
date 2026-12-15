import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  CalendarClockIcon, CalendarPlusIcon, ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, ExternalLinkIcon, HourglassIcon, Loader2Icon, LockIcon,
  MapPinIcon, PlusIcon, RepeatIcon, RssIcon, AlertCircleIcon, UsersIcon, VideoIcon, XIcon, CheckIcon, HelpCircleIcon, CircleIcon,
} from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useAccounts } from "@/hooks/data";
import { useNarrow } from "@/money/shell";
import { goingTo } from "@/hooks/keyboard";
import type { Account } from "@/lib/api";
import {
  addDays, allowCalendar, answerable, atClock, calApi, calName, type CalEvent, type Calendar, calendarKey, calendarOf, clockHours, type CalMode, COLUMN_CHOICES, type Columns,
  DAY, dayAt, dayLabel, daysBetween, daySpan, eventKey, fromIsoDay, gridRange, hourLabel, isoDay, KIND_LABEL, landing, range, RESPONSES, type Response, sameDay, startOfDay,
  shortTime, startOfWeek, time, useCal, useCalendars, useEvents, useRespond, useSetShown, viewOnlyReason, visible, whenText,
} from "@/lib/calendar";
import { displayName } from "@/lib/format";
import { useStore } from "@/lib/store";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { Avatar } from "./bits";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogTitle } from "./ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "./ui/dropdown-menu";
import { IconButton } from "./ui/icon-button";
import { Input } from "./ui/input";
import { Tooltip } from "./ui/tooltip";

const HOUR = 44;
/** Events in the order j/k walk them: by day, all-day ones first, then by start. */
const order = (e: CalEvent) => (e.all_day ? fromIsoDay(e.start_date) : e.start);
const byTime = (a: CalEvent, b: CalEvent) => order(a) - order(b) || b.all_day - a.all_day || a.end - b.end || a.summary.localeCompare(b.summary);

/** What to call it: a free/busy calendar sends no title. */
const title = (e: CalEvent) => e.summary || (e.status === "cancelled" ? "Cancelled" : "Busy");
const busyOnly = (e: CalEvent, cal?: Calendar) => cal?.access === "freeBusyReader" || (!e.summary && !e.attendees.length && !e.description);

function useCalendarMap() {
  const { data } = useCalendars();
  return useMemo(() => new Map((data?.calendars ?? []).map((c) => [calendarKey(c), c])), [data]);
}
const calOf = (map: Map<string, Calendar>, e: CalEvent) => map.get(calendarKey({ account_id: e.account_id, id: e.calendar_id }));

// ---------- the view ----------

export function CalendarView() {
  const { anchor, mode, selected, select } = useCal();
  const [from, to] = mode === "week" ? gridRange(anchor) : range(anchor, mode);
  const { data, isLoading, error, refetch } = useEvents(from, to);
  const cals = useCalendarMap();
  const events = useMemo(() => [...(data?.events ?? [])].sort(byTime), [data]);
  const current = events.find((e) => eventKey(e) === selected);

  // opening the calendar looks for changes now, rather than at the next minute's sync
  useEffect(() => void calApi.sync().catch(() => {}), []);
  useCalendarKeys(events, cals);

  // Phone-wide, the grid keeps the width: the event, or today's list, comes over it when asked for
  const narrow = useNarrow();
  const [today, setToday] = useState(false);
  const pane = !narrow || !!current || today;
  // the keyboard goes into today's list as it opens, and back to its button as it closes
  const focusTo = useRef<"pane" | "button" | null>(null);
  useEffect(() => {
    const to = focusTo.current;
    focusTo.current = null;
    if (to) document.querySelector<HTMLElement>(to === "pane" ? "#calendar-pane button" : "#calendar-today")?.focus();
  }, [today, current]);
  const hideToday = () => {
    if (document.activeElement?.closest("#calendar-pane")) focusTo.current = "button";
    setToday(false);
  };
  const waiting = useMemo(() => events.some((e) => e.self_response === "needsAction" && answerable(e, calOf(cals, e)) && (e.all_day || e.end > Date.now())), [events, cals]);
  useEffect(() => {
    if (!narrow || !today) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape" || (ev.target as HTMLElement).closest("input, textarea, [contenteditable=true], [role=dialog], [role=menu]")) return;
      // heard before the calendar's own keys: an open event closes first, back to the list
      if (!useCal.getState().selected) hideToday();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [narrow, today]);

  return (
    <div className="flex min-w-0 flex-1">
      <main className="flex min-w-0 flex-1 flex-col bg-background" aria-label="Calendar">
        <Header today={narrow ? {
          open: today && !current,
          waiting,
          toggle: () => {
            if (current) select(null);
            const open = !!current || !today;
            if (open) focusTo.current = "pane";
            setToday(open);
          },
        } : undefined} />
        <Notices />
        {error ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 text-[13px] text-muted-foreground">
            Couldn't load the calendar: {error.message}
            <Button size="sm" variant="outline" onClick={() => void refetch()}>Try again</Button>
          </div>
        ) : mode === "week" ? (
          <Week from={from} to={to} events={events} cals={cals} loading={isLoading} />
        ) : (
          <Agenda from={from} to={to} events={events} cals={cals} />
        )}
      </main>
      {pane && (
        <aside
          id="calendar-pane"
          className={cn(
            "flex w-[300px] shrink-0 flex-col border-l bg-background",
            narrow && "fixed top-12 right-0 bottom-0 z-30 w-[min(320px,100vw)] shadow-2xl",
          )}
          aria-label={current ? "Event" : "Today"}
        >
          {current ? <EventPane key={eventKey(current)} event={current} cal={calOf(cals, current)} onClose={() => select(null)} /> : <TodayPane events={events} cals={cals} onClose={narrow ? hideToday : undefined} />}
        </aside>
      )}
      <QuickAdd />
    </div>
  );
}

/** The columns picker's words: "Week" for seven days, "Day" for one. */
const colsLabel = (n: number) => (n === 7 ? "Week" : n === 1 ? "Day" : `${n} days`);

function Header({ today }: {
  /** Phone-wide, where today's list waits until asked for: whether it's open, and whether an invitation waits in it. */
  today?: { open: boolean; waiting: boolean; toggle: () => void };
}) {
  const { setAnchor, setMode, anchor, mode, cols, setCols, goToday, openDraft } = useCal();
  // squeezed between the sidebar and today's list, or phone-wide, the header keeps to what fits in one line
  const [header, narrow] = useNarrowerThan<HTMLElement>(580);
  const [from, to] = visible(anchor, mode, cols);
  const last = addDays(to, -1);
  const a = new Date(from), b = new Date(last);
  // phone-wide, the month is short, and this year goes without saying
  const thisYear = narrow && a.getFullYear() === b.getFullYear() && a.getFullYear() === new Date().getFullYear();
  const year = thisYear ? {} : ({ year: "numeric" } as const);
  const label =
    a.getMonth() === b.getMonth()
      ? a.toLocaleDateString([], { month: narrow ? "short" : "long", ...year })
      : a.getFullYear() === b.getFullYear()
        ? `${a.toLocaleDateString([], { month: "short" })} – ${b.toLocaleDateString([], { month: "short", ...year })}`
        : `${a.toLocaleDateString([], { month: "short", year: "numeric" })} – ${b.toLocaleDateString([], { month: "short", year: "numeric" })}`;
  const now = Date.now();
  const atToday = mode === "week" ? anchor === landing(now, cols) : startOfWeek(now) === startOfWeek(anchor);
  // the grid pages by the days it shows (the arrow keys go a day at a time); the agenda by a week
  const page = mode === "week" ? cols : 7;
  const pageName = mode === "agenda" || cols === 7 ? "week" : cols === 1 ? "day" : `${cols} days`;
  return (
    <header ref={header} className={cn("flex h-12 shrink-0 items-center gap-1 border-b", narrow ? "pr-1.5 pl-3" : "px-4")}>
      <h1 className="mr-1 truncate text-[14px] font-semibold tracking-tight">{label}</h1>
      {!narrow && <span className="mr-2 text-[11px] text-muted-foreground tabular-nums">W{isoWeek(from)}</span>}
      <IconButton label={`Previous ${pageName}`} kbd={mode === "week" ? "⇧←" : "←"} onClick={() => setAnchor(addDays(anchor, -page))}>
        <ChevronLeftIcon />
      </IconButton>
      <IconButton label={`Next ${pageName}`} kbd={mode === "week" ? "⇧→" : "→"} onClick={() => setAnchor(addDays(anchor, page))}>
        <ChevronRightIcon />
      </IconButton>
      <Tooltip label="Today" kbd="T">
        <button
          onClick={goToday}
          disabled={atToday && (mode === "week" || sameDay(anchor, now))}
          className="ml-0.5 h-6 rounded-md border px-2 text-[12px] font-medium text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50"
        >
          Today
        </button>
      </Tooltip>
      <div className="flex-1" />
      <div role="group" aria-label="Show as" className={cn("flex shrink-0 items-center gap-0.5 text-[12px]", narrow ? "mr-0.5" : "mr-2")}>
        <DropdownMenu>
          <Tooltip label={narrow ? "Show as" : "Days side by side"} kbd={narrow ? undefined : "1–5 · 7"}>
            <DropdownMenuTrigger asChild>
              <button
                aria-pressed={narrow ? undefined : mode === "week"}
                className={cn(
                  "flex items-center gap-0.5 rounded px-1.5 py-0.5 outline-none focus-visible:ring-2 focus-visible:ring-brand",
                  mode === "week" || narrow ? "bg-accent font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {narrow && mode === "agenda" ? "Agenda" : colsLabel(cols)}
                <ChevronDownIcon className="size-3 opacity-60" />
              </button>
            </DropdownMenuTrigger>
          </Tooltip>
          <DropdownMenuContent align="end" className="min-w-[140px]">
            <DropdownMenuLabel className="text-[11px] font-medium text-muted-foreground">Days side by side</DropdownMenuLabel>
            {COLUMN_CHOICES.map((n) => (
              <DropdownMenuItem key={n} onSelect={() => (setCols(n), setMode("week"))}>
                <span className="flex-1">{n === 1 ? "1 day" : `${n} days`}</span>
                {mode === "week" && cols === n ? <CheckIcon /> : <kbd aria-hidden>{n}</kbd>}
              </DropdownMenuItem>
            ))}
            {/* phone-wide, Agenda is one more way to show it, rather than a button beside */}
            {narrow && (
              <DropdownMenuItem onSelect={() => setMode("agenda")}>
                <span className="flex-1">Agenda</span>
                {mode === "agenda" ? <CheckIcon /> : <kbd aria-hidden>A</kbd>}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        {!narrow && <Tooltip label="Agenda" kbd="A">
          <button
            aria-pressed={mode === "agenda"}
            onClick={() => setMode("agenda")}
            className={cn(
              "rounded px-1.5 py-0.5 outline-none focus-visible:ring-2 focus-visible:ring-brand",
              mode === "agenda" ? "bg-accent font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            Agenda
          </button>
        </Tooltip>}
      </div>
      {narrow ? (
        <IconButton label="New event" kbd="C" onClick={() => openDraft()}>
          <CalendarPlusIcon />
        </IconButton>
      ) : (
        <Tooltip label="New event" kbd="C">
          <Button size="sm" variant="outline" onClick={() => openDraft()}>
            <CalendarPlusIcon className="!size-3.5" /> New event
          </Button>
        </Tooltip>
      )}
      {today && (
        <Tooltip label={today.waiting ? "Today's events · invitations waiting for your answer" : "Today's events"}>
          <button
            id="calendar-today"
            type="button"
            aria-label={today.waiting ? "Today's events, invitations waiting" : "Today's events"}
            aria-expanded={today.open}
            aria-controls={today.open ? "calendar-pane" : undefined}
            onClick={today.toggle}
            className={cn(
              "relative flex size-7 items-center justify-center rounded-md outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-brand [&_svg]:size-4",
              today.open ? "bg-selected text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            <CalendarClockIcon aria-hidden />
            {today.waiting && <span aria-hidden className="absolute top-1 right-1 size-1.5 rounded-full bg-brand ring-2 ring-background" />}
          </button>
        </Tooltip>
      )}
    </header>
  );
}

/** Whether the element is narrower than `px`, as it's resized (wide until measured). */
function useNarrowerThan<T extends HTMLElement>(px: number) {
  const ref = useRef<T>(null);
  const [narrower, setNarrower] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setNarrower(el.offsetWidth < px));
    observer.observe(el);
    return () => observer.disconnect();
  }, [px]);
  return [ref, narrower] as const;
}

function isoWeek(ms: number) {
  const d = new Date(startOfDay(ms));
  d.setDate(d.getDate() + 3 - ((d.getDay() + 6) % 7));
  const jan4 = new Date(d.getFullYear(), 0, 4);
  return 1 + Math.round(((d.getTime() - jan4.getTime()) / DAY - 3 + ((jan4.getDay() + 6) % 7)) / 7);
}

// ---------- notices: calendar access to allow, and trouble ----------

const NOT_NOW = "tern-calendar-not-now";
const notNow = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(NOT_NOW) ?? "[]");
  } catch {
    return [];
  }
};

/** Accounts whose calendar Tern hasn't been given. Their mail is untouched; this is the one place that asks. */
export function useWithoutCalendar() {
  const { data } = useAccounts();
  const demo = useDemo();
  return (data?.accounts ?? []).filter((a) => (a.connected || demo) && !calendarOf(a).granted);
}
function useDemo() {
  const qc = useQueryClient();
  return !!(qc.getQueryData(["session"]) as { demo?: boolean } | undefined)?.demo;
}

function Notices() {
  const { data } = useAccounts();
  const without = useWithoutCalendar();
  const [hidden, setHidden] = useState(notNow);
  const ask = without.filter((a) => !hidden.includes(a.id));
  const broken = (data?.accounts ?? []).filter((a) => calendarOf(a).granted && calendarOf(a).status === "error");
  const limited = (data?.accounts ?? []).filter((a) => calendarOf(a).granted && calendarOf(a).status === "limited");
  const later = (id: string) => {
    const next = [...hidden, id];
    try {
      localStorage.setItem(NOT_NOW, JSON.stringify(next));
    } catch {}
    setHidden(next);
  };
  return (
    <>
      {ask.map((a) => (
        <div key={a.id} role="status" className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b bg-muted/50 px-4 py-2.5 text-[12.5px]">
          <span className="size-2 shrink-0 rounded-full" style={{ background: a.color }} />
          {/* phone-wide, the buttons go under the words rather than squeezing them a word to a line */}
          <p className="min-w-0 flex-1 basis-[220px] text-muted-foreground">
            <span className="font-medium text-foreground">{a.email}</span> hasn't given Tern its calendar. Allow it to see its events here and answer invites
            from mail; Google asks once. Mail works either way.
          </p>
          <div className="ml-auto flex shrink-0 items-center gap-3">
            <button onClick={() => later(a.id)} className="shrink-0 rounded px-1.5 py-0.5 text-[12px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand">
              Not now
            </button>
            <AllowButton account={a} />
          </div>
        </div>
      ))}
      {broken.map((a) => (
        <div key={a.id} role="alert" className="flex shrink-0 items-center gap-2 border-b bg-destructive/8 px-4 py-2 text-[12px] text-destructive">
          <AlertCircleIcon className="size-3.5 shrink-0" />
          <span className="min-w-0 flex-1">
            <span className="font-medium">{a.email}</span>: {calendarOf(a).error}
          </span>
        </div>
      ))}
      {!!limited.length && (
        <div role="status" className="flex h-8 shrink-0 items-center gap-2 border-b bg-muted/60 px-4 text-[12px] text-muted-foreground">
          <HourglassIcon className="size-3.5 shrink-0" />
          Google Calendar is rate-limiting Tern, catching up: {limited.map((a) => a.email).join(", ")}
        </div>
      )}
    </>
  );
}

/** Off to Google's consent page for the calendar, and back; the demo can't, and says what it would do. */
function useAllow() {
  const demo = useDemo();
  const [busy, setBusy] = useState(false);
  const allow = (a: Account) => {
    if (demo) return void toast("The demo can't connect to Google", { description: "In Tern, this opens Google's consent page for the calendar." });
    setBusy(true);
    void allowCalendar(a.id).finally(() => setBusy(false));
  };
  return { allow, busy };
}

export function AllowButton({ account, className }: { account: Account; className?: string }) {
  const { allow, busy } = useAllow();
  return (
    <Button size="sm" variant="outline" className={className} disabled={busy} onClick={() => allow(account)}>
      {busy && <Loader2Icon className="animate-spin" />} Allow calendar access
    </Button>
  );
}

// ---------- week ----------

/** Where an event sits in its day: from the top, and across as a share of the day plus pixels. */
type Placed = { e: CalEvent; top: number; height: number; /** How much of it shows above the first one lying on it. */ room: number; left: number; leftPx: number; width: number; widthPx: number; z: number };
/** An event that starts this long after the ones it overlaps sits on top of them, indented, rather than beside them. */
const CASCADE_AFTER = 30 * 60_000;
const INDENT = 14;

/**
 * One day's timed events. Ones that start together sit side by side, each as wide as the columns to its right leave
 * free; one that starts well after those it overlaps lies on top of them, indented, so both keep their width.
 */
export function layoutDay(day: number, events: CalEvent[]): Placed[] {
  const end = addDays(day, 1);
  const segs = events
    .filter((e) => !e.all_day && e.start < end && e.end > day)
    .map((e) => ({ e, s: Math.max(e.start, day), t: Math.min(Math.max(e.end, e.start + 15 * 60_000), end) }))
    .sort((a, b) => a.s - b.s || b.t - a.t);
  type Seg = (typeof segs)[number] & { col: number; depth: number; host: Seg | null; right: number };
  const out: Placed[] = [];
  let cluster: Seg[] = [];
  let clusterEnd = -Infinity;
  const flush = () => {
    const cols = Math.max(0, ...cluster.map((c) => c.col)) + 1;
    // each widens into the columns to its right that nothing it overlaps starts in (ones lying on others included), and one
    // on top no further than what it lies on; a host comes before what lies on it
    for (const c of cluster) {
      c.right = c.col + 1;
      while (c.right < cols && !cluster.some((o) => o.col === c.right && o.s < c.t && o.t > c.s)) c.right++;
      if (c.host) c.right = Math.min(c.right, c.host.right);
    }
    cluster.forEach((c, i) => {
      const top = clockHours(c.s, day) * HOUR;
      const height = Math.max(clockHours(c.t, day) * HOUR - top, 18);
      const onTop = cluster.find((o) => o.host === c);
      out.push({
        e: c.e, top, height, room: onTop ? clockHours(onTop.s, day) * HOUR - top : height,
        left: (c.col / cols) * 100, leftPx: 2 + c.depth * INDENT, width: ((c.right - c.col) / cols) * 100, widthPx: -4 - c.depth * INDENT, z: i + 1,
      });
    });
    cluster = [];
  };
  for (const s of segs) {
    if (s.s >= clusterEnd && cluster.length) flush();
    const under = cluster.filter((o) => o.s < s.t && o.t > s.s);
    let seg: Seg;
    if (under.length && under.every((o) => s.s - o.s >= CASCADE_AFTER)) {
      // lie on the rightmost, topmost of those it overlaps
      const host = under.reduce((a, b) => (b.col > a.col || (b.col === a.col && b.depth > a.depth) ? b : a));
      seg = { ...s, col: host.col, depth: host.depth + 1, host, right: 0 };
    } else {
      const ends: number[] = [];
      for (const c of cluster) ends[c.col] = Math.max(ends[c.col] ?? -Infinity, c.t);
      let col = ends.findIndex((t) => t <= s.s);
      if (col < 0) col = ends.length;
      seg = { ...s, col, depth: 0, host: null, right: 0 };
    }
    cluster.push(seg);
    clusterEnd = cluster.length === 1 ? s.t : Math.max(clusterEnd, s.t);
  }
  if (cluster.length) flush();
  return out;
}

/** All-day (and multi-day) events as bars across the days laid out (a week unless said), packed into as few rows as fit. */
export function layoutAllDay(from: number, events: CalEvent[], days = 7) {
  const to = addDays(from, days);
  const rows: number[][] = [];
  const bars: { e: CalEvent; a: number; b: number; row: number }[] = [];
  for (const e of events.filter((e) => e.all_day)) {
    const [s, t] = daySpan(e);
    if (t <= from || s >= to) continue;
    const a = Math.round((Math.max(s, from) - from) / DAY), b = Math.round((Math.min(t, to) - from) / DAY);
    let row = rows.findIndex((r) => r.every((x) => x < a || x >= b));
    if (row < 0) row = rows.push([]) - 1;
    for (let i = a; i < b; i++) rows[row].push(i);
    bars.push({ e, a, b, row });
  }
  return { bars, rows: rows.length };
}

/** The hours' column, fixed at the left while the days scroll under it. */
const GUTTER = 52;

/**
 * The days side by side, scrolling sideways through as many as you like: by trackpad, shift and the wheel, or a
 * finger, coming to rest on a day's edge. The hours stay put at the left; the days' names and the all-day row stay
 * at the top as you scroll down, and go sideways with the days.
 */
function Week({ from, to, events, cals, loading }: { from: number; to: number; events: CalEvent[]; cals: Map<string, Calendar>; loading: boolean }) {
  const total = daysBetween(from, to);
  const days = useMemo(() => Array.from({ length: total }, (_, i) => addDays(from, i)), [from, total]);
  const { anchor, cols, today: backToNow, selected, select, openDraft } = useCal();
  const now = useNow();
  const scroller = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const w = width > GUTTER ? (width - GUTTER) / cols : 0;
  const allDay = useMemo(() => layoutAllDay(from, events, total), [from, events, total]);
  const placed = useMemo(() => days.map((d) => layoutDay(d, events)), [days, events]);
  const allDayHeight = Math.max(26, allDay.rows * 22 + 6);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // down (first, so it doesn't stop a glide sideways): land on the working day, from just before now with today on screen, from the morning without; again on
  // Today; and stay there while what's above settles (a notice coming in shrinks the grid), until you scroll yourself
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const s = useCal.getState();
    const [a, b] = visible(s.anchor, "week", s.cols);
    const t = Date.now();
    const land = () => {
      const y = Math.min(el.scrollHeight - el.clientHeight, t >= a && t < b ? Math.max(0, (clockHours(t, startOfDay(t)) - 2) * HOUR) : 7.5 * HOUR);
      // only when it moves: setting it at all would stop the grid gliding sideways
      if (Math.abs(el.scrollTop - y) > 1) el.scrollTop = y;
    };
    land();
    const ro = new ResizeObserver(land);
    ro.observe(el);
    const mine = () => ro.disconnect();
    el.addEventListener("wheel", mine, { once: true, passive: true });
    el.addEventListener("pointerdown", mine, { once: true });
    return () => {
      ro.disconnect();
      el.removeEventListener("wheel", mine);
      el.removeEventListener("pointerdown", mine);
    };
  }, [backToNow]);

  // sideways: the first day on screen is the store's anchor. A scroll of yours that comes to rest sets it; the
  // buttons, keys and Today set it and the grid glides there
  const latest = useRef({ from, total, w });
  latest.current = { from, total, w };
  const left = useRef(0);
  const restedOn = useRef<number | null>(null);
  /** Where the grid is gliding to, from a button or a key, and till when: until it's there, it isn't at rest. */
  const glide = useRef<{ to: number; until: number } | null>(null);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const rest = () => {
      const g = glide.current;
      if (g && Math.abs(el.scrollLeft - g.to) > 1 && performance.now() < g.until) return;
      glide.current = null;
      const { from, total, w } = latest.current;
      const s = useCal.getState();
      const day = dayAt(from, total, s.cols, el.scrollLeft, w);
      if (w && day !== s.anchor) {
        restedOn.current = day;
        s.setAnchor(day);
      }
    };
    const onScroll = () => {
      left.current = el.scrollLeft;
      // where scrollend isn't, a pause in scrolling stands in for it
      if (!("onscrollend" in window)) {
        clearTimeout(timer);
        timer = setTimeout(rest, 150);
      }
    };
    // a scroll of yours takes over from a glide
    const yours = () => (glide.current = null);
    el.addEventListener("scroll", onScroll, { passive: true });
    el.addEventListener("scrollend", rest);
    for (const t of ["wheel", "touchstart", "pointerdown"]) el.addEventListener(t, yours, { passive: true });
    return () => {
      clearTimeout(timer);
      el.removeEventListener("scroll", onScroll);
      el.removeEventListener("scrollend", rest);
      for (const t of ["wheel", "touchstart", "pointerdown"]) el.removeEventListener(t, yours);
    };
  }, []);
  const laidOut = useRef<{ from: number; w: number } | null>(null);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !w) return;
    const target = daysBetween(from, anchor) * w;
    const prev = laidOut.current;
    laidOut.current = { from, w };
    const rested = restedOn.current === anchor;
    restedOn.current = null;
    // first, or the width or the columns changed: straight there
    if (!prev || prev.w !== w) {
      glide.current = null;
      return void (el.scrollLeft = left.current = target);
    }
    // the days laid out moved on by a week or more: what's on screen stays where it was
    if (prev.from !== from) el.scrollLeft = left.current = left.current + daysBetween(from, prev.from) * w;
    if (!rested && Math.abs(el.scrollLeft - target) > 1) {
      glide.current = { to: target, until: performance.now() + 1000 };
      el.scrollTo({ left: target, behavior: "smooth" });
    }
  }, [from, anchor, w]);

  const weekend = (d: number) => [0, 6].includes(new Date(d).getDay());
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scroller}
        data-calendar-grid
        className="scroll-thin min-h-0 flex-1 overflow-auto overscroll-x-contain"
        // rests on a day's edge; j/k scroll an event clear of the days' names and the all-day row
        style={{ scrollSnapType: "x mandatory", scrollPaddingLeft: GUTTER, scrollPaddingTop: 40 + allDayHeight + 2 }}
      >
        <div className="relative" style={{ width: w ? GUTTER + total * w : "100%" }}>
          <div className="sticky top-0 z-30 bg-background">
            <div className="flex h-10 border-b">
              <div className="sticky left-0 z-30 shrink-0 bg-background" style={{ width: GUTTER }} />
              {days.map((d) => {
                const today = sameDay(d, now);
                return (
                  <div key={d} className={cn("flex shrink-0 items-center gap-1.5 overflow-hidden border-l px-2 text-[12px]", weekend(d) && "bg-muted/30")} style={{ width: w }}>
                    <span className={cn("text-muted-foreground", today && "text-foreground")}>{dayLabel(d, { weekday: "short" })}</span>
                    <span
                      className={cn(
                        "flex h-[22px] min-w-[22px] items-center justify-center rounded-full px-1 text-[13px] font-medium tabular-nums",
                        today ? "bg-foreground text-background" : d < startOfDay(now) ? "text-muted-foreground" : "text-foreground",
                      )}
                    >
                      {new Date(d).getDate()}
                    </span>
                  </div>
                );
              })}
            </div>
            {/* all-day row */}
            <div className="relative flex border-b" style={{ height: allDayHeight }}>
              <div className="sticky left-0 z-30 shrink-0 bg-background pt-1.5 pr-2 text-right text-[10px] text-muted-foreground/80" style={{ width: GUTTER }}>all-day</div>
              {days.map((d) => (
                <div key={d} className={cn("shrink-0 border-l", weekend(d) && "bg-muted/30")} style={{ width: w }} onDoubleClick={() => openDraft(allDayDraft(d))} />
              ))}
              {allDay.bars.map(({ e, a, b, row }) => (
                <EventChip
                  key={eventKey(e)}
                  e={e}
                  cal={calOf(cals, e)}
                  selected={selected === eventKey(e)}
                  onSelect={() => select(eventKey(e))}
                  past={daySpan(e)[1] <= startOfDay(now)}
                  style={{ position: "absolute", top: 3 + row * 22, height: 19, left: GUTTER + a * w + 2, width: (b - a) * w - 4 }}
                />
              ))}
            </div>
          </div>
          <div className="relative flex" style={{ height: 24 * HOUR }}>
            <div className="sticky left-0 z-20 shrink-0 bg-background" style={{ width: GUTTER }}>
              {Array.from({ length: 23 }, (_, h) => (
                <span key={h} className="absolute right-2 -translate-y-1/2 text-[10px] text-muted-foreground/80 tabular-nums" style={{ top: (h + 1) * HOUR }}>
                  {hourLabel(h + 1)}
                </span>
              ))}
            </div>
            {days.map((d, i) => {
              const today = sameDay(d, now);
              return (
                <div
                  key={d}
                  data-day={isoDay(d)}
                  // a stacking context of its own: its events stay under the hours and the days' names as they scroll by
                  className={cn("relative isolate shrink-0 snap-start border-l", weekend(d) && "bg-muted/30")}
                  style={{ width: w, backgroundImage: `repeating-linear-gradient(to bottom, transparent 0 ${HOUR - 1}px, var(--border) ${HOUR - 1}px ${HOUR}px)` }}
                  onClick={(ev) => {
                    if (ev.target !== ev.currentTarget) return;
                    const y = ev.clientY - ev.currentTarget.getBoundingClientRect().top;
                    const start = atClock(d, Math.floor(y / (HOUR / 2)) * 30);
                    openDraft({ start, end: start + 3600_000 });
                  }}
                >
                  {placed[i].map((p) => (
                    <EventChip
                      key={eventKey(p.e)}
                      e={p.e}
                      cal={calOf(cals, p.e)}
                      selected={selected === eventKey(p.e)}
                      onSelect={() => select(eventKey(p.e))}
                      past={p.e.end <= now}
                      style={{
                        position: "absolute",
                        top: p.top + 1,
                        height: p.height - 2,
                        left: `calc(${p.left}% + ${p.leftPx}px)`,
                        width: `calc(${p.width}% + ${p.widthPx}px)`,
                        zIndex: selected === eventKey(p.e) ? 30 : p.z,
                        // one lying on another keeps an edge of its own
                        ...(p.leftPx > 2 && { outline: "1.5px solid var(--background)" }),
                      }}
                      lines={Math.floor((p.room - 8) / 14)}
                    />
                  ))}
                  {today && (
                    <div aria-hidden className="pointer-events-none absolute right-0 left-0 z-40 h-px bg-brand" style={{ top: clockHours(now, d) * HOUR }}>
                      <span className="absolute -top-[3.5px] -left-[4px] size-2 rounded-full bg-brand" />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
      {loading && <Loader2Icon className="absolute right-4 bottom-3 size-4 animate-spin text-muted-foreground" />}
    </div>
  );
}

const allDayDraft = (d: number) => ({ allDay: true, startDate: isoDay(d), endDate: isoDay(d) });

function useNow() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/** How an event looks: its calendar's colour as a tint and a bar; your answer in the fill (dashed: not answered, striped: maybe, struck: no). */
function chipStyle(e: CalEvent, cal: Calendar | undefined): React.CSSProperties {
  const c = e.color || cal?.color || "#9e9e9e";
  const r = e.self_response;
  const busy = busyOnly(e, cal);
  return {
    "--c": c,
    background:
      r === "needsAction" || r === "declined"
        ? "var(--background)"
        : r === "tentative" || busy
          ? `repeating-linear-gradient(135deg, color-mix(in oklch, var(--c) ${busy ? 10 : 20}%, var(--background)) 0 5px, color-mix(in oklch, var(--c) ${busy ? 4 : 9}%, var(--background)) 5px 10px)`
          : "color-mix(in oklch, var(--c) 20%, var(--background))",
    color: "color-mix(in oklch, var(--c) 38%, var(--foreground))",
  } as React.CSSProperties;
}

function EventChip({
  e, cal, selected, onSelect, past, style, lines = 1,
}: { e: CalEvent; cal?: Calendar; selected: boolean; onSelect: () => void; past: boolean; style: React.CSSProperties; /** The lines of text it has room for. */ lines?: number }) {
  const r = e.self_response;
  const compact = lines < 2;
  // what fits, most important first: the title, the time, then where
  const where = !!e.location && lines >= 4;
  const titleLines = Math.min(3, Math.max(1, lines - 1 - (where ? 1 : 0)));
  return (
    <button
      data-event={eventKey(e)}
      onClick={onSelect}
      aria-pressed={selected}
      aria-label={`${title(e)}, ${whenText(e, true)}${cal ? `, ${cal.name}` : ""}${r === "needsAction" ? ", not answered" : r === "declined" ? ", declined" : ""}`}
      className={cn(
        "group @container rounded-[5px] border border-l-[3px] border-transparent border-l-(--c) px-1.5 text-left leading-tight outline-none transition-[box-shadow,opacity] duration-100",
        "hover:shadow-[0_0_0_1px_color-mix(in_oklch,var(--c)_45%,transparent)] focus-visible:ring-2 focus-visible:ring-brand",
        r === "needsAction" && "border-dashed border-(--c)/70 border-l-solid",
        r === "declined" && "line-through decoration-1 opacity-55",
        past && r !== "declined" && "opacity-60",
        selected && "z-20 opacity-100 shadow-[0_0_0_1.5px_var(--c),0_6px_16px_-6px_rgb(0_0_0/0.25)]",
        compact ? "flex items-start gap-1 py-px leading-[15px]" : "py-[3px]",
        // clipped rather than hidden, so a bar's title can stay in sight while its first days scroll off
        e.all_day ? "overflow-clip" : "overflow-hidden",
      )}
      style={{ ...chipStyle(e, cal), ...style }}
    >
      {compact ? (
        <>
          <span className={cn("truncate text-[11.5px] font-medium", e.all_day && "sticky left-[58px]")}>{title(e)}</span>
          {!e.all_day && <span className="hidden shrink-0 text-[10.5px] tabular-nums opacity-70 @[7.5rem]:inline">{shortTime(e.start)}</span>}
        </>
      ) : (
        <>
          <span className="overflow-hidden text-[11.5px] font-medium [-webkit-box-orient:vertical] [display:-webkit-box]" style={{ WebkitLineClamp: titleLines }}>{title(e)}</span>
          <span className="mt-px block truncate text-[10.5px] tabular-nums opacity-70">
            {shortTime(e.start)} – {shortTime(e.end)}
          </span>
          {where && <span className="block truncate text-[10.5px] opacity-70">{e.location}</span>}
        </>
      )}
    </button>
  );
}

// ---------- agenda ----------

function Agenda({ from, to, events, cals }: { from: number; to: number; events: CalEvent[]; cals: Map<string, Calendar> }) {
  const { selected, select } = useCal();
  const now = useNow();
  const today = startOfDay(now);
  const days = useMemo(() => {
    const out: { day: number; events: CalEvent[] }[] = [];
    for (let d = from; d < to; d = addDays(d, 1)) {
      const on = events.filter((e) => {
        const [s, t] = daySpan(e);
        return s <= d && t > d;
      });
      if (on.length || d === today) out.push({ day: d, events: on });
    }
    return out;
  }, [from, to, events, today]);
  const scroller = useRef<HTMLDivElement>(null);
  // open on today (or the first day shown), once per range and once its events are in
  const landed = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || landed.current === from || !events.length) return;
    landed.current = from;
    const day = el.querySelector<HTMLElement>(`[data-agenda-day="${isoDay(Math.max(from, today))}"]`);
    el.scrollTop = day ? day.offsetTop - el.offsetTop : 0;
  }, [from, events]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!days.length)
    return <div className="flex flex-1 items-center justify-center text-[13px] text-muted-foreground">Nothing on these three weeks.</div>;
  return (
    <div ref={scroller} className="scroll-thin min-h-0 flex-1 overflow-y-auto pb-10">
      {days.map(({ day, events }) => (
        <section key={day} data-agenda-day={isoDay(day)} aria-label={dayLabel(day, { weekday: "long", day: "numeric", month: "long" })}>
          <h2 className="sticky top-0 z-10 flex h-8 items-center gap-2 border-b bg-background/95 px-4 text-[12px] backdrop-blur-sm">
            <span className={cn("font-medium", day < today && "text-muted-foreground")}>{dayLabel(day, { weekday: "long", day: "numeric", month: "long" })}</span>
            {day === today && <span className="rounded bg-foreground px-1.5 text-[10.5px] leading-4 font-medium text-background">Today</span>}
          </h2>
          {!events.length && <p className="px-4 py-3 text-[12.5px] text-muted-foreground">Nothing else today.</p>}
          {events.map((e) => {
            const cal = calOf(cals, e);
            const k = eventKey(e);
            const r = e.self_response;
            return (
              <button
                key={k}
                data-event={k}
                aria-pressed={selected === k}
                onClick={() => select(k)}
                className={cn(
                  "grid w-full grid-cols-[136px_12px_minmax(0,1fr)] items-center gap-2 border-b border-border/60 px-4 py-2 text-left outline-none hover:bg-accent/50 focus-visible:bg-accent",
                  selected === k && "bg-selected hover:bg-selected",
                  ((e.all_day ? daySpan(e)[1] <= today : e.end <= now) || r === "declined") && "text-muted-foreground",
                )}
              >
                <span className="text-[11.5px] whitespace-nowrap text-muted-foreground tabular-nums">
                  {e.all_day ? "All day" : sameDay(e.start, day) ? `${time(e.start)} – ${time(e.end)}` : `until ${time(e.end)}`}
                </span>
                <span
                  className={cn("size-2.5 rounded-[3px]", r === "needsAction" && "border-[1.5px] bg-transparent!")}
                  style={{ background: e.color || cal?.color, borderColor: e.color || cal?.color }}
                />
                <span className="flex min-w-0 items-baseline gap-2">
                  <span className={cn("truncate text-[13px] font-medium", r === "declined" && "line-through")}>{title(e)}</span>
                  {r === "needsAction" && <span className="shrink-0 text-[11px] text-muted-foreground">Not answered</span>}
                  {r === "tentative" && <span className="shrink-0 text-[11px] text-muted-foreground">Maybe</span>}
                  <span className="ml-auto truncate text-[11.5px] text-muted-foreground">{[e.location, cal?.name].filter(Boolean).join(" · ")}</span>
                </span>
              </button>
            );
          })}
        </section>
      ))}
    </div>
  );
}

// ---------- the right pane ----------

function TodayPane({ events, cals, onClose }: { events: CalEvent[]; cals: Map<string, Calendar>; onClose?: () => void }) {
  const now = useNow();
  // today's events, even with another week on screen
  const { data } = useEvents(startOfDay(now), addDays(startOfDay(now), 1));
  const rest = (data?.events ?? [])
    // all-day events come a day either side, for other time zones: keep today's
    .filter((e) => (e.all_day ? daySpan(e)[0] <= startOfDay(now) && daySpan(e)[1] > startOfDay(now) : e.end > now) && e.self_response !== "declined")
    .sort(byTime);
  const unanswered = events.filter((e) => e.self_response === "needsAction" && answerable(e, calOf(cals, e)) && (e.all_day || e.end > now));
  const select = useCal((s) => s.select);
  const reveal = useCal((s) => s.reveal);
  const go = (e: CalEvent) => {
    reveal(order(e));
    select(eventKey(e));
  };
  return (
    <>
      <header className={cn("flex h-12 shrink-0 items-center border-b", onClose ? "pr-2 pl-4" : "px-4")}>
        <h2 className="text-[13px] font-semibold">Today</h2>
        <span className="ml-2 min-w-0 flex-1 truncate text-[12px] text-muted-foreground">{dayLabel(now, { weekday: "long", day: "numeric", month: "long" })}</span>
        {onClose && (
          <IconButton label="Close" kbd="Esc" onClick={onClose}>
            <XIcon />
          </IconButton>
        )}
      </header>
      <div className="scroll-thin min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4">
        <section>
          <h3 className="mb-1.5 text-[11px] font-medium text-muted-foreground">{rest.length ? "Still to come" : "Up next"}</h3>
          {rest.length ? (
            <ul className="space-y-px">
              {rest.map((e) => (
                <PaneRow key={eventKey(e)} e={e} cal={calOf(cals, e)} onClick={() => go(e)} now={now} />
              ))}
            </ul>
          ) : (
            <p className="text-[12.5px] text-muted-foreground">Nothing else today.</p>
          )}
        </section>
        {!!unanswered.length && (
          <section>
            <h3 className="mb-1.5 text-[11px] font-medium text-muted-foreground">Waiting for your answer</h3>
            <ul className="space-y-px">
              {unanswered.map((e) => (
                <PaneRow key={eventKey(e)} e={e} cal={calOf(cals, e)} onClick={() => go(e)} now={now} withDay />
              ))}
            </ul>
          </section>
        )}
      </div>
      <footer className="grid shrink-0 grid-cols-2 gap-x-3 gap-y-1 border-t px-4 py-3 text-[11px] text-muted-foreground tabular-nums">
        {[["J K", "events"], ["← →", "days"], ["T", "today"], ["1–5 7", "days shown"], ["W A", "days, agenda"], ["C", "new event"], ["Y M N", "answer"]].map(([k, l]) => (
          <span key={k} className="flex items-center gap-1.5">
            <span className="flex gap-0.5">{k.split(" ").map((x) => <kbd key={x}>{x}</kbd>)}</span>
            {l}
          </span>
        ))}
      </footer>
    </>
  );
}

function PaneRow({ e, cal, onClick, now, withDay }: { e: CalEvent; cal?: Calendar; onClick: () => void; now: number; withDay?: boolean }) {
  const on = !e.all_day && e.start <= now && e.end > now;
  return (
    <li>
      <button onClick={onClick} className="flex w-full items-start gap-2.5 rounded-md px-2 py-1.5 text-left outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-brand">
        <span className="mt-[3px] h-3.5 w-[3px] shrink-0 rounded-full" style={{ background: e.color || cal?.color }} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium">{title(e)}</span>
          <span className="block truncate text-[11px] text-muted-foreground tabular-nums">
            {withDay ? `${dayLabel(order(e), { weekday: "short", day: "numeric", month: "short" })} · ` : ""}
            {e.all_day ? "All day" : on ? `now · until ${time(e.end)}` : `${time(e.start)} – ${time(e.end)}`}
          </span>
        </span>
      </button>
    </li>
  );
}

const RESPONSE_ICON: Record<Response, typeof CheckIcon> = { accepted: CheckIcon, tentative: HelpCircleIcon, declined: XIcon, needsAction: CircleIcon };
const RESPONSE_WORD: Record<Response, string> = { accepted: "Going", tentative: "Maybe", declined: "Not going", needsAction: "Hasn't answered" };

/** Google sends descriptions as text or as a little HTML; show it as text. */
function plain(s: string) {
  if (!/<[a-z][\s\S]*>/i.test(s)) return s;
  const doc = new DOMParser().parseFromString(s.replace(/<br\s*\/?>/gi, "\n").replace(/<\/p>/gi, "\n"), "text/html");
  return (doc.body.textContent ?? "").replace(/\n{3,}/g, "\n\n").trim();
}

function EventPane({ event: e, cal, onClose }: { event: CalEvent; cal?: Calendar; onClose: () => void }) {
  const { data } = useAccounts();
  const account = data?.accounts.find((a) => a.id === e.account_id);
  const respond = useRespond();
  const busy = busyOnly(e, cal);
  const reason = cal ? viewOnlyReason(cal) : "";
  const guests = [...e.attendees].sort((a, b) => Number(!!b.organizer) - Number(!!a.organizer));
  const answers = guests.reduce((m, g) => ((m[g.response] = (m[g.response] ?? 0) + 1), m), {} as Record<string, number>);
  return (
    <>
      <header className="flex h-12 shrink-0 items-center gap-2 border-b pr-2 pl-4">
        <span className="size-2.5 shrink-0 rounded-[3px]" style={{ background: e.color || cal?.color }} />
        <span className="min-w-0 flex-1 truncate text-[12px] text-muted-foreground">{cal ? calName(cal, account) : e.calendar_id}</span>
        <IconButton label="Close" kbd="Esc" onClick={onClose}>
          <XIcon />
        </IconButton>
      </header>
      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <h2 className={cn("text-[17px] leading-snug font-semibold tracking-tight text-balance", e.self_response === "declined" && "text-muted-foreground line-through")}>
          {title(e)}
        </h2>
        <p className="mt-1 text-[12.5px] text-muted-foreground">{whenText(e, true)}</p>
        {e.recurring_id && (
          <p className="mt-1 flex items-center gap-1.5 text-[12px] text-muted-foreground">
            <RepeatIcon className="size-3" /> Repeats
          </p>
        )}
        {busy && <p className="mt-3 text-[12.5px] text-muted-foreground">{cal?.name ?? "They"} shared only when they're busy, not what.</p>}

        {e.self_response && answerable(e, cal) && (
          <div className="mt-4">
            <div className="mb-1.5 text-[11px] font-medium text-muted-foreground">Going?</div>
            <Rsvp value={e.self_response} pending={respond.isPending} onChange={(r) => respond.mutate({ event: e, response: r })} />
            {e.recurring_id && <p className="mt-1.5 text-[11.5px] text-muted-foreground">Your answer goes for every time it repeats.</p>}
          </div>
        )}

        <div className="mt-4 space-y-2 text-[12.5px]">
          {e.meet && (
            <a href={e.meet} target="_blank" rel="noreferrer" className="flex items-center gap-2 font-medium text-foreground underline-offset-2 hover:underline">
              <VideoIcon className="size-3.5 text-muted-foreground" /> Join with Google Meet
            </a>
          )}
          {e.location && (
            <p className="flex items-start gap-2">
              <MapPinIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 break-words">{e.location}</span>
            </p>
          )}
        </div>

        {!!guests.length && (
          <section className="mt-5">
            <h3 className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
              <UsersIcon className="size-3" /> {guests.length} {guests.length === 1 ? "guest" : "guests"}
              <span className="font-normal">
                · {[answers.accepted && `${answers.accepted} yes`, answers.tentative && `${answers.tentative} maybe`, answers.declined && `${answers.declined} no`, answers.needsAction && `${answers.needsAction} awaiting`].filter(Boolean).join(", ")}
              </span>
            </h3>
            <ul className="space-y-1">
              {guests.map((g) => {
                const Icon = RESPONSE_ICON[g.response];
                return (
                  <li key={g.email} className="flex items-center gap-2 text-[12.5px]">
                    <Avatar person={g} size={20} />
                    <span className="min-w-0 flex-1 truncate">
                      {g.self ? "You" : displayName(g)}
                      {g.organizer && <span className="text-muted-foreground"> · organizer</span>}
                      {g.optional && <span className="text-muted-foreground"> · optional</span>}
                    </span>
                    <Tooltip label={RESPONSE_WORD[g.response]}>
                      <Icon aria-label={RESPONSE_WORD[g.response]} className={cn("size-3.5 shrink-0", g.response === "accepted" ? "text-foreground" : "text-muted-foreground", g.response === "needsAction" && "size-2.5")} />
                    </Tooltip>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {e.description && <p className="mt-5 text-[12.5px] leading-relaxed break-words whitespace-pre-wrap text-muted-foreground">{plain(e.description)}</p>}
      </div>
      <footer className="shrink-0 space-y-1.5 border-t px-4 py-3 text-[11.5px] text-muted-foreground">
        <p className="truncate">
          {cal ? KIND_LABEL[cal.kind] : "Calendar"} · {account?.email}
        </p>
        {reason && (
          <p className="flex items-start gap-1.5 text-foreground/80">
            {cal?.kind === "subscribed" ? <RssIcon className="mt-px size-3 shrink-0" /> : <LockIcon className="mt-px size-3 shrink-0" />}
            <span>View only. {reason}.</span>
          </p>
        )}
        {e.link && (
          <a href={e.link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline-offset-2 hover:text-foreground hover:underline">
            Open in Google Calendar <ExternalLinkIcon className="size-3" />
          </a>
        )}
      </footer>
    </>
  );
}

/** Yes / Maybe / No: your answer filled in, keys on the tooltips. */
export function Rsvp({ value, onChange, pending, disabled }: { value: Response | null; onChange: (r: Response) => void; pending?: boolean; disabled?: boolean }) {
  return (
    <div role="radiogroup" aria-label="Going?" className="inline-flex rounded-lg border p-0.5">
      {RESPONSES.map((r) => (
        <Tooltip key={r.value} label={r.label} kbd={r.key}>
          <button
            role="radio"
            aria-checked={value === r.value}
            disabled={disabled || pending}
            onClick={() => value !== r.value && onChange(r.value)}
            className={cn(
              "h-7 min-w-[52px] rounded-md px-2.5 text-[12.5px] font-medium text-muted-foreground transition-colors duration-100 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50",
              value === r.value && "bg-foreground text-background hover:text-background",
            )}
          >
            {r.label}
          </button>
        </Tooltip>
      ))}
    </div>
  );
}

// ---------- keys ----------

/** How far ← and → go: a day in the grid, or with shift the days it shows; a week in the agenda. */
export const step = (s: { mode: CalMode; cols: Columns }, shift: boolean) => (s.mode === "agenda" ? 7 : shift ? s.cols : 1);

function useCalendarKeys(events: CalEvent[], cals: Map<string, Calendar>) {
  const latest = useRef(events);
  latest.current = events;
  const calsRef = useRef(cals);
  calsRef.current = cals;
  const respond = useRespond();
  const respondRef = useRef(respond);
  respondRef.current = respond;
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const el = ev.target as HTMLElement;
      if (ev.metaKey || ev.ctrlKey || ev.altKey || el.closest("input, textarea, select, [contenteditable=true], [role=dialog], [role=menu]")) return;
      if (useStore.getState().view !== "calendar" || useStore.getState().paletteOpen) return;
      // the key after `g` goes somewhere (keyboard.ts), whichever of the two listeners hears it first
      if (ev.defaultPrevented || goingTo()) return;
      const s = useCal.getState();
      const events = latest.current;
      const i = events.findIndex((e) => eventKey(e) === s.selected);
      const now = Date.now();
      const move = (d: number) => {
        let next: CalEvent | undefined;
        if (i < 0) {
          // with nothing picked, start from the days on screen, not the weeks loaded around them
          const [a, b] = visible(s.anchor, s.mode, s.cols);
          const shown = events.filter((e) => {
            const [from, to] = daySpan(e);
            return from < b && to > a;
          });
          next = d > 0 ? (shown.find((e) => (e.all_day ? daySpan(e)[1] > now : e.end > now)) ?? shown[0]) : shown.at(-1);
        }
        else next = events[Math.max(0, Math.min(events.length - 1, i + d))];
        if (!next) return;
        s.select(eventKey(next));
        requestAnimationFrame(() => document.querySelector(`[data-event="${CSS.escape(eventKey(next))}"]`)?.scrollIntoView({ block: "nearest" }));
      };
      const answer = (r: Response) => {
        const cur = events[i];
        if (cur && answerable(cur, calOf(calsRef.current, cur)) && cur.self_response !== r) respondRef.current.mutate({ event: cur, response: r });
      };
      const handlers: Record<string, () => void> = {
        j: () => move(1),
        ArrowDown: () => move(1),
        k: () => move(-1),
        ArrowUp: () => move(-1),
        // the grid goes a day at a time (with shift, the days it shows); the agenda a week
        ArrowLeft: () => (s.select(null), s.setAnchor(addDays(s.anchor, -step(s, ev.shiftKey)))),
        ArrowRight: () => (s.select(null), s.setAnchor(addDays(s.anchor, step(s, ev.shiftKey)))),
        t: () => s.goToday(),
        w: () => s.setMode("week"),
        a: () => s.setMode("agenda"),
        c: () => s.openDraft(),
        Escape: () => s.select(null),
        Enter: () => i < 0 && move(1),
        o: () => i < 0 && move(1),
        y: () => answer("accepted"),
        m: () => answer("tentative"),
        n: () => answer("declined"),
        ...Object.fromEntries(COLUMN_CHOICES.map((n) => [String(n), () => (s.setCols(n), s.setMode("week"))])),
      };
      // Enter on a focused event or button is its own click
      if (ev.key === "Enter" && el.closest("button, a[href]")) return;
      const h = handlers[ev.key];
      if (h) {
        ev.preventDefault();
        h();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

// ---------- quick add ----------

const LAST_CAL = "tern-calendar-last";
const pad = (n: number) => String(n).padStart(2, "0");
const hhmm = (ms: number) => `${pad(new Date(ms).getHours())}:${pad(new Date(ms).getMinutes())}`;
const at = (day: string, t: string) => {
  const [h, m] = t.split(":").map(Number);
  return atClock(fromIsoDay(day), h * 60 + m);
};
/** The next half hour, an hour long: what `c` starts from. */
function nextSlot(anchor: number) {
  const now = Date.now();
  const base = sameDay(anchor, now) || startOfWeek(anchor) === startOfWeek(now) ? now : anchor + 9 * 3600_000;
  const start = Math.ceil(base / 1800_000) * 1800_000;
  return { start, end: start + 3600_000 };
}

function QuickAdd() {
  const { draft, closeDraft, anchor } = useCal();
  const open = !!draft;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && closeDraft()}>
      <DialogContent className="gap-0 p-0 sm:max-w-[460px]" aria-describedby={undefined}>
        {draft && <QuickAddForm key={JSON.stringify(draft)} draft={{ ...nextSlot(anchor), ...draft }} onDone={closeDraft} />}
      </DialogContent>
    </Dialog>
  );
}

function QuickAddForm({ draft, onDone }: { draft: Partial<import("@/lib/calendar").NewEvent> & { start: number; end: number }; onDone: () => void }) {
  const { data } = useCalendars();
  const { data: acc } = useAccounts();
  const writable = (data?.calendars ?? []).filter((c) => c.writable);
  const byAccount = (acc?.accounts ?? []).map((a) => ({ a, cals: writable.filter((c) => c.account_id === a.id) })).filter((g) => g.cals.length);
  const remembered = (() => {
    try {
      return localStorage.getItem(LAST_CAL);
    } catch {
      return null;
    }
  })();
  const initial =
    writable.find((c) => draft.calendarId && c.id === draft.calendarId && c.account_id === draft.accountId) ??
    writable.find((c) => calendarKey(c) === remembered) ??
    writable.find((c) => c.kind === "primary") ??
    writable[0];
  const [cal, setCal] = useState<Calendar | undefined>(initial);
  useEffect(() => setCal((c) => c ?? initial), [initial]);
  const [summary, setSummary] = useState(draft.summary ?? "");
  const [allDay, setAllDay] = useState(!!draft.allDay);
  const [day, setDay] = useState(draft.startDate ?? isoDay(draft.start));
  const [lastDay, setLastDay] = useState(draft.endDate ?? draft.startDate ?? isoDay(draft.start));
  const [from, setFrom] = useState(hhmm(draft.start));
  const [to, setTo] = useState(hhmm(draft.end));
  const qc = useQueryClient();
  const { reveal, select } = useCal();

  const start = at(day, from);
  let end = at(day, to);
  if (!allDay && end <= start) end = addDays(end, 1); // 23:00 – 00:30 ends the next day
  const create = useMutation({
    mutationFn: () =>
      calApi.create({
        accountId: cal!.account_id, calendarId: cal!.id, summary, start, end, allDay,
        startDate: day, endDate: lastDay < day ? day : lastDay, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      }),
    onSuccess: ({ event }) => {
      try {
        localStorage.setItem(LAST_CAL, calendarKey(cal!));
      } catch {}
      toast.success(`Added to ${cal!.name}`, { description: `${summary.trim()} · ${whenText(event, true)}` });
      void qc.invalidateQueries({ queryKey: ["calendar"] });
      reveal(order(event));
      select(eventKey(event));
      onDone();
    },
  });
  const submit = (ev?: React.FormEvent) => {
    ev?.preventDefault();
    if (cal && summary.trim() && !create.isPending) create.mutate();
  };

  if (!writable.length)
    return (
      <div className="space-y-3 p-5">
        <DialogTitle>New event</DialogTitle>
        <p className="text-[13px] text-muted-foreground">
          There's no calendar Tern can add to yet. Allow calendar access for an account from the calendar, then try again.
        </p>
      </div>
    );

  const field = "h-8 rounded-md border bg-transparent px-2 text-[12.5px] tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-brand dark:[color-scheme:dark]";
  return (
    <form onSubmit={submit} onKeyDown={(e) => e.key === "Enter" && (e.metaKey || e.ctrlKey) && submit()}>
      <div className="px-5 pt-5 pb-4">
        <DialogTitle className="sr-only">New event</DialogTitle>
        <input
          autoFocus
          aria-label="Title"
          value={summary}
          onChange={(e) => setSummary(e.target.value)}
          placeholder="New event"
          className="w-full bg-transparent pr-6 text-[17px] font-semibold tracking-tight outline-none placeholder:text-muted-foreground/60"
        />
        <div className="mt-4 flex flex-wrap items-center gap-2 text-[12.5px]">
          <input type="date" aria-label={allDay ? "First day" : "Day"} required value={day} onChange={(e) => (setDay(e.target.value), lastDay < e.target.value && setLastDay(e.target.value))} className={field} />
          {allDay ? (
            <>
              <span className="text-muted-foreground">to</span>
              <input type="date" aria-label="Last day" required min={day} value={lastDay} onChange={(e) => setLastDay(e.target.value)} className={field} />
            </>
          ) : (
            <>
              <input type="time" aria-label="Starts" required step={300} value={from} onChange={(e) => {
                // keep the length when the start moves
                const len = at(day, to) - at(day, from);
                setFrom(e.target.value);
                if (len > 0 && e.target.value) setTo(hhmm(at(day, e.target.value) + len));
              }} className={field} />
              <span className="text-muted-foreground">–</span>
              <input type="time" aria-label="Ends" required step={300} value={to} onChange={(e) => setTo(e.target.value)} className={field} />
            </>
          )}
          <label className="ml-1 flex items-center gap-1.5 text-muted-foreground select-none">
            <input type="checkbox" checked={allDay} onChange={(e) => setAllDay(e.target.checked)} className="size-3.5 accent-foreground" />
            All day
          </label>
        </div>
        <div className="mt-3 flex items-center gap-2 text-[12.5px]">
          <span className="w-[70px] text-muted-foreground">Calendar</span>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md border px-2 text-left outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-brand">
                <span className="size-2.5 shrink-0 rounded-[3px]" style={{ background: cal?.color }} />
                <span className="truncate">{cal && calName(cal, acc?.accounts.find((a) => a.id === cal.account_id))}</span>
                <span className="truncate text-muted-foreground">{acc?.accounts.find((a) => a.id === cal?.account_id)?.email}</span>
                <ChevronDownIcon className="ml-auto size-3.5 shrink-0 text-muted-foreground" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-[var(--radix-dropdown-menu-trigger-width)]">
              {byAccount.map(({ a, cals }) => (
                <div key={a.id}>
                  <DropdownMenuLabel className="text-[11px] font-medium text-muted-foreground">{a.email}</DropdownMenuLabel>
                  {cals.map((c) => (
                    <DropdownMenuItem key={calendarKey(c)} onSelect={() => setCal(c)}>
                      <span className="size-2.5 shrink-0 rounded-[3px]" style={{ background: c.color }} />
                      <span className="truncate">{calName(c, a)}</span>
                      {cal && calendarKey(c) === calendarKey(cal) && <CheckIcon className="ml-auto" />}
                    </DropdownMenuItem>
                  ))}
                </div>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <p className="mt-2 pl-[78px] text-[11.5px] text-muted-foreground">Only calendars you can add to. Subscribed and view-only ones aren't listed.</p>
        {create.error && <p className="mt-3 text-[12.5px] text-destructive">{create.error.message}</p>}
      </div>
      <footer className="flex items-center justify-end gap-2 border-t px-5 py-3">
        <span className="mr-auto text-[11.5px] text-muted-foreground">
          <kbd>⌘</kbd> <kbd>↵</kbd> to add
        </span>
        <Button type="button" variant="ghost" size="sm" onClick={onDone}>Cancel</Button>
        <Button size="sm" disabled={!summary.trim() || !cal || create.isPending}>
          {create.isPending && <Loader2Icon className="animate-spin" />} Add event
        </Button>
      </footer>
    </form>
  );
}

// ---------- in the sidebar ----------

/** Every calendar of every account, on/off, by account; view-only ones say so. */
export function CalendarList() {
  const { data } = useCalendars();
  const { data: acc } = useAccounts();
  const setShown = useSetShown();
  const { allow } = useAllow();
  const cals = data?.calendars ?? [];
  return (
    <div className="space-y-4">
      {(acc?.accounts ?? []).map((a) => {
        const mine = cals.filter((c) => c.account_id === a.id);
        const state = calendarOf(a);
        return (
          <div key={a.id}>
            <div className="mb-1 flex items-center gap-1.5 px-2 text-[11px] font-medium text-muted-foreground">
              <span className="truncate">{a.email}</span>
              {state.granted && state.status === "syncing" && <Loader2Icon className="size-3 shrink-0 animate-spin" />}
            </div>
            {!state.granted ? (
              <button
                onClick={() => allow(a)}
                className="flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-[12.5px] text-muted-foreground outline-none hover:bg-accent/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand"
              >
                <PlusIcon className="size-3.5" /> Allow calendar access
              </button>
            ) : !mine.length ? (
              <p className="px-2 py-1 text-[12px] text-muted-foreground">{state.status === "error" ? "Couldn't sync" : "Syncing…"}</p>
            ) : (
              <ul className="space-y-px">
                {mine.map((c) => {
                  const reason = viewOnlyReason(c);
                  return (
                    <li key={c.id} className="group flex h-7 items-center gap-2 rounded-md px-2 text-[13px] hover:bg-accent/60">
                      <label className="flex min-w-0 flex-1 cursor-default items-center gap-2">
                        <input
                          type="checkbox"
                          checked={!!c.shown}
                          onChange={(e) => setShown.mutate({ cal: c, shown: e.target.checked })}
                          className="peer sr-only"
                        />
                        <span
                          aria-hidden
                          className="flex size-3.5 shrink-0 items-center justify-center rounded-[4px] border-[1.5px] transition-colors duration-100 peer-focus-visible:ring-2 peer-focus-visible:ring-brand"
                          style={{ borderColor: c.color, background: c.shown ? c.color : "transparent" }}
                        >
                          {!!c.shown && <CheckIcon className="size-2.5 text-white" strokeWidth={3.5} />}
                        </span>
                        <span className={cn("truncate", c.shown ? "text-foreground" : "text-muted-foreground")} title={c.description || c.name}>
                          {calName(c, a)}
                        </span>
                      </label>
                      {reason && (
                        <Tooltip label={`View only. ${reason}.`} side="right">
                          <span role="img" aria-label={`View only: ${reason}`} className="flex shrink-0 text-muted-foreground/80">
                            {c.kind === "subscribed" ? <RssIcon className="size-3" /> : <LockIcon className="size-3" />}
                          </span>
                        </Tooltip>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}
