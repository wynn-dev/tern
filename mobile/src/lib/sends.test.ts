import { expect, test } from "bun:test";
import { KEEP_MS, outcome, sentWhileAway, type OutboxSend, type Pending } from "./sends";

const p = (id: string, server = "http://tern"): Pending => ({ id, server, subject: `S ${id}` });
const s = (id: string, status: OutboxSend["status"]): OutboxSend => ({ id, accountId: "a1", status, sendAt: 1, draft: null });

test("reopened after the hold: what went, what Gmail refused, what's still held, and what to forget", () => {
  const r = outcome([p("a"), p("b"), p("c"), p("d"), p("e"), p("f", "http://other")], "http://tern", [s("a", "sent"), s("b", "failed"), s("c", "held"), s("d", "sending")]);
  expect(r.sent.map(([x]) => x.id)).toEqual(["a"]);
  expect(r.failed.map(([x]) => x.id)).toEqual(["b"]);
  expect(r.held.map(([x]) => x.id)).toEqual(["c"]);
  // still held or on its way to Gmail: asked again next time; e was taken back; f is another Tern's, kept for it
  expect(r.keep.map((x) => x.id)).toEqual(["c", "d", "f"]);
});

test("a send is its Tern's by its id, at whatever address the phone reaches that Tern now", () => {
  const r = outcome([p("a", "http://tern.lan"), p("b", "http://tern.lan")], "http://tern.ts.net", [s("a", "sent"), s("b", "held")]);
  expect(r.sent.map(([x]) => x.id)).toEqual(["a"]);
  // and is kept as reached there
  expect(r.keep).toEqual([{ ...p("b", "http://tern.ts.net"), at: expect.any(Number) }]);
});

test("another Tern's send is kept no longer than that Tern would still know how it went", () => {
  const now = 100 * 86400_000;
  const r = outcome([{ ...p("old", "http://other"), at: now - KEEP_MS - 1 }, { ...p("new", "http://other"), at: now - 1000 }, p("unstamped", "http://other")], "http://tern", [], now);
  expect(r.keep.map((x) => [x.id, x.at])).toEqual([["new", now - 1000], ["unstamped", now]]);
});

test("the pill names the one message that went, or counts them", () => {
  expect(sentWhileAway(["Plans "])).toBe("“Plans” was sent");
  expect(sentWhileAway([""])).toBe("Your message was sent");
  expect(sentWhileAway(["a", "b"])).toBe("2 messages were sent");
});
