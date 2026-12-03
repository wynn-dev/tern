import { dragged, SNAP_MINUTES } from "./calendar";

/**
 * Moving and resizing an event without dragging it: the same steps a drag snaps to, offered in VoiceOver's actions
 * rotor on an event you can change (and to Switch Control and Voice Control, which list the same actions). Each one
 * is a drag of one step: a quarter hour earlier or later, a day either way, a quarter hour longer or shorter.
 */
export const EVENT_STEPS = [
  { name: "earlier", label: `${SNAP_MINUTES} Minutes Earlier`, kind: "move", days: 0, minutes: -SNAP_MINUTES },
  { name: "later", label: `${SNAP_MINUTES} Minutes Later`, kind: "move", days: 0, minutes: SNAP_MINUTES },
  { name: "dayEarlier", label: "A Day Earlier", kind: "move", days: -1, minutes: 0 },
  { name: "dayLater", label: "A Day Later", kind: "move", days: 1, minutes: 0 },
  { name: "longer", label: `${SNAP_MINUTES} Minutes Longer`, kind: "end", days: 0, minutes: SNAP_MINUTES },
  { name: "shorter", label: `${SNAP_MINUTES} Minutes Shorter`, kind: "end", days: 0, minutes: -SNAP_MINUTES },
] as const;

export type EventStep = (typeof EVENT_STEPS)[number]["name"];

/**
 * The rotor's actions for an event: one that lasts all day has no times to step, only whole days, as its drag does;
 * one that's already as short as a drag allows can't get shorter.
 */
export function eventSteps(span: { start: number; end: number; all_day?: number | boolean | null }): { name: EventStep; label: string }[] {
  if (span.all_day) return EVENT_STEPS.filter((s) => s.kind === "move" && s.days).map(({ name, label }) => ({ name, label }));
  const short = span.end - span.start <= SNAP_MINUTES * 60_000;
  return EVENT_STEPS.filter((s) => !(short && s.name === "shorter")).map(({ name, label }) => ({ name, label }));
}

/** The event's new times after a step, or null when the step leaves them as they were. */
export function stepped(span: { start: number; end: number }, step: string): { start: number; end: number } | null {
  const s = EVENT_STEPS.find((x) => x.name === step);
  if (!s) return null;
  const at = dragged(s.kind, span, s.days, s.minutes);
  return at.start === span.start && at.end === span.end ? null : at;
}

/** How many days a step moves an all-day event (0 for a step of minutes, or an unknown one). */
export const stepDays = (step: string): number => EVENT_STEPS.find((x) => x.name === step)?.days ?? 0;

/**
 * How many lines an address (a server's, an account's email) gets in a list: one, cut at the end, at the usual text
 * sizes; at the accessibility sizes (the Larger Text slider's top five) one line holds a few letters of it, so it
 * wraps instead, as Mail's account list does.
 */
export const addressLines = (fontScale: number) => (fontScale >= 1.6 ? 3 : 1);
