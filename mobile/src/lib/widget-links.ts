import { create } from "zustand";
import { fromIsoDay, isoDay } from "./calendar";

export type WidgetLink = { kind: "inbox" } | { kind: "day"; date?: string } | { kind: "event"; key: string };
export const useWidgetLink = create<{ pending: WidgetLink | null; inbox: number }>(() => ({ pending: null, inbox: 0 }));

export function widgetLink(path: string): WidgetLink | null | undefined {
  const match = /^(?:(?:tern|dev\.wynn\.tern):)?\/*widget(?:\/(.*)|[?#].*)?$/i.exec(path);
  if (!match) return undefined;
  const target = match[1];
  if (target === "inbox") return { kind: "inbox" };
  if (target === "today") return { kind: "day" };
  const date = /^day\/(\d{4}-\d{2}-\d{2})$/.exec(target)?.[1];
  if (date && isoDay(fromIsoDay(date)) === date) return { kind: "day", date };
  const key = /^event\/([a-f0-9]{32})$/.exec(target)?.[1];
  return key ? { kind: "event", key } : null;
}

let composers = 0;
export function keepWriting() {
  composers++;
  return () => { composers--; };
}

export function canOpenWidget(path: string) {
  return !composers && path !== "/new-event" && path !== "/compose";
}
