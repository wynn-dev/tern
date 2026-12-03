import { expect, test } from "bun:test";
import { offlineMessage, quietWatch, retryDelay, useConnection } from "./connection";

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

test("asks again after 2 s, doubling to at most 30 s", () => {
  expect([0, 1, 2, 3, 4, 5].map(retryDelay)).toEqual([2000, 4000, 8000, 16000, 30000, 30000]);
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
