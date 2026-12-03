import { expect, test } from "bun:test";
import { outcome, sentWhileAway, type OutboxSend, type Pending } from "./sends";

const p = (id: string, server = "http://tern"): Pending => ({ id, server, subject: `S ${id}` });
const s = (id: string, status: OutboxSend["status"]): OutboxSend => ({ id, accountId: "a1", status, sendAt: 1, draft: null });

test("reopened after the hold: what went, what Gmail refused, what's still held, and what to forget", () => {
  const r = outcome([p("a"), p("b"), p("c"), p("d"), p("e"), p("f", "http://other")], "http://tern", [s("a", "sent"), s("b", "failed"), s("c", "held"), s("d", "sending"), s("f", "sent")]);
  expect(r.sent.map(([x]) => x.id)).toEqual(["a"]);
  expect(r.failed.map(([x]) => x.id)).toEqual(["b"]);
  expect(r.held.map(([x]) => x.id)).toEqual(["c"]);
  // still held or on its way to Gmail: asked again next time; e was taken back; f is another Tern's, kept for it
  expect(r.keep.map((x) => x.id)).toEqual(["c", "d", "f"]);
});

test("the pill names the one message that went, or counts them", () => {
  expect(sentWhileAway(["Plans "])).toBe("“Plans” was sent");
  expect(sentWhileAway([""])).toBe("Your message was sent");
  expect(sentWhileAway(["a", "b"])).toBe("2 messages were sent");
});
