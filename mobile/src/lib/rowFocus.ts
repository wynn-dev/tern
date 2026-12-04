/**
 * Where VoiceOver goes after a row it's on leaves the list. Archiving or deleting from the actions rotor takes away
 * the very row VoiceOver is on, and iOS then puts focus back at the top of the screen, a page away from where you
 * were. Mail moves it to the row that takes the old one's place (the next one down, or the one above at the foot of
 * the list), so triage goes on with a swipe per row; so does this.
 */

/** How long after a rotor action its row's going counts as that action's: a refetch much later isn't. */
const WINDOW_MS = 3000;

let leaving: { key: string; at: number } | null = null;

/** A rotor action on this row is about to run: should the row go, focus goes to its neighbour. */
export function rotorActing(key: string, now = Date.now()) {
  leaving = { key, at: now };
}

/**
 * The row to focus now the list has gone from `before` to `after`: the row after the one the rotor acted on, or the
 * one before it when it was the last; null when that row is still listed, or no rotor action is waiting on it.
 */
export const focusAfterRemoval = (before: readonly string[], after: readonly string[], now = Date.now()): string | null =>
  removalFocus(before, after, now)?.to ?? null;

/** As focusAfterRemoval, with the row that went (`gone`) beside the one to focus (`to`). */
export function removalFocus(before: readonly string[], after: readonly string[], now = Date.now()): { to: string; gone: string } | null {
  if (!leaving) return null;
  if (now - leaving.at > WINDOW_MS) return (leaving = null);
  const gone = leaving.key;
  if (after.includes(gone)) return null;
  leaving = null;
  const at = before.indexOf(gone);
  if (at < 0) return null;
  const still = new Set(after);
  for (let i = at + 1; i < before.length; i++) if (still.has(before[i])) return { to: before[i], gone };
  for (let i = at - 1; i >= 0; i--) if (still.has(before[i])) return { to: before[i], gone };
  return null;
}

/**
 * Where a focus move waiting on the gap closing goes when its time comes: back to the row that went if the list has
 * it again (the action failed fast and put it back, the row VoiceOver was on), else on to its neighbour.
 */
export const focusDue = (move: { to: string; gone: string }, rows: readonly string[]) => (rows.includes(move.gone) ? move.gone : move.to);

/** For tests: forget a waiting action. */
export const resetRowFocus = () => void (leaving = null);
