import { expect, test } from "bun:test";
import type { ComposeDraft } from "./compose";
import { carriedReply, dockedReply, minimisedTitle, minimisesOnClose, useMinimised } from "./minimised";

test("only the exact conversation resumes the inline draft, at its own selection and day", () => {
  const d = draft("reply", { mode: "reply", account: "one", thread: "thread", quote: "original" });
  const place = { selection: { start: 2, end: 2 }, day: 132, times: true, carry: true };
  const m = useMinimised.getState();
  m.put(d, place);
  expect(dockedReply(useMinimised.getState(), "one", "thread")).toEqual({ draft: d, message: "original", ...place });
  expect(dockedReply(useMinimised.getState(), "two", "thread")).toBeNull();
  expect(dockedReply(useMinimised.getState(), "one", "different")).toBeNull();
  m.put(d); // the full sheet may carry additional recipients or files
  expect(dockedReply(useMinimised.getState(), "one", "thread")).toBeNull();
  m.clear();
});

const draft = (id: string, extra: Partial<ComposeDraft> = {}): ComposeDraft => ({ id, mode: "new", from: "a1", to: "ada@x.dev", cc: "", bcc: "", subject: "", body: "Hi", ...extra });

test("an empty reply's day crosses the fold once, without saving it over the parked draft", () => {
  const state = useMinimised.getState();
  state.put(draft("other"));
  const empty = { account: "work", thread: "original", message: "incoming", reference: { account: "home", thread: "reference" }, day: 113, times: true };
  useMinimised.setState({ empty });
  expect(state.takeEmpty("work", "reference")).toBeNull();
  expect(state.takeEmpty("home", "reference")).toEqual(empty);
  expect(state.takeEmpty("home", "reference")).toBeNull();
  expect(state.take()?.id).toBe("other");
  useMinimised.setState({ empty });
  state.clear();
  expect(state.takeEmpty("home", "reference")).toBeNull();
});

test("a sheet swiped down with something written puts its draft away; Cancel, Send and Delete don't", () => {
  expect(minimisesOnClose({ closedOnPurpose: false, holds: true })).toBe(true);
  // nothing written: it just goes, as in Mail
  expect(minimisesOnClose({ closedOnPurpose: false, holds: false })).toBe(false);
  // Cancel's Save Draft or Delete Draft
  expect(minimisesOnClose({ closedOnPurpose: true, holds: true })).toBe(false);
});

test("the bar holds one draft: another put away takes its place, and opening it takes it off the bar", () => {
  const m = useMinimised.getState();
  m.put(draft("d1"));
  m.put(draft("d2"));
  expect(useMinimised.getState().draft?.id).toBe("d2");
  // a different draft opened (from Drafts) leaves the bar as it is
  expect(useMinimised.getState().take("d1")).toBeNull();
  expect(useMinimised.getState().draft?.id).toBe("d2");
  // the same one opened from Drafts, or from the bar, takes it off
  expect(useMinimised.getState().take("d2")?.id).toBe("d2");
  expect(useMinimised.getState().draft).toBeNull();
  m.put(draft("d3"));
  m.clear();
  expect(useMinimised.getState().draft).toBeNull();
});

test("VoiceOver is taken to the bar once, by the first bar to show a draft just put away", () => {
  const m = useMinimised.getState();
  m.put(draft("d1"));
  expect(useMinimised.getState().claim()).toBe(true);
  // the other screens' bars, and this one drawn again, leave focus where it is
  expect(useMinimised.getState().claim()).toBe(false);
  // another put away: once more
  m.put(draft("d2"));
  // opened again before any bar showed it: nothing to take focus to
  useMinimised.getState().take("d2");
  expect(useMinimised.getState().claim()).toBe(false);
  m.put(draft("d3"));
  m.clear();
  expect(useMinimised.getState().claim()).toBe(false);
});

test("the bar says the subject, else what kind of message it is", () => {
  expect(minimisedTitle(draft("d", { subject: "  Lunch on Friday " }))).toBe("Lunch on Friday");
  expect(minimisedTitle(draft("d"))).toBe("New Message");
  expect(minimisedTitle(draft("d", { mode: "replyAll" }))).toBe("Reply All");
});


test("a fold while checking a different message restores the pinned recipient, selection and target", () => {
  const d = draft("one", { mode: "reply", account: "a1", thread: "original", quote: "m1" });
  const reference = { account: "two", thread: "other" };
  const place = { selection: { start: 1, end: 1 }, times: true, day: 150, carry: true, reference };
  useMinimised.getState().put(d, place);
  expect(carriedReply(useMinimised.getState(), "a1", "other")).toBeNull();
  expect(carriedReply(useMinimised.getState(), "two", "other")).toEqual({ ...place, draft: d, message: "m1", account: "a1", thread: "original" });
  useMinimised.getState().put(d, { ...place, carry: false });
  expect(carriedReply(useMinimised.getState(), "two", "other")).toBeNull();
  useMinimised.getState().clear();
});


test("tapping a parked inline draft from a reference asks only the original reader to resume", () => {
  const d = draft("one", { mode: "reply", account: "work", thread: "original", quote: "m1" });
  const m = useMinimised.getState();
  m.put(d, { selection: { start: 1, end: 1 }, times: true, day: 150, carry: false, reference: { account: "two", thread: "other" } });
  expect(m.resume("stale")).toBeNull();
  expect(m.resume("one")).toEqual({ account: "work", thread: "original" });
  expect(carriedReply(useMinimised.getState(), "work", "original")).toMatchObject({ resume: true, times: false, selection: { start: 1, end: 1 } });
  expect(carriedReply(useMinimised.getState(), "two", "other")).toBeNull();
  m.clear();
});
