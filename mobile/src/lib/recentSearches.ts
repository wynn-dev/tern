import { create } from "zustand";
import { readLocal, writeLocal } from "./local";
import { withRecent } from "./searchInput";

/**
 * The searches you ran (the Search key) or found something with (opened a result), newest first, kept on the phone
 * across launches. The search field offers them while it's empty, as Mail's does.
 */
const FILE = "recent-searches.json";

export const useRecentSearches = create<{ list: string[]; add: (q: string) => void; clear: () => void }>((set, get) => ({
  list: readLocal<string[]>(FILE) ?? [],
  add: (q) => {
    const list = withRecent(get().list, q);
    set({ list });
    writeLocal(FILE, list);
  },
  clear: () => {
    set({ list: [] });
    writeLocal(FILE, null);
  },
}));
