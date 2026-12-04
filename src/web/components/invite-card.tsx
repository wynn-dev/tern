import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarIcon, MapPinIcon, RepeatIcon, TriangleAlertIcon } from "lucide-react";
import { useEffect, useRef } from "react";
import { useAccounts } from "@/hooks/data";
import type { Thread } from "@/lib/api";
import { calApi, type CalEvent, dayLabel, eventKey, fromIsoDay, type Invite, type Response, time, useCal, whenText } from "@/lib/calendar";
import { addressLabel } from "@/lib/format";
import { useStore } from "@/lib/store";
import { toast } from "@/lib/toast";
import { AllowButton, Rsvp } from "./calendar";

/**
 * An invite in the open thread: the event, what else you have then, and Yes / Maybe / No (Y, M, N), answered on
 * Google Calendar so the organizer hears of it. One per event: an update replaces the invite before it.
 */
export function InviteCards({ thread }: { thread: Thread }) {
  const { data } = useQuery({
    queryKey: ["calendar", "invites", thread.account_id, thread.thread_id],
    queryFn: () => calApi.invites(thread.account_id, thread.thread_id),
    staleTime: 30_000,
  });
  const invites = data?.invites ?? [];
  if (!invites.length) return null;
  return (
    <div className="space-y-3">
      {invites.map((inv, i) => (
        <InviteCard key={inv.message_id} thread={thread} invite={inv} keys={i === 0} />
      ))}
    </div>
  );
}

/** What the event looks like as an event, from the calendar when it's there and else from the invite. */
const asEvent = (inv: Invite): CalEvent =>
  inv.event ?? {
    account_id: "", calendar_id: "", id: inv.ics.uid, ical_uid: inv.ics.uid, recurring_id: null, summary: inv.ics.summary, description: inv.ics.description,
    location: inv.ics.location, start: inv.ics.start, end: inv.ics.end, all_day: inv.ics.all_day ? 1 : 0, start_date: inv.ics.start_date, end_date: inv.ics.end_date,
    status: inv.ics.status.toLowerCase(), busy: 1, organizer: inv.ics.organizer, self_response: inv.response, attendees: inv.ics.attendees, link: "", meet: "",
    color: null, updated: 0, reminders: null, rrule: inv.ics.rrule || null,
  };

function InviteCard({ thread, invite: inv, keys }: { thread: Thread; invite: Invite; keys: boolean }) {
  const qc = useQueryClient();
  const { data } = useAccounts();
  const account = data?.accounts.find((a) => a.id === thread.account_id);
  const key = ["calendar", "invites", thread.account_id, thread.thread_id];
  const respond = useMutation({
    mutationFn: (r: Response) => calApi.respondInvite(thread.account_id, thread.thread_id, inv.message_id, r),
    onMutate: (r) => {
      const before = qc.getQueryData(key);
      qc.setQueryData<{ invites: Invite[] }>(key, (d) => d && { invites: d.invites.map((i) => (i.message_id === inv.message_id ? { ...i, response: r } : i)) });
      return { before };
    },
    onSuccess: (_, r) => toast.success(r === "accepted" ? "You're going" : r === "tentative" ? "You said maybe" : "You said no", { description: `${inv.ics.organizer?.name || inv.ics.organizer?.email || "The organizer"} will see your answer.` }),
    onError: (e, _, ctx) => {
      qc.setQueryData(key, ctx?.before);
      toast.error(`Couldn't answer: ${e.message}`);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["calendar"] }),
  });
  const cancelled = inv.ics.method === "CANCEL" || inv.ics.status === "CANCELLED";
  const canAnswer = inv.granted && !cancelled && inv.ics.method !== "REPLY";

  // Y / M / N answer the first invite in the open thread
  const latest = useRef({ canAnswer, respond, response: inv.response });
  latest.current = { canAnswer, respond, response: inv.response };
  useEffect(() => {
    if (!keys) return;
    const onKey = (ev: KeyboardEvent) => {
      const el = ev.target as HTMLElement;
      if (ev.metaKey || ev.ctrlKey || ev.altKey || el.closest("input, textarea, select, [contenteditable=true], [role=dialog], [role=menu]")) return;
      const s = useStore.getState();
      if (s.view === "calendar" || s.paletteOpen || (s.compose && !s.composeMinimized)) return;
      const r = ({ y: "accepted", m: "tentative", n: "declined" } as const)[ev.key];
      const l = latest.current;
      if (!r || !l.canAnswer) return;
      ev.preventDefault();
      if (l.response !== r && !l.respond.isPending) l.respond.mutate(r);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [keys]);

  const e = asEvent(inv);
  const day = e.all_day ? fromIsoDay(e.start_date) : e.start;
  const organizer = inv.ics.organizer;
  const guests = inv.ics.attendees.length;
  const open = () => {
    if (!inv.event) return;
    useCal.getState().reveal(day);
    useCal.getState().select(eventKey(inv.event));
    useStore.getState().setView("calendar");
  };

  return (
    <section aria-label={`Invitation: ${e.summary}`} className="overflow-hidden rounded-lg border bg-card">
      <div className="flex gap-4 px-4 py-3.5">
        <div className="flex w-11 shrink-0 flex-col items-center overflow-hidden rounded-md border text-center" aria-hidden>
          <span className="w-full border-b bg-muted/60 py-px text-[9.5px] font-medium tracking-wide text-muted-foreground uppercase">
            {dayLabel(day, { month: "short" })}
          </span>
          <span className="py-0.5 text-[17px] leading-6 font-semibold tabular-nums">{new Date(day).getDate()}</span>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <h3 className={cancelled ? "truncate text-[14px] font-semibold text-muted-foreground line-through" : "truncate text-[14px] font-semibold"}>{e.summary || "Untitled event"}</h3>
            {cancelled && <span className="shrink-0 text-[11.5px] font-medium text-destructive">Cancelled</span>}
            {inv.ics.method === "REQUEST" && inv.ics.sequence > 0 && !cancelled && <span className="shrink-0 text-[11.5px] text-muted-foreground">Updated</span>}
          </div>
          <p className="mt-0.5 text-[12.5px] text-muted-foreground">
            {whenText(e, true)}
            {inv.ics.rrule && (
              <span className="ml-1.5 inline-flex items-center gap-1">
                · <RepeatIcon className="size-3" /> repeats
              </span>
            )}
          </p>
          {e.location && (
            <p className="mt-0.5 flex items-center gap-1.5 truncate text-[12.5px] text-muted-foreground">
              <MapPinIcon className="size-3 shrink-0" /> <span className="truncate">{e.location}</span>
            </p>
          )}
          <p className="mt-0.5 truncate text-[12px] text-muted-foreground">
            {organizer && <>From {addressLabel(organizer)}</>}
            {organizer && guests > 1 && " · "}
            {guests > 1 && `${guests} guests`}
          </p>
        </div>
      </div>
      {!!inv.conflicts.length && !cancelled && (
        <div className="flex items-start gap-2 border-t bg-amber-500/6 px-4 py-2 text-[12px] text-amber-800 dark:text-amber-300">
          <TriangleAlertIcon className="mt-px size-3.5 shrink-0" />
          <span className="min-w-0">
            Overlaps{" "}
            {inv.conflicts.slice(0, 3).map((c, i) => (
              <span key={eventKey(c)}>
                {i > 0 && (i === inv.conflicts.length - 1 || i === 2 ? " and " : ", ")}
                <span className="font-medium">{c.summary || "busy time"}</span>{" "}
                <span className="tabular-nums opacity-80">{time(c.start)}–{time(c.end)}</span>
                {c.account_id !== thread.account_id && <span className="opacity-80"> ({data?.accounts.find((a) => a.id === c.account_id)?.email})</span>}
              </span>
            ))}
            {inv.conflicts.length > 3 && ` and ${inv.conflicts.length - 3} more`}
          </span>
        </div>
      )}
      <div className="flex min-h-11 items-center gap-3 border-t px-4 py-1.5">
        {cancelled ? (
          <span className="text-[12.5px] text-muted-foreground">The organizer cancelled this event.</span>
        ) : !inv.granted ? (
          <>
            <span className="min-w-0 flex-1 text-[12.5px] text-muted-foreground">Allow Tern to use {account?.email}'s calendar to answer here.</span>
            {account && <AllowButton account={account} />}
          </>
        ) : (
          <>
            <span className="text-[12.5px] text-muted-foreground">Going?</span>
            <Rsvp value={inv.response} pending={respond.isPending} onChange={(r) => respond.mutate(r)} />
            {inv.event && (
              <button onClick={open} className="ml-auto flex items-center gap-1.5 rounded px-1 text-[12px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand">
                <CalendarIcon className="size-3.5" /> See in calendar
              </button>
            )}
          </>
        )}
      </div>
    </section>
  );
}
