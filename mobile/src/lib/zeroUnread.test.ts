import { expect, test } from "bun:test";
import { zeroUnread } from "./zeroUnread";

const ok = { id: "a", status: "idle", connected: true };
const base = { accounts: [ok], account: null, offline: false, listedAt: 2_000, startedAt: 1_000 };

test("zero unread Tern has just confirmed, with every account in view syncing, is the moment", () => {
  expect(zeroUnread(base)).toEqual({ kind: "caught-up" });
  // an action on this phone that cleared the last one dates the list now, too
  expect(zeroUnread({ ...base, listedAt: 1_000 })).toEqual({ kind: "caught-up" });
});

test("the last launch's snapshot waits for Tern's answer rather than celebrating a zero it may take back", () => {
  expect(zeroUnread({ ...base, listedAt: 999 })).toEqual({ kind: "checking" });
  expect(zeroUnread({ ...base, listedAt: 0 })).toEqual({ kind: "checking" });
  // but with no answer coming, it says why rather than staying blank
  expect(zeroUnread({ ...base, listedAt: 0, offline: true })).toMatchObject({ kind: "unsure", title: "No Unread Mail" });
});

test("offline, a broken, held-back or first-syncing account says so plainly instead", () => {
  expect(zeroUnread({ ...base, offline: true }).kind).toBe("unsure");
  expect(zeroUnread({ ...base, accounts: [{ ...ok, status: "error" }] }).kind).toBe("unsure");
  expect(zeroUnread({ ...base, accounts: [{ ...ok, connected: false }] }).kind).toBe("unsure");
  expect(zeroUnread({ ...base, accounts: [{ ...ok, status: "limited" }] }).kind).toBe("unsure");
  expect(zeroUnread({ ...base, accounts: [ok, { id: "b", status: "syncing", connected: true }] })).toMatchObject({ kind: "unsure", title: "No Unread Mail Yet" });
});

test("only the account in view counts: another's trouble doesn't take this one's moment away", () => {
  const two = [ok, { id: "b", status: "error", connected: true }];
  expect(zeroUnread({ ...base, accounts: two, account: "a" })).toEqual({ kind: "caught-up" });
  expect(zeroUnread({ ...base, accounts: two, account: "b" })).toMatchObject({ kind: "unsure", line: expect.stringContaining("This account") });
  expect(zeroUnread({ ...base, accounts: two, account: null })).toMatchObject({ kind: "unsure", line: expect.stringContaining("An account") });
});
