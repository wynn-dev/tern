import { useQuery } from "@tanstack/react-query";
import { ChevronLeftIcon, ChevronRightIcon, CornerDownLeftIcon, XIcon } from "lucide-react";
import { Dialog } from "radix-ui";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api";
import { addDays, calApi, clockHours, dayLabel, hourLabel, shortTime, startOfDay, time, type Calendar } from "@/lib/calendar";
import { busyRanges, coverage, FIRST_HOUR, HALF_HOUR, offerText, ROWS, slotStart, slotState, suggestedColumn } from "@/lib/offer";
import { cn } from "@/lib/utils";
import { Button } from "./ui/button";
import { IconButton } from "./ui/icon-button";
import { Tooltip } from "./ui/tooltip";

const connected = () => navigator.onLine !== false;

// Keep the index, reader and editor mounted and unmoved behind this week. The only value
// that can come back to the editor is plain text built from a timestamp, never an event.
export function OfferTime({ sender, subject, text, docked, finish, openCalendar }: {
  sender: string; subject: string; text: string; docked: boolean; finish: (text?: string) => void; openCalendar: () => void;
}) {
  const [now, setNow] = useState(Date.now);
  const [online, setOnline] = useState(connected);
  const confirming = useRef<symbol | null>(null);
  const [previous, setPrevious] = useState<Calendar[]>([]);
  const [today] = useState(() => startOfDay(now));
  const [week, setWeek] = useState(0);
  const first = addDays(today, week * 7);
  // Formatting every cell on every key repeat costs more than a frame.
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(first, i)), [first]);
  const labels = useMemo(() => days.map((day) => dayLabel(day)), [days]);
  const weekdays = useMemo(() => days.map((day) => dayLabel(day, { weekday: "long" })), [days]);
  const times = useMemo(() => Array.from({ length: ROWS }, (_, j) => time(slotStart(first, 0, j))), [first]);
  const [col, setCol] = useState(() => suggestedColumn(today, subject, text));
  const [row, setRow] = useState(() => col ? 0 : Math.min(ROWS - 1, Math.max(0, Math.floor((clockHours(now, today) - FIRST_HOUR) * 2) + 1)));
  const grid = useRef<HTMLDivElement>(null);
  const scopeId = useId();
  const id = `slot-${col}-${row}`;
  const selected = useRef<HTMLDivElement>(null);
  const { data, dataUpdatedAt, isFetching, isError, refetch } = useQuery({
    queryKey: ["calendar", "offer", sender, first],
    // Never use useEvents' placeholder from a different week or assume a cached empty
    // response is current. The live stream invalidates this with the rest of Calendar.
    queryFn: async () => {
      const [{ accounts }, { calendars }] = await Promise.all([api.accounts(), calApi.calendars()]);
      const check = coverage(accounts, calendars, sender, Date.now());
      // A refused/skipped fetch must never turn into an empty week as the clock advances.
      if (check.problem) return { accounts, calendars, problem: check.problem };
      const ranges = busyRanges((await calApi.events(first, addDays(first, 7))).events, calendars);
      return { accounts, calendars, ranges };
    },
    refetchOnMount: "always", retry: false,
  });
  useEffect(() => {
    const tick = () => {
      if (!connected()) confirming.current = null;
      setNow(Date.now());
      setOnline(connected());
    };
    const timer = setInterval(tick, 30_000);
    window.addEventListener("offline", tick);
    window.addEventListener("online", tick);
    return () => {
      clearInterval(timer);
      window.removeEventListener("offline", tick);
      window.removeEventListener("online", tick);
    };
  }, []);
  const check = data && coverage(data.accounts, data.calendars, sender, now, previous);
  // A disconnected stream needn't mean the device went offline. Don't let an old
  // snapshot sit open indefinitely as if it were current.
  const problem = !online ? "Offline. Reconnect to check your calendar."
    : isError ? "Couldn’t check your calendar."
    : data && now - dataUpdatedAt > 5 * 60_000 ? "Check the calendar again before choosing a time."
    : data?.problem ?? check?.problem;
  const needsAccess = online && !isError && check?.needsAccess;
  const ready = !!data && !problem && !isFetching;
  useEffect(() => {
    if (ready) setPrevious(data.calendars);
  }, [ready, data]);
  const start = slotStart(first, col, row);
  const state = slotState(start, now, data?.ranges ?? []);
  const canInsert = ready && state === "No conflict shown";
  const preview = !ready ? "Checking…" : canInsert ? offerText(start, now) : `${dayLabel(start)}, ${time(start)} · ${state}`;
  // Only an explicit confirmation may edit the message. Recheck against Tern in case
  // the stream missed a change; navigating away or closing cancels the pending edit.
  useLayoutEffect(() => () => { confirming.current = null; }, [sender, start]);
  const insert = async () => {
    if (!check || !canInsert || !connected() || confirming.current) return;
    const request = Symbol();
    confirming.current = request;
    const latest = await refetch();
    if (confirming.current !== request) return;
    confirming.current = null;
    const fresh = latest.data;
    const at = Date.now();
    setNow(at);
    if (!latest.isSuccess || !fresh?.ranges || !connected() || offerText(start, at) !== preview) return;
    const current = coverage(fresh.accounts, fresh.calendars, sender, at, data.calendars);
    if (current.problem || current.keys !== check.keys || current.omissions !== check.omissions) return;
    if (slotState(start, at, fresh.ranges) === "No conflict shown") finish(preview);
  };
  useEffect(() => {
    if (ready) selected.current?.scrollIntoView?.({ block: "nearest" });
  }, [start, ready]);

  const turnWeek = (delta: number) => {
    setWeek((n) => Math.min(1, Math.max(0, n + delta)));
    // The paging button can become disabled. Keep navigation in the calendar.
    grid.current?.focus({ preventScroll: true });
  };
  const lastInitial = useRef("");
  const key = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    if ((e.ctrlKey || e.metaKey) && ["z", "y"].includes(e.key.toLowerCase())) e.preventDefault();
    if (problem || e.ctrlKey || e.metaKey || e.altKey || e.nativeEvent.isComposing) return;
    // Pressing a first letter again cycles matching days (Tuesday / Thursday).
    const initial = e.key.toLocaleLowerCase();
    const offset = lastInitial.current === initial ? col + 1 : 0;
    const day = weekdays.findIndex((_, i) => weekdays[(offset + i) % 7][0]?.toLocaleLowerCase() === initial);
    lastInitial.current = day >= 0 ? initial : "";
    if (day >= 0) setCol((offset + day) % 7);
    else if (e.key === "PageUp" || e.key === "PageDown") turnWeek(e.key === "PageUp" ? -1 : 1);
    else if (e.key === "ArrowLeft") setCol(Math.max(0, col - 1));
    else if (e.key === "ArrowRight") setCol(Math.min(6, col + 1));
    else if (e.key === "ArrowUp") setRow(Math.max(0, row - 1));
    else if (e.key === "ArrowDown") setRow(Math.min(ROWS - 1, row + 1));
    else if (e.key === "Enter" && e.target === grid.current) { if (!e.repeat) void insert(); }
    else return;
    e.preventDefault();
    grid.current?.focus();
  };
  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open) finish(); }}>
      {/* This preview covers the inactive toolbar only, never the editable DOM. */}
      {docked && !problem && <div aria-hidden className="offer-preview">
        <span className="text-[12px] text-muted-foreground">{canInsert ? "Preview" : "Selected"}</span>
        <span className="font-medium tabular-nums">{preview}</span>
      </div>}
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40" />
        <Dialog.Content
          className={cn("time-sheet fixed inset-y-0 z-50 flex flex-col border-r bg-background outline-none", docked && "time-docked")}
          onOpenAutoFocus={(e) => { e.preventDefault(); grid.current?.focus(); }}
          onCloseAutoFocus={(e) => e.preventDefault()}
          onKeyDown={key}
        >
          <div className="flex h-14 shrink-0 items-center gap-1 px-4">
            <Dialog.Title className="mr-auto text-[17px] font-semibold tracking-tight">Find time</Dialog.Title>
            {!problem && <span className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
              <span className="time-busy h-2 w-3 rounded-sm" /> Busy <span className="mx-1">·</span> 30 min
            </span>}
            <IconButton size="icon" label="Back to draft" kbd="Esc" onClick={() => finish()}><XIcon /></IconButton>
          </div>
          {!problem && <div className="flex items-center px-4 pt-3 pb-3">
            <h3 className="mr-auto text-[15px] font-semibold tracking-tight">{new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).formatRange(first, days[6])}</h3>
            <IconButton size="icon" label="Previous week" kbd="PgUp" disabled={!week} onClick={() => turnWeek(-1)}><ChevronLeftIcon /></IconButton>
            <IconButton size="icon" label="Next week" kbd="PgDn" disabled={week === 1} onClick={() => turnWeek(1)}><ChevronRightIcon /></IconButton>
          </div>}
          <Dialog.Description className="sr-only">
            {problem || `${Intl.DateTimeFormat().resolvedOptions().timeZone.replaceAll("_", " ")}. Use a day initial or arrows. Enter to insert text only.`}
          </Dialog.Description>
          <div ref={grid} tabIndex={0} role={problem ? "group" : "grid"} aria-label={problem ? "Calendar status" : "Half-hour slots"} aria-describedby={problem ? undefined : scopeId} aria-busy={isFetching} aria-activedescendant={ready ? id : undefined}
            className="scroll-thin min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 outline-none [scroll-padding-top:50px]">
            {!data && !problem ? <p role="status" className="p-4">Checking calendars…</p> : problem ? (
              <div role="status" className="flex flex-col items-start gap-3 p-4">
                <p className="break-words">{problem}</p>
                {needsAccess ? (
                  <button className="text-link underline-offset-2 hover:underline" onClick={openCalendar}>Open Calendar to allow access</button>
                ) : (
                  <button className="text-link underline-offset-2 hover:underline disabled:text-muted-foreground" disabled={!online || isFetching} onClick={() => void refetch()}>Check again</button>
                )}
              </div>
            ) : (
              <>
                <div role="row" className="time-row sticky top-0 z-10 bg-background">
                  <div role="columnheader" className="sr-only">Time</div>
                  {days.map((day, i) => (
                    <div key={day} role="columnheader" style={{ gridColumn: i + 2 }} className={cn("pb-2 text-center text-[11px] font-medium", i === col ? "text-brand" : "text-muted-foreground")}>
                      <abbr className="no-underline" title={`${weekdays[i]} (${weekdays[i][0]})`}>{dayLabel(day, { weekday: "short" })}</abbr>
                      <div className="text-[16px] font-semibold">{new Date(day).getDate()}</div>
                    </div>
                  ))}
                </div>
                {Array.from({ length: ROWS }, (_, j) => (
                  <div key={j} className="time-row" role="row">
                    <div role="rowheader" className="pt-1 pr-1.5 text-right text-[11px] text-muted-foreground tabular-nums">{j % 2 ? "" : hourLabel(FIRST_HOUR + j / 2)}</div>
                    {days.map((day, i) => {
                      const ms = slotStart(first, i, j);
                      const status = slotState(ms, now, data?.ranges ?? []);
                      const active = i === col && j === row;
                      const busyAcross = (at: number) => status === "Busy" && data?.ranges?.some(([a, b]) => a < at && at < b);
                      const label = `${labels[i]}, ${times[j]} · ${ready ? status : "Checking…"}`;
                      return (
                        <div key={day} role="gridcell" aria-label={label} title={label} aria-selected={active} aria-disabled={!ready || status !== "No conflict shown"}
                          id={active ? id : undefined} ref={active ? selected : undefined}
                          onClick={() => { setCol(i); setRow(j); grid.current?.focus(); }}
                          className={cn("time-cell", status === "Busy" && "time-busy",
                            j > 0 && ms - HALF_HOUR > now && busyAcross(ms) && "time-join-top",
                            j + 1 < ROWS && busyAcross(ms + HALF_HOUR) && "time-join-bottom")}>
                          <span className="time-full">{j % 2 ? times[j].replace(/\s/g, " ") : hourLabel(FIRST_HOUR + j / 2)}</span>
                          <span className="time-short">{shortTime(ms)}</span>
                        </div>
                      );
                    })}
                  </div>
                ))}
              </>
            )}
          </div>
          {!problem && <div className="flex min-h-20 shrink-0 flex-col justify-end px-4 py-3 text-[12px] text-muted-foreground">
            {check && <div role="status" className={cn("mb-2 text-[13px] font-medium text-foreground tabular-nums", docked && "min-[960px]:sr-only")}>
              {preview}
            </div>}
            <div className="flex items-end justify-between gap-2">
              <div id={scopeId} aria-live="polite" aria-atomic="true" className="scroll-thin max-h-[20vh] min-w-0 overflow-y-auto text-balance break-words">
                {check && <>
                  <div>{check.scope} · Visible calendars you own only</div>
                  {check.omissions && <p className="mt-0.5">Not checked: {check.omissions}</p>}
                </>}
              </div>
              <Tooltip label="Day initial or arrows to move · Insert text only" kbd="Enter" side="top">
                <Button disabled={!canInsert} onClick={insert}>Insert time <CornerDownLeftIcon /></Button>
              </Tooltip>
            </div>
          </div>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
