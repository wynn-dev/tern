import { afterAll, beforeEach, expect, test } from "bun:test";
import { editCompose, liveDraft, onLeaving, useStore, type ComposeDraft } from "../src/web/lib/store";

/** What left the composer, and how: lib/drafts saves these to Drafts or deletes them. */
let left: string[] = [];
const was = onLeaving({
  putAway: (d, edited) => left.push(`away ${d.text || d.mode}${edited ? " (edited)" : ""}`),
  discard: (d, edited) => left.push(`discard ${d.text || d.mode}${edited ? " (edited)" : ""}`),
  moved: (from: ComposeDraft, to: ComposeDraft) => left.push(`moved ${from.id === to.id ? "same" : "new"} id`),
});

const realConfirm = globalThis.confirm;
// files share one process: leave no draft open, lib/drafts' own handlers and the real confirm for the next one
afterAll(() => {
  s().closeCompose();
  onLeaving(was);
  globalThis.confirm = realConfirm;
});

const s = () => useStore.getState();
const type = (p: { text?: string; to?: string }) => editCompose({ ...liveDraft()!, ...p });
const reply = { mode: "reply" as const, accountId: "work", threadId: "t1", to: "priya@x.io", subject: "Re: Roadmap", quoted: "\n\n> hi" };

beforeEach(() => {
  s().closeCompose();
  left = [];
});

test("opening another compose over a draft with text puts that one away in Drafts, never asking", () => {
  s().openCompose(reply);
  type({ text: "Half a reply" });
  s().openCompose();
  expect(left).toEqual(["away Half a reply (edited)"]);
  expect(s().compose!.mode).toBe("new");
});

test("an untouched draft leaves as one with nothing of its own: lib/drafts keeps it only if it's in Drafts already", () => {
  s().openCompose(reply);
  s().openCompose({ mode: "forward", to: "", subject: "Fwd: Roadmap", text: "\n\n---------- Forwarded message ----------\nhi" });
  expect(left).toEqual(["away reply"]);
  expect(s().compose!.mode).toBe("forward");
});

test("opening the draft that's open already just shows it", () => {
  s().openCompose({ ...reply, id: "d1" });
  type({ text: "Thursday works" });
  s().minimizeCompose(true);
  s().openCompose({ ...reply, id: "d1", text: "an older copy" });
  expect(left).toEqual([]);
  expect(liveDraft()!.text).toBe("Thursday works");
  expect(s().composeMinimized).toBe(false);
});

test("replying again to the thread you're answering brings the reply back", () => {
  s().openCompose(reply);
  const id = s().compose!.id;
  type({ text: "Thursday works" });
  s().minimizeCompose(true);
  s().openCompose(reply);
  expect(left).toEqual([]);
  expect(s().compose!.id).toBe(id);
  expect(s().composeMinimized).toBe(false);
});

test("switching to reply all on the reply you're writing adds its Cc and keeps your text, under a new id Drafts follows", () => {
  s().openCompose(reply);
  type({ text: "Thursday works" });
  s().openCompose({ ...reply, cc: "dana@x.io, lee@x.io" });
  expect(left).toEqual(["moved new id"]);
  expect(liveDraft()).toMatchObject({ id: s().compose!.id, to: "priya@x.io", cc: "dana@x.io, lee@x.io", text: "Thursday works" });
  s().openCompose(reply);
  expect(liveDraft()).toMatchObject({ cc: "", text: "Thursday works" });
});

test("Esc and X put it away; the bin discards it; neither asks", () => {
  globalThis.confirm = () => {
    throw new Error("asked");
  };
  s().openCompose();
  type({ to: "ada@x.io" });
  s().putAwayCompose();
  expect(s().compose).toBeNull();
  s().openCompose();
  type({ text: "Never mind" });
  s().discardCompose();
  expect(s().compose).toBeNull();
  s().openCompose();
  s().discardCompose();
  expect(left).toEqual(["away new (edited)", "discard Never mind (edited)", "discard new"]);
});

test("an AI-drafted reply counts as edited from the start", () => {
  s().openCompose({ ...reply, text: "Thursday works for me.", generated: true });
  s().putAwayCompose();
  expect(left).toEqual(["away Thursday works for me. (edited)"]);
});

test("answering another message or account never carries over the previous reply, even with identical recipients", () => {
  s().openCompose({ ...reply, quote: "m1" });
  type({ text: "Private to the first message" });
  s().openCompose({ ...reply, quote: "m2" });
  expect(left).toEqual(["away Private to the first message (edited)"]);
  expect(liveDraft()).toMatchObject({ quote: "m2", text: "" });
  type({ text: "Work only" });
  s().openCompose({ ...reply, accountId: "personal", quote: "m2", to: "someone@x.io" });
  expect(left.at(-1)).toBe("away Work only (edited)");
  expect(liveDraft()).toMatchObject({ accountId: "personal", quote: "m2", text: "" });
});
