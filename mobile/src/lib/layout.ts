/**
 * Window size classes, as UIKit decides them, from the window's width rather than the device: an iPhone Duo folded,
 * any iPhone in portrait and a narrow window are compact (one column, a stack you push threads onto); the Duo
 * unfolded is regular (the list beside the reader). 600 pt sits between the widest phone in portrait (~440 pt) and
 * the narrowest unfolded panel.
 */
export type SizeClass = "compact" | "regular";
export const REGULAR_MIN_WIDTH = 600;

export const sizeClass = (width: number): SizeClass => (width >= REGULAR_MIN_WIDTH ? "regular" : "compact");

/** A window shorter than this is a phone turned sideways (UIKit's compact height): there a sheet fills the screen. */
export const SHORT_MAX_HEIGHT = 500;

/**
 * The sides a modal sheet's page keeps clear of. Where the sheet fills the screen (a compact window, as the Duo folded,
 * or a short one, as any iPhone turned sideways) it pads by the safe area's sides, else its rows ran under the Duo's
 * rail or the camera; unfolded, the sheet is a card in the middle that neither reaches, and the insets only left a
 * blank band down its right-hand side.
 */
export function sheetSides(win: { width: number; height: number }, insets: { left: number; right: number }) {
  const fills = sizeClass(win.width) === "compact" || win.height < SHORT_MAX_HEIGHT;
  return fills ? { left: insets.left, right: insets.right } : { left: 0, right: 0 };
}

/** The list column beside the reader: about 40% of the window, never too narrow to read a row or too wide for the reader. */
export const listColumnWidth = (width: number) => Math.round(Math.min(420, Math.max(320, width * 0.4)));

/** The reader pane beside the list: what's left of the window between the rail's insets. */
export const readerPaneWidth = (width: number, insets: { left: number; right: number }) => width - insets.left - insets.right - listColumnWidth(width);

/** The narrowest the subject's lines may be beside the pane's arrows: a few words of a 24 pt title. */
const SUBJECT_MIN_LINE = 220;

/**
 * How the reader's subject keeps clear of the up and down arrows floating in the pane's top corner (`room` from the
 * pane's right edge, `below` their foot under the page's top padding): it wraps short of them where its lines still
 * hold a few words, as iPad Mail's does; in a narrow pane (the Duo folded and turned sideways) it starts under them
 * instead, else a long subject ran down the whole pane a word a line.
 */
export function subjectClear(room: number, below: number, pane: number, side: number): { paddingRight: number } | { paddingTop: number } | null {
  if (!room) return null;
  const right = Math.max(0, room - side + 8);
  return pane - 2 * side - right >= SUBJECT_MIN_LINE ? { paddingRight: right } : { paddingTop: below };
}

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

/**
 * How far above the screen's foot (over its safe area) the floating pills sit (the Undo, a draft put away): over the
 * toolbar where it runs along the bottom, as on any iPhone; the iPhone Duo, folded or not, keeps its bars in a rail
 * down the right edge (its inset there, with none on the left), so there they sit low, with nothing under them.
 * Except while a search is open: its field then runs along the foot of the screen, out of the rail, and a pill sat
 * low was half under it ("Saved to Photos" over the query), so they sit over it as over a toolbar. That field grows
 * with larger text, where a toolbar's buttons don't: the pills rise with it (`fontScale`, React Native's).
 */
export const pillBottom = (insets: { left: number; right: number }, searchOpen = false, fontScale = 1) =>
  searchOpen ? 8 + searchFieldHeight(fontScale) + 8 : insets.right > insets.left ? 20 : 64;

/**
 * Is the search field out along the screen's foot (where `pillBottom` keeps clear of it)? While it's up, and after the
 * keyboard goes while anything at all is typed in it: iOS keeps a field holding only a stray space out too.
 */
export const searchAtFoot = (focused: boolean, text: string) => focused || text.length > 0;

/**
 * The search field iOS puts along the screen's foot (and on the keyboard), as measured on the simulator: 48 pt until
 * its text outgrows it at the larger accessibility sizes, then 51 pt at AX Large up to 79 at the largest.
 */
const searchFieldHeight = (fontScale: number) => Math.max(48, 28 + 20.2 * (fontScale - 1));

/**
 * The keyboard's height from keyboard-controller's value, which runs from 0 down to minus the height (a translation
 * up the screen, as it's meant to be used).
 */
export const keyboardHeight = (controller: number) => {
  "worklet";
  return Math.max(0, -controller);
};

/**
 * How far the pills rise for the keyboard: as far as it reaches over the safe area, and only on the screen in front.
 * One covered by a sheet (compose, New Event, Settings) stays put while the sheet's keyboard is up: on the unfolded
 * Duo a bar risen with it would float beside the sheet.
 */
export const keyboardLift = (keyboard: number, insetBottom: number, focused: boolean) => {
  "worklet";
  return focused ? Math.max(0, keyboard - insetBottom) : 0;
};

/** Keep the list clear of a persistent draft bar, but don't move it when a transient Undo appears. */
export const parkedRoom = (height: number, barBottom: number, inset: number, keyboard: number, focused: boolean) => {
  "worklet";
  return height ? height + 8 + barBottom + inset + keyboardLift(keyboard, inset, focused) : 0;
};

/** The inline body scrolls. Its window fits whole lines, not the top half of one under the address. */
export const REPLY_LINE = 22;
export const replyBodyHeight = (fontScale: number) => {
  const line = Math.ceil(REPLY_LINE * fontScale);
  return line * Math.max(1, Math.floor(112 / line));
};
