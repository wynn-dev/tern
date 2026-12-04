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

// what the app keeps on the phone across launches, in memory here
const files = new Map<string, unknown>();
mock.module(`${WORK}/src/lib/local.ts`, () => ({
  readLocal: (name: string) => files.get(name) ?? null,
  writeLocal: (name: string, v: unknown) => (v === null ? files.delete(name) : files.set(name, structuredClone(v))),
}));
const { create } = await import("zustand");
const session = create<{ loaded: boolean; pairing: { server: string; token: string } | null }>(() => ({ loaded: true, pairing: { server: "http://tern", token: "t" } }));
mock.module(`${WORK}/src/lib/session.ts`, () => ({ useSession: session }));
// Tern out of reach: saves get no answer at all
let unreachable = false;
// one draft's saves on a slow link, and what Tern holds of each draft
let slowId = "";
let slow: Promise<void> = Promise.resolve();
const onTern = new Map<string, string>();
mock.module("expo-router", () => ({ router: { push: (r: unknown) => pushed.push(r), replace: (r: unknown) => pushed.push(r) } }));
mock.module(`${WORK}/src/lib/client.ts`, () => ({
  useToast: { getState: () => toast },
  noAnswer: (e: unknown) => e instanceof ApiError && e.status === 0,
  api: {
    saveDraft: async (id: string, _m: unknown, d: { text?: string; body?: string }, now: boolean) => {
      calls.push(`save ${id}${now ? " now" : ""}`);
      if (id === slowId) await slow;
      else await gate.open;
      if (!unreachable) onTern.set(id, d.text ?? d.body ?? "");
      if (unreachable) throw new ApiError(0, "Can't reach Tern.");
      if (refuse) throw new ApiError(refuse, "This draft has been sent or discarded");
      return { ok: true };
    },
    deleteDraft: async (id: string) => (calls.push(`delete ${id}`), { ok: true }),
    openDraft: async () => ({ id: "w1", accountId: "a1", mode: "reply", to: "ada@x.dev", cc: "", subject: "Re: Plans", text: "Sure", threadId: "t1", quote: "m1" }),
  },
}));

const { useConnection } = await import("../src/lib/connection");
const { discardDraft, isKept, isWaiting, openDraft, returned, saveDraft, sending, takeDraft } = await import("../src/lib/drafts");

const draft = (id: string): ComposeDraft => ({ id, mode: "new", from: "a1", to: "ada@x.dev", cc: "", bcc: "", subject: "Plans", body: "Hi" });

beforeEach(() => {
  calls.length = 0;
  pushed.length = 0;
  refuse = null;
  unreachable = false;
  files.clear();
  gate.open = Promise.resolve();
  slowId = "";
  onTern.clear();
  useConnection.setState({ online: true });
});

test("a draft saved while Tern can't be reached is kept on the phone, and saved to Tern once it answers", async () => {
  unreachable = true;
  const d = { ...draft("off1"), body: "Written on the train" };
  expect(await saveDraft(d)).toBe(true);
  expect(isWaiting("off1")).toBe(true);
  expect(files.get("waiting-drafts.json")).toEqual([{ server: "http://tern", draft: d }]);
  useConnection.setState({ online: false });
  // Tern answers again
  unreachable = false;
  calls.length = 0;
  useConnection.setState({ online: true });
  await new Promise((r) => setTimeout(r, 1_100));
  expect(calls).toEqual(["save off1 now"]);
  expect(isWaiting("off1")).toBe(false);
  expect(files.get("waiting-drafts.json")).toBeUndefined();
});

test("a draft kept on the phone as the app closed goes to Tern the next time it opens", async () => {
  files.set("waiting-drafts.json", [{ server: "http://tern", draft: draft("off2") }, { server: "http://other", draft: draft("off3") }]);
  session.setState({ loaded: false });
  session.setState({ loaded: true });
  await new Promise((r) => setTimeout(r, 1_100));
  expect(calls).toEqual(["save off2 now"]);
  // another Tern's waits for a pairing with it again
  expect(files.get("waiting-drafts.json")).toEqual([{ server: "http://other", draft: draft("off3") }]);
});

test("a draft kept on the phone that's then sent or deleted isn't saved back to Drafts", async () => {
  unreachable = true;
  await saveDraft(draft("off4"));
  await saveDraft(draft("off5"));
  sending("off4");
  discardDraft(draft("off5"));
  expect(files.get("waiting-drafts.json")).toBeUndefined();
  returned("off4");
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

test("two drafts written offline: one changed again as Tern comes back keeps its newer text, not the one kept offline", async () => {
  unreachable = true;
  useConnection.setState({ online: false });
  expect(await saveDraft({ ...draft("A"), body: "A offline" })).toBe(true);
  expect(await saveDraft({ ...draft("B"), body: "B offline" })).toBe(true);
  // Tern answers again, on a slow link: the first kept draft's save takes a moment
  let go!: () => void;
  slowId = "A";
  slow = new Promise((r) => (go = r));
  unreachable = false;
  useConnection.setState({ online: true });
  await new Promise((r) => setTimeout(r, 1_100));
  // meanwhile the person carries on writing B in the composer, and it saves
  expect(await saveDraft({ ...draft("B"), body: "B written later" })).toBe(true);
  expect(onTern.get("B")).toBe("B written later");
  go();
  await new Promise((r) => setTimeout(r, 50));
  // Tern keeps what was written last
  expect(onTern.get("B")).toBe("B written later");
  expect(isWaiting("A")).toBe(false);
});
