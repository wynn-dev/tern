// Drafts on the phone (src/lib/drafts.ts) against a fake Tern: saves go one after another, a draft being sent is
// never saved back into Drafts, and Delete Draft goes after a save still on its way, so that save can't bring it back.
// It mocks the app's client and expo-router for the whole process, so it is not a *.test file: `bun run test` runs it
// in a process of its own.
import { beforeEach, expect, mock, test } from "bun:test";
import { join } from "node:path";
import { ApiError } from "../src/lib/api";
import type { ComposeDraft } from "../src/lib/compose";

const WORK = join(import.meta.dir, "..");
const calls: string[] = [];
let refuse: number | null = null;
const gate = { open: Promise.resolve() };
const toast = { text: null as string | null, undo: null as null | (() => void), show(text: string, undo?: () => void) { toast.text = text; toast.undo = undo ?? null; }, hide() { toast.text = null; } };
const pushed: unknown[] = [];

mock.module("expo-router", () => ({ router: { push: (r: unknown) => pushed.push(r), replace: (r: unknown) => pushed.push(r) } }));
mock.module(`${WORK}/src/lib/client.ts`, () => ({
  useToast: { getState: () => toast },
  api: {
    saveDraft: async (id: string, _m: unknown, _d: unknown, now: boolean) => {
      calls.push(`save ${id}${now ? " now" : ""}`);
      await gate.open;
      if (refuse) throw new ApiError(refuse, "This draft has been sent or discarded");
      return { ok: true };
    },
    deleteDraft: async (id: string) => (calls.push(`delete ${id}`), { ok: true }),
    openDraft: async () => ({ id: "w1", accountId: "a1", mode: "reply", to: "ada@x.dev", cc: "", subject: "Re: Plans", text: "Sure", threadId: "t1", quote: "m1" }),
  },
}));

const { discardDraft, isKept, openDraft, returned, saveDraft, sending, takeDraft } = await import("../src/lib/drafts");

const draft = (id: string): ComposeDraft => ({ id, mode: "new", from: "a1", to: "ada@x.dev", cc: "", bcc: "", subject: "Plans", body: "Hi" });

beforeEach(() => {
  calls.length = 0;
  pushed.length = 0;
  refuse = null;
  gate.open = Promise.resolve();
});

test("a draft being sent isn't saved, even by a save that was waiting its turn", async () => {
  let release!: () => void;
  gate.open = new Promise((r) => (release = r));
  const first = saveDraft(draft("s1"));
  // the first is on its way to Tern; the second waits behind it as Send is tapped
  await new Promise((r) => setTimeout(r, 0));
  const second = saveDraft(draft("s1"));
  sending("s1");
  release();
  expect(await first).toBe(true);
  expect(await second).toBe(false);
  expect(calls).toEqual(["save s1"]);
  // an Undo brings it back, and it saves again
  returned("s1");
  expect(await saveDraft(draft("s1"))).toBe(true);
});

test("one sent or deleted elsewhere isn't a draft any more", async () => {
  refuse = 409;
  expect(await saveDraft(draft("g1"))).toBe(false);
  expect(isKept("g1")).toBe(false);
  refuse = 500;
  await expect(saveDraft(draft("g1"))).rejects.toThrow();
});

test("Delete Draft goes after the save on its way, and Undo brings it back as a new draft", async () => {
  let release!: () => void;
  gate.open = new Promise((r) => (release = r));
  const saving = saveDraft(draft("x1"));
  discardDraft(draft("x1"));
  release();
  await saving;
  await new Promise((r) => setTimeout(r, 0));
  expect(calls).toEqual(["save x1", "delete x1"]);
  expect(toast.text).toBe("Draft deleted");
  toast.undo!();
  await new Promise((r) => setTimeout(r, 0));
  const back = takeDraft((pushed[0] as { params: { restore: string } }).params.restore)!;
  expect(back).toMatchObject({ to: "ada@x.dev", body: "Hi" });
  expect(back.id).not.toBe("x1");
  expect(calls).toEqual(["save x1", "delete x1", `save ${back.id}`]);
});

test("a never-saved draft deleted asks nothing of Tern", () => {
  discardDraft(draft("n1"));
  expect(calls).toEqual([]);
});

test("a draft opened from Drafts opens in the composer as a reply in its thread", async () => {
  await openDraft("a1", { threadId: "t1" });
  const d = takeDraft((pushed[0] as { params: { restore: string } }).params.restore)!;
  expect(d).toMatchObject({ id: "w1", mode: "reply", from: "a1", account: "a1", thread: "t1", quote: "m1", body: "Sure" });
  expect(isKept("w1")).toBe(true);
});
