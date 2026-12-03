import { expect, test } from "bun:test";
import type { Message, Thread } from "../src/web/lib/api";
import { addressLabel } from "../src/web/lib/format";
import { forwardDraft } from "../src/web/components/reader";
import { readKey } from "../src/web/hooks/data";

const msg = (p: Partial<Message> = {}) =>
  ({
    id: "1", account_id: "a", thread_id: "t", internal_date: 1, from_name: "Stripe", from_email: "receipts@stripe.com", to: [], cc: [],
    subject: "Your receipt", snippet: "", text: "Thanks", html: "", labels: [], attachments: [], ...p,
  }) as Message;
const thread = { account_id: "a", thread_id: "t", subject: "Your receipt" } as Thread;

test("recipients without a display name show their full address", () => {
  expect(addressLabel({ name: "", email: "linda.rivera@gmail.com" })).toBe("linda.rivera@gmail.com");
  expect(addressLabel({ name: "Mom", email: "linda.rivera@gmail.com" })).toBe("Mom");
});

test("a forward carries the original's files and says what it forwards", () => {
  const files = [
    { id: "a1", filename: "Receipt-2381-0042.pdf", mimeType: "application/pdf", size: 48213 },
    { id: "a2", filename: "invoice.pdf", mimeType: "application/pdf", size: 1000 },
  ];
  const d = forwardDraft(thread, msg({ attachments: files }));
  expect(d.forward).toBe("1");
  expect(d.subject).toBe("Fwd: Your receipt");
  expect(d.text).toBe("");
  expect(d.forwarded).toMatchObject({ from: "Stripe <receipts@stripe.com>", subject: "Your receipt", text: "Thanks" });
  expect(d.files).toEqual([
    { kind: "original", key: "1/a1", message: "1", id: "a1", filename: "Receipt-2381-0042.pdf", size: 48213, mimeType: "application/pdf" },
    { kind: "original", key: "1/a2", message: "1", id: "a2", filename: "invoice.pdf", size: 1000, mimeType: "application/pdf" },
  ]);
  expect(forwardDraft(thread, msg()).files).toEqual([]);
});

test("an open thread is marked read again for new mail, not after Mark unread", () => {
  const read = { ...thread, unread: 0, last_date: 1 } as Thread;
  const opened = readKey(read);
  expect(readKey({ ...read, unread: 1 })).toBe(opened); // Mark unread
  expect(readKey({ ...read, unread: 1, last_date: 2 })).not.toBe(opened); // a reply arrives
  expect(readKey({ ...read, thread_id: "t2" })).not.toBe(opened); // another thread
});
