import { create } from "zustand";
import { readLocal, writeLocal } from "./local";
import { recentFor, savedWith, type SavedRecent } from "./searchInput";
import { useSession } from "./session";

/**
 * The searches you ran (the Search key) or found something with (opened a result), newest first, kept on the phone
 * across launches with the Tern they were made on. The search field offers them while it's empty, as Mail's does;
 * paired with another Tern, its own (the last Tern's aren't, even after a Sign Out between).
 */
const FILE = "recent-searches.json";

export const useRecentSearches = create<{ saved: SavedRecent; add: (q: string) => void; clear: () => void }>((set, get) => ({
  saved: readLocal<SavedRecent>(FILE),
  add: (q) => {
    const saved = savedWith(get().saved, useSession.getState().pairing?.server ?? "", q);
    set({ saved });
    writeLocal(FILE, saved);
  },
  clear: () => {
    set({ saved: null });
    writeLocal(FILE, null);
  },
}));

/** The recent searches to offer now: this Tern's. */
export function useRecentList(): string[] {
  const saved = useRecentSearches((s) => s.saved);
  const server = useSession((s) => s.pairing?.server);
  return recentFor(saved, server);
}
