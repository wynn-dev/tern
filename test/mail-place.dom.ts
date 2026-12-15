import { expect, test } from "bun:test";
import { GlobalWindow } from "happy-dom";

// Tern opened straight onto a thread in Sent, filtered to one account and a search
const win = new GlobalWindow({ url: "http://127.0.0.1:17431/sent/acct-a/thread-1?account=acct-a&q=budget" });
const g = globalThis as Record<string, unknown>;
for (const k of Object.getOwnPropertyNames(win)) {
  if (k in globalThis && !/^(Event|EventTarget|\w+Event)$/.test(k)) continue;
  try { g[k] = (win as unknown as Record<string, unknown>)[k]; } catch {}
}
Object.assign(g, { window: win, document: win.document, navigator: win.navigator, location: win.location, history: win.history });
const { useStore } = await import("../src/web/lib/store");
const { backToMail } = await import("../src/web/lib/mail-place");
const { forgetAccount } = await import("../src/web/components/settings");
const opened = { view: "sent", account: "acct-a", selected: "acct-a:thread-1", query: "budget" };

test("Mail comes back from Calendar to the thread it was opened on, search and all", () => {
  expect(useStore.getState()).toMatchObject(opened);
  useStore.getState().setView("calendar");
  backToMail();
  expect(useStore.getState()).toMatchObject(opened);
});

test("a removed account doesn't come back with Mail: its folder or its thread", () => {
  useStore.getState().setView("calendar");
  forgetAccount("acct-a");
  backToMail();
  expect(useStore.getState()).toMatchObject({ view: "inbox", account: null, selected: null, query: "" });

  // all accounts, one of the removed account's threads open
  useStore.setState({ view: "sent", account: null, selected: "acct-a:thread-2", query: "" });
  useStore.getState().setView("calendar");
  forgetAccount("acct-a");
  backToMail();
  expect(useStore.getState()).toMatchObject({ view: "inbox", selected: null });

  // another account's removal leaves Mail's place alone
  useStore.setState({ view: "sent", account: null, selected: "acct-b:thread-3", query: "" });
  useStore.getState().setView("calendar");
  forgetAccount("acct-a");
  backToMail();
  expect(useStore.getState()).toMatchObject({ view: "sent", selected: "acct-b:thread-3" });
});
