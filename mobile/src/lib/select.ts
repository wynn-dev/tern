import type { Action } from "./types";

/**
 * Picking several threads at once, as Mail's Select does: by tapping rows, or by dragging two fingers down the list,
 * which picks every row the fingers pass (or, started on a picked row, unpicks them), and back up again undoes it.
 */

/** Where a row sits in the list's content, as its cell last laid out. */
export type Frame = { y: number; height: number };

/**
 * The row under a point of the list's content (its y in the content, the scroll offset added): the one it's in, or
 * past either end the first or the last, so a drag past the loaded rows still reaches them. -1 when there are none.
 */
export function rowAt(frames: (Frame | undefined)[], y: number): number {
  let last = -1;
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    if (!f) continue;
    if (y < f.y) return last < 0 ? i : last;
    if (y < f.y + f.height) return i;
    last = i;
  }
  return last;
}

/**
 * A drag's picks: what was picked when it began, with every row from where it began to where it is now picked, or
 * unpicked when it began on a picked row. Rows it passed and came back over are as they were before it began.
 */
export function dragPick(before: ReadonlySet<string>, keys: readonly string[], from: number, to: number): Set<string> {
  const out = new Set(before);
  if (from < 0 || to < 0) return out;
  const adding = !before.has(keys[from]);
  const [a, b] = from <= to ? [from, to] : [to, from];
  for (let i = a; i <= b && i < keys.length; i++) {
    if (adding) out.add(keys[i]);
    else out.delete(keys[i]);
  }
  return out;
}

/** How fast a drag near the list's top or bottom edge scrolls it (points a frame), deeper in the edge faster: 0 elsewhere. */
export function edgeScroll(y: number, top: number, bottom: number, edge = 56, max = 14): number {
  if (y < top + edge) return -Math.round(max * Math.min(1, (top + edge - y) / edge));
  if (y > bottom - edge) return Math.round(max * Math.min(1, (y - (bottom - edge)) / edge));
  return 0;
}

/**
 * Where the list may be scrolled to: no further down than its foot above the toolbar, and no further up than its top
 * under the bars and large title. `v` gives the room the bars take (UIKit's adjusted inset, which the scroll events
 * don't report), so the list rests at a negative offset at its top and past its content's end at its foot. A list
 * already further up than its top (the large title open taller than the room it was given) stays there.
 */
export function clampScroll(
  y: number,
  now: number,
  v: { top: number; height: number; insetBottom: number },
  contentHeight: number,
): number {
  const top = Math.min(0 - v.top, now);
  return Math.max(top, Math.min(y, Math.max(top, contentHeight - v.height + v.insetBottom)));
}

/**
 * Where to scroll so a row shows whole between the bars, moving as little as it takes (as UIKit's scrollToRow does
 * with no position): the open thread after an archive opened the next, or the reader's arrows stepped to it. Null when
 * it already shows. `v` is the part of the list the bars leave, in the list's own coordinates (0 is its top edge).
 */
export function revealScroll(row: Frame, offset: number, v: { top: number; bottom: number }): number | null {
  if (row.y < offset + v.top) return row.y - v.top;
  if (row.y + row.height > offset + v.bottom) return Math.min(row.y - v.top, row.y + row.height - v.bottom);
  return null;
}

/**
 * Whether a pinch holds the row under the fingers in place, or leaves the list where it is: a list resting at its top
 * (scrolled to `-top`, the bars' and large title's room above its content) stays at its top, so the first rows never
 * slide under the title. Scrolled down even a little, even while its first rows are still in view, it holds the row
 * under the fingers. A point's give, as the offset a list settles at is fractional.
 */
export const pinchHolds = (offset: number, top: number) => offset > -top + 1;

export function refreshAnchor(row: Frame, offset: number, view: { top: number; bottom: number }, before: number, after: number) {
  if (before < 0 || after < 0 || before === after || !pinchHolds(offset, view.top)) return null;
  const y = row.y - offset;
  return y < view.bottom && y + row.height > view.top ? y : null;
}

/** What holds the list still: a two-finger pick, or a pinch. */
export type Hold = "pick" | "pinch";

/** The holds once one starts or ends: the same set when nothing changes, so the list doesn't render again for it. */
export function holding(was: ReadonlySet<Hold>, h: Hold, on: boolean): ReadonlySet<Hold> {
  if (was.has(h) === on) return was;
  const next = new Set(was);
  if (on) next.add(h);
  else next.delete(h);
  return next;
}

/** The title while picking: how many, as Mail's "3 Selected"; before the first pick, what to do. */
export const pickTitle = (n: number) => (n ? `${n} Selected` : "Select Messages");

/** What the pill says after acting on several at once, with Undo. Only the actions that take threads out of a list say anything. */
export function doneMany(action: Action, n: number): string | null {
  const them = `${n} conversation${n === 1 ? "" : "s"}`;
  switch (action) {
    case "archive":
      return `Archived ${them}`;
    case "trash":
      return `Moved ${them} to Trash`;
    case "spam":
      return `Marked ${them} as spam`;
    default:
      return null;
  }
}

/**
 * The bulk actions the picked rows offer, as Mail's: Archive when any is in the Inbox (else Move to Inbox), and the
 * mark that changes something for most of them (Mark as Read while any is unread, Star while any isn't starred).
 */
export function bulkOffer(rows: { unread: number; starred: number; in_inbox: number; in_trash: number }[]) {
  return {
    archive: rows.some((t) => t.in_inbox) ? ("archive" as const) : ("inbox" as const),
    trash: rows.length > 0 && rows.every((t) => t.in_trash) ? ("untrash" as const) : ("trash" as const),
    read: rows.some((t) => t.unread) ? ("read" as const) : ("unread" as const),
    star: rows.some((t) => !t.starred) ? ("star" as const) : ("unstar" as const),
  };
}

/** Runs the tasks a few at a time, as Tern's phone asks: how many failed. */
export async function inBatches(tasks: (() => Promise<unknown>)[], at = 4): Promise<number> {
  let failed = 0;
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) {
      const task = tasks[next++];
      try {
        await task();
      } catch {
        failed++;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(at, tasks.length) }, worker));
  return failed;
}
