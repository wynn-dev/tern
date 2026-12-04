import { expect, test } from "bun:test";
import { ApiError } from "./api";
import { computerName, GRACE_MS, listWaiting, offlineMessage, quietWatch, retryDelay, useConnection } from "./connection";

test("an answer marks Tern reachable and when; no answer marks it unreachable and keeps the last time", () => {
  const c = useConnection.getState();
  c.report(true, 1000);
  expect(useConnection.getState()).toMatchObject({ online: true, lastSeen: 1000 });
  c.report(false, 2000);
  expect(useConnection.getState()).toMatchObject({ online: false, lastSeen: 1000 });
  c.report(true, 3000);
  expect(useConnection.getState()).toMatchObject({ online: true, lastSeen: 3000 });
});

test("another miss while offline doesn't notify again (the reconnect loop isn't restarted)", () => {
  useConnection.getState().report(false);
  let calls = 0;
  const off = useConnection.subscribe(() => calls++);
  useConnection.getState().report(false);
  off();
  expect(calls).toBe(0);
});

test("asks again after 2 s, then 4, then every 8 s", () => {
  expect([0, 1, 2, 3, 4, 5].map(retryDelay)).toEqual([2000, 4000, 8000, 8000, 8000, 8000]);
});

test("the offline note names the Tern, the likely why, and how old the mail is", () => {
  const now = new Date(2026, 11, 3, 15, 0);
  const at = new Date(2026, 11, 3, 10, 42).getTime();
  const msg = offlineMessage("http://mac.tail1.ts.net:7420", at, now);
  expect(msg).toStartWith("Tern at mac.tail1.ts.net isn't answering. The computer running Tern may be asleep, or Tailscale may be off on this iPhone.");
  expect(msg).toMatch(/Mail shown is from 10:42/);
  expect(offlineMessage("http://192.168.1.5:7420", null, now)).toBe("Tern at 192.168.1.5 isn't answering. The computer running Tern may be asleep, or this iPhone may be off its Wi-Fi.");
});

test("a stream heard from keeps going; one quiet for the whole wait is called stalled, once", async () => {
  let stalled = 0;
  const w = quietWatch(30, () => stalled++);
  w.heard();
  await Bun.sleep(20);
  w.heard();
  await Bun.sleep(20);
  expect(stalled).toBe(0);
  await Bun.sleep(30);
  expect(stalled).toBe(1);
  await Bun.sleep(40);
  expect(stalled).toBe(1);
  w.heard();
  w.stop();
  await Bun.sleep(40);
  expect(stalled).toBe(1);
});

test("a miss just after launch or a return is said only if nothing answers in the grace", async () => {
  const c = useConnection.getState();
  c.report(true, 0);
  c.resumed(Date.now() - (GRACE_MS - 30));
  c.report(false);
  // the logic knows at once (reads give up sooner, the probe starts)
  expect(useConnection.getState()).toMatchObject({ online: false, offlineShown: false });
  await Bun.sleep(60);
  expect(useConnection.getState().offlineShown).toBe(true);

  // an answer inside the grace: nothing was ever said
  c.report(true);
  c.resumed();
  c.report(false);
  c.report(true);
  await Bun.sleep(10);
  expect(useConnection.getState()).toMatchObject({ online: true, offlineShown: false });
});

test("a miss still waiting to be said when the app goes away waits out the grace of the return", async () => {
  const c = useConnection.getState();
  c.report(true);
  c.resumed(Date.now() - (GRACE_MS - 40));
  c.report(false); // said in 40 ms, unless Tern answers
  // away and back (iOS holds the timer while it's away, and it runs out as the app returns): a new grace
  c.resumed();
  await Bun.sleep(80);
  expect(useConnection.getState()).toMatchObject({ online: false, offlineShown: false });
  c.report(true);
  await Bun.sleep(10);
  expect(useConnection.getState().offlineShown).toBe(false);
});

test("a miss well after the return is said at once", () => {
  const c = useConnection.getState();
  c.report(true);
  c.resumed(Date.now() - GRACE_MS - 1);
  c.report(false);
  expect(useConnection.getState()).toMatchObject({ online: false, offlineShown: true });
  c.report(true);
  expect(useConnection.getState().offlineShown).toBe(false);
});

test("a list waiting on Tern says for which computer after a moment, then why it can't, then that it comes by itself", () => {
  const server = "http://mymac.tail1.ts.net:7420";
  const base = { pending: true, error: null, offlineShown: false, waitedLong: false, server };
  expect(listWaiting(base)).toEqual({ kind: "waiting", line: null });
  expect(listWaiting({ ...base, waitedLong: true })).toEqual({ kind: "waiting", line: "Waiting for Tern on mymac…" });
  const gone = new ApiError(0, "Can't reach Tern. Check…");
  // a miss inside the grace still waits
  expect(listWaiting({ ...base, pending: false, error: gone, waitedLong: true })?.kind).toBe("waiting");
  expect(listWaiting({ ...base, pending: false, error: gone, offlineShown: true })).toEqual({
    kind: "unreachable",
    title: "Can't Reach Tern",
    line: "The computer running Tern may be asleep, or Tailscale may be off on this iPhone. Your mail shows here as soon as it answers.",
  });
  expect(listWaiting({ ...base, pending: false, error: new ApiError(500, "Gmail said no"), offlineShown: true })).toEqual({ kind: "failed", title: "Can't Load Mail", line: "Gmail said no" });
  expect(listWaiting({ ...base, pending: false })).toBeNull();
});

test("the computer is named as people say it", () => {
  expect(computerName("http://mymac.tail1.ts.net:7420")).toBe("mymac");
  expect(computerName("http://192.168.1.5:7420")).toBe("192.168.1.5");
  expect(computerName("https://tern.example.com")).toBe("tern.example.com");
});
