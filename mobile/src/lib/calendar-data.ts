import type { QueryClient } from "@tanstack/react-query";
import type { Api } from "./api";
import { daySpan, DAY, eventKey, fromIsoDay, newEvent, shiftedDays, withResponse, type Draft } from "./calendar";
import type { CalEvent, EventEdit, Invite, Response, Scope } from "./types";

/**
 * What the calendar changes, against the query cache: shown at once, sent to Tern, put back if Tern says no. Kept free
 * of React Native so the tests run them as the app does (src/lib/calendar-data.test.ts).
 */

export const calendarKeys = {
  all: ["calendar"] as const,
  calendars: ["calendar", "calendars"] as const,
  events: (from: number, to: number) => ["calendar", "events", from, to] as const,
  invites: (account: string, thread: string) => ["calendar", "invites", account, thread] as const,
};

type Events = { events: CalEvent[] };

export function freshEvents(qc: QueryClient, events: CalEvent[]) {
  const lists = qc.getQueriesData<Events>({ queryKey: ["calendar", "events"] })
    .map(([key, data]) => ({ data, updated: qc.getQueryState(key)?.dataUpdatedAt ?? 0 }))
    .sort((left, right) => right.updated - left.updated);
  return events.map((event) => {
    const key = eventKey(event);
    for (const { data } of lists) {
      const found = data?.events.find((item) => eventKey(item) === key);
      if (found) return found;
    }
    return event;
  });
}

/** Answer an event as yourself: every list of events shows it at once, for each time a repeating one comes. */
export async function respondToEvent(qc: QueryClient, api: Pick<Api, "respond">, event: CalEvent, response: Response, note?: string) {
  await qc.cancelQueries({ queryKey: ["calendar", "events"] });
  const before = qc.getQueriesData<Events>({ queryKey: ["calendar", "events"] });
  qc.setQueriesData<Events>({ queryKey: ["calendar", "events"] }, (d) => d && { events: withResponse(d.events, event, response, note) });
  try {
    await api.respond(event, response, note);
  } catch (e) {
    for (const [key, data] of before) qc.setQueryData(key, data);
    throw e;
  } finally {
    // an invite in mail for the same meeting shows the answer too
    void qc.invalidateQueries({ queryKey: calendarKeys.all });
  }
}

/** Answer the invite in a message, from the mail: the card shows it at once, and the calendar's copy follows. */
export async function respondToInvite(qc: QueryClient, api: Pick<Api, "respondInvite">, account: string, thread: string, invite: Pick<Invite, "message_id" | "event">, response: Response, note?: string) {
  const key = calendarKeys.invites(account, thread);
  await qc.cancelQueries({ queryKey: key });
  const before = qc.getQueryData<{ invites: Invite[] }>(key);
  if (invite.event) await qc.cancelQueries({ queryKey: ["calendar", "events"] });
  const eventsBefore = invite.event ? qc.getQueriesData<Events>({ queryKey: ["calendar", "events"] }) : [];
  // the invite's copy of the event carries your note, as the calendar's does
  const mark = (i: Invite): Invite => ({ ...i, response, ...(i.event && note !== undefined && { event: withResponse([i.event], i.event, response, note)[0] }) });
  qc.setQueryData<{ invites: Invite[] }>(key, (d) => d && { invites: d.invites.map((i) => (i.message_id === invite.message_id ? mark(i) : i)) });
  if (invite.event) qc.setQueriesData<Events>({ queryKey: ["calendar", "events"] }, (d) => d && { events: withResponse(d.events, invite.event!, response, note) });
  try {
    await api.respondInvite(account, thread, invite.message_id, response, note);
  } catch (e) {
    qc.setQueryData(key, before);
    for (const [k, data] of eventsBefore) qc.setQueryData(k, data);
    throw e;
  } finally {
    void qc.invalidateQueries({ queryKey: calendarKeys.all });
  }
}

/** Quick add: create it on the calendar picked, and list it at once in every range it falls in. */
export async function createEvent(qc: QueryClient, api: Pick<Api, "createEvent">, draft: Draft, timeZone?: string) {
  const { event } = await api.createEvent(newEvent(draft, timeZone));
  const [first, after] = daySpan(event);
  const [s, t] = event.all_day ? [first, after] : [event.start, event.end];
  for (const [key] of qc.getQueriesData<Events>({ queryKey: ["calendar", "events"] })) {
    const [, , from, to] = key as unknown as [string, string, number, number];
    if (s < to && t > from) qc.setQueryData<Events>(key, (d) => d && { events: [...d.events.filter((e) => e.id !== event.id), event] });
  }
  void qc.invalidateQueries({ queryKey: calendarKeys.all });
  return event;
}

/** The times an event takes on the calendar, as a range of events would hold it: all-day ones by their days. */
const extent = (e: CalEvent) => {
  const [first, after] = daySpan(e);
  return e.all_day ? [first, after] : [e.start, e.end];
};

/** This time of a repeating event, and (`following`) every later one: what a change or a delete takes. */
const takes = (e: CalEvent, scope: Scope) => (x: CalEvent) =>
  eventKey(x) === eventKey(e) || (scope === "following" && !!e.recurring_id && x.recurring_id === e.recurring_id && x.account_id === e.account_id && x.calendar_id === e.calendar_id && x.start >= e.start);

/** Every range of events with `change` applied to what it lists, each event put in the ranges its new times fall in. */
function reshape(qc: QueryClient, hit: (x: CalEvent) => boolean, change: (x: CalEvent) => CalEvent | null) {
  const all = qc.getQueriesData<Events>({ queryKey: ["calendar", "events"] });
  const changed = new Map<string, CalEvent | null>();
  for (const [, d] of all) for (const x of d?.events ?? []) if (hit(x) && !changed.has(eventKey(x))) changed.set(eventKey(x), change(x));
  for (const [key, d] of all) {
    if (!d) continue;
    const [, , from, to] = key as unknown as [string, string, number, number];
    const kept = d.events.filter((x) => !changed.has(eventKey(x)));
    const added = [...changed.values()].filter((x): x is CalEvent => !!x && extent(x)[0] < to && extent(x)[1] > from);
    qc.setQueryData<Events>(key, { events: [...kept, ...added] });
  }
}

/**
 * Change an event: the calendar shows it at once (with `following`, every later time of its series moved the same),
 * Tern changes it on Google (which tells the guests), and it's put back if Tern can't. `next` is the event as it will
 * look; `edit` what's sent. With `held`, it's sent once that says to go ahead (true: the Undo has passed), and put back
 * unsent if it says no: a series split on Google can't be joined again, so its Undo has to come before (null then).
 */
export async function updateEvent(qc: QueryClient, api: Pick<Api, "updateEvent">, event: CalEvent, next: CalEvent, edit: EventEdit, scope: Scope = "one", held?: Promise<boolean>) {
  await qc.cancelQueries({ queryKey: ["calendar", "events"] });
  const before = qc.getQueriesData<Events>({ queryKey: ["calendar", "events"] });
  const putBack = () => {
    for (const [key, data] of before) qc.setQueryData(key, data);
  };
  const by = { start: next.start - event.start, end: next.end - event.end };
  // an all-day series' later times move by whole days, by their dates (a day isn't always 24 hours by the clock)
  const days = event.all_day && next.all_day ? Math.round((fromIsoDay(next.start_date) - fromIsoDay(event.start_date)) / DAY) : null;
  // the later times take the words, and the guests and alerts when those changed
  const fields = { summary: next.summary, location: next.location, description: next.description, ...(edit.guests && { attendees: next.attendees }), ...(edit.alerts !== undefined && { reminders: next.reminders }) };
  // a new repeat's later times are the new rule's: the old ones go until Tern sends those
  const renewed = edit.repeat !== undefined;
  reshape(qc, takes(event, scope), (x) =>
    eventKey(x) === eventKey(event) ? next : renewed ? null : x.all_day && days !== null ? { ...shiftedDays(x, days), ...fields } : { ...x, ...fields, start: x.start + by.start, end: x.end + by.end },
  );
  if (held && !(await held)) {
    putBack();
    // anything that changed meanwhile comes back from Tern
    void qc.invalidateQueries({ queryKey: calendarKeys.all });
    return null;
  }
  try {
    return (await api.updateEvent(event, edit, scope)).event;
  } catch (e) {
    putBack();
    throw e;
  } finally {
    void qc.invalidateQueries({ queryKey: calendarKeys.all });
  }
}

/**
 * Delete an event (with `following`, its later times too): gone from the calendar at once, deleted on Tern once
 * `held` says to go ahead (true: the Undo has passed), or put back if it says no or Tern can't.
 */
export async function deleteEvent(qc: QueryClient, api: Pick<Api, "deleteEvent">, event: CalEvent, scope: Scope, held: Promise<boolean> = Promise.resolve(true)) {
  await qc.cancelQueries({ queryKey: ["calendar", "events"] });
  const before = qc.getQueriesData<Events>({ queryKey: ["calendar", "events"] });
  const putBack = () => {
    for (const [key, data] of before) qc.setQueryData(key, data);
  };
  reshape(qc, takes(event, scope), () => null);
  if (!(await held)) {
    putBack();
    void qc.invalidateQueries({ queryKey: calendarKeys.all });
    return false;
  }
  try {
    await api.deleteEvent(event, scope);
    return true;
  } catch (e) {
    putBack();
    throw e;
  } finally {
    void qc.invalidateQueries({ queryKey: calendarKeys.all });
  }
}

type ToastStore = {
  getState: () => { text: string | null; id: number; show: (text: string, undo?: () => void) => void; hide: () => void };
  subscribe: (f: (s: { text: string | null; id: number }) => void) => () => void;
};

/**
 * "Event deleted · Undo" for a change that waits for its Undo to pass before it goes to Tern: a delete, or a change to a
 * series' later times (Google splits the series, which can't be put back). The promise says whether to go ahead: false
 * once Undo is tapped; true once the pill goes (or another takes its place), or after `wait` where no pill shows it.
 */
export function holdForUndo(toast: ToastStore, text: string, onUndo: () => void = () => {}, wait = 20_000): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    let done = false;
    const end = (go: boolean) => {
      if (done) return;
      done = true;
      stop();
      clearTimeout(timer);
      resolve(go);
    };
    let stop = () => {};
    toast.getState().show(text, () => {
      end(false);
      toast.getState().hide();
      onUndo();
    });
    const id = toast.getState().id;
    stop = toast.subscribe((s) => {
      if (s.id !== id || !s.text) end(true);
    });
    const timer = setTimeout(() => end(true), wait);
  });
}
