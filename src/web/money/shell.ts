import { createContext, useContext, useSyncExternalStore } from "react";
import type { DraftNote } from "../../shared/money-place";
import type { Destination, Page, Section } from "./sections";

/** Find and Money, for whatever opens them (the sidebar, Find's own results). */
export type WorkspaceControls = {
  find: () => void;
  money: () => void;
  /** Whether Money is the place in view. */
  inMoney: boolean;
  /** To one of Money's places, from anywhere in Tern. */
  go: (to: Destination) => void;
  /** Money's entries with an unsaved edit, wherever you are in Tern, and the way back to one. */
  drafts: DraftNote[];
  openDraft: (draft: DraftNote) => void;
  /** Unlinks this browser from Money, once Money has been opened and linked. */
  unlink?: () => void;
};
export const controls = createContext<WorkspaceControls | null>(null);
export const useWorkspace = () => useContext(controls);

/**
 * Tern's sidebar while Money is open: Money's places where Mail's folders go,
 * and the ways back to Mail and Calendar. None of them loses an unsaved Money
 * edit: Money keeps it in memory until you come back.
 */
export type MoneyShell = {
  /** Where Money is; null until Money says, or when it can't be sent elsewhere. */
  section: Section | null;
  /** Which report or part of Settings is open, for the rows nested under it. */
  page: Page | null;
  /** Whether Money is open and linked, so its places mean something. */
  linked: boolean;
  go: (to: Destination) => void;
  /** To Mail's view, or, when Money was opened over Calendar, wherever `restore` puts Mail back. */
  mail: (view: string, restore?: () => void) => void;
  compose: () => void;
  /** Back to the draft that was open, when there is one. */
  resume?: () => void;
};
export const shell = createContext<MoneyShell | null>(null);
export const useMoneyShell = () => useContext(shell);

/** Below this, a phone-wide window, Tern’s sidebar folds into a drawer while Money is open. Wider, Money sits beside the sidebar as Mail does and lays itself out in what is left. */
export const NARROW = "(width < 768px)";

/** Below this, the narrow bar's Mail, Calendar and Money are three equal slots of words, without icons. */
export const COMPACT = "(width < 360px)";

export function useMedia(media: string) {
  return useSyncExternalStore(
    (changed) => {
      const list = typeof matchMedia === "function" ? matchMedia(media) : null;
      list?.addEventListener("change", changed);
      return () => list?.removeEventListener("change", changed);
    },
    () => (typeof matchMedia === "function" ? matchMedia(media).matches : false),
  );
}
export const useNarrow = () => useMedia(NARROW);
