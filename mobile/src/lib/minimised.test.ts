import { expect, test } from "bun:test";
import type { ComposeDraft } from "./compose";
import { minimisedTitle, minimisesOnClose, useMinimised } from "./minimised";

const draft = (id: string, extra: Partial<ComposeDraft> = {}): ComposeDraft => ({ id, mode: "new", from: "a1", to: "ada@x.dev", cc: "", bcc: "", subject: "", body: "Hi", ...extra });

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
