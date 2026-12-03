/**
 * Window size classes, as UIKit decides them, from the window's width rather than the device: an iPhone Duo folded,
 * any iPhone in portrait and a narrow window are compact (one column, a stack you push threads onto); the Duo
 * unfolded is regular (the list beside the reader). 600 pt sits between the widest phone in portrait (~440 pt) and
 * the narrowest unfolded panel.
 */
export type SizeClass = "compact" | "regular";
export const REGULAR_MIN_WIDTH = 600;

export const sizeClass = (width: number): SizeClass => (width >= REGULAR_MIN_WIDTH ? "regular" : "compact");

/** The list column beside the reader: about 40% of the window, never too narrow to read a row or too wide for the reader. */
export const listColumnWidth = (width: number) => Math.round(Math.min(420, Math.max(320, width * 0.4)));

/**
 * What the navigation stack should do when the size class changes with a thread open, so the thread stays open
 * across folding and unfolding without the list jumping:
 * - unfolding (to regular) with the thread pushed: pop it, and the reader pane beside the list shows it;
 * - folding (to compact) with a thread in the reader pane: push it, so it stays the screen you're looking at.
 */
export function onSizeClassChange(to: SizeClass, state: { selected: boolean; threadPushed: boolean }): "pop" | "push" | "none" {
  if (to === "regular" && state.threadPushed) return "pop";
  if (to === "compact" && state.selected && !state.threadPushed) return "push";
  return "none";
}
