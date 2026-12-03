import { create } from "zustand";
import { DEFAULT_LINES, PREVIEW_LINES, type PreviewLines } from "./density";
import { readLocal, writeLocal } from "./local";

/** The list's preview lines, as last pinched, kept on the phone across launches. */
const FILE = "list-density.json";
const kept = (v: unknown): PreviewLines => (PREVIEW_LINES as readonly unknown[]).includes(v) ? (v as PreviewLines) : DEFAULT_LINES;

export const useDensity = create<{ lines: PreviewLines; set: (lines: PreviewLines) => void }>((set) => ({
  lines: kept(readLocal<{ lines: number }>(FILE)?.lines),
  set: (lines) => {
    writeLocal(FILE, { lines });
    set({ lines });
  },
}));

