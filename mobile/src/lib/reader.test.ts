import { expect, test } from "bun:test";
import { accessibilitySize, detailLabelWidth, foldRange, inviteTitleLines, linesAt, messageControls, newest, pendingDrafts, readerPlace, referenceEdge, replyAnchor, withoutHeldReply } from "./reader";

const msg = (id: string, unread = false) => ({ id, labels: unread ? ["INBOX", "UNREAD"] : ["INBOX"] });

test("unread messages open as they arrive, and stay open once read (they don't fold away under you)", () => {
  const p = readerPlace("a", "t1");
  p.see([msg("1"), msg("2", true), msg("3", true)]);
  expect([...p.opened].sort()).toEqual(["2", "3"]);
  // opening it marks it read: the refetched messages aren't unread any more
  p.see([msg("1"), msg("2"), msg("3")]);
  expect([...p.opened].sort()).toEqual(["2", "3"]);
});

test("an unread message can be collapsed, and a reply arriving keeps the one you were reading open", () => {
  const p = readerPlace("a", "t2");
  p.see([msg("1", true), msg("2")]);
  p.toggle("1");
  p.see([msg("1"), msg("2")]);
  expect(p.opened.has("1")).toBe(false);
  p.see([msg("1"), msg("2"), msg("3", true)]);
  expect([...p.opened].sort()).toEqual(["2", "3"]);
});

test("a reader carries on where the last one was only across a fold, not when the thread is opened again later", () => {
  let now = 0;
  const p = readerPlace("a", "t3", () => now);
  expect(p.carried()).toBe(false);
  const leave = p.enter();
  // unfolding: the pane's reader comes while the pushed one is still there
  expect(p.carried()).toBe(true);
  leave();
  now += 300;
  expect(p.carried()).toBe(true);
  now += 60_000;
  expect(p.carried()).toBe(false);
  expect(readerPlace("a", "t3")).toBe(p);
});

test("a manual scroll while writing survives the carried reply in either posture", () => {
  const place = readerPlace("a", "review");
  const leave = place.enter();
  expect(place.followReply(place.carried())).toBe(true);
  place.y = 428;
  place.manualReply = true;
  const folded = readerPlace("a", "review");
  expect(folded.followReply(folded.carried())).toBe(false);
  expect(folded.y).toBe(428);
  leave();
  expect(place.followReply(place.carried())).toBe(false);
  expect(place.followReply(false)).toBe(true);
});

test("a standalone Find result keeps the message menu on the newest incoming turn", () => {
  expect(messageControls(true, false, true)).toEqual({ last: true, showActions: true });
  expect(messageControls(true, false, false).showActions).toBe(false);
  expect(messageControls(true, true, false).showActions).toBe(true);
  expect(messageControls(false, false, false).showActions).toBe(true);
});

test("a long thread folds the read messages between the first and the one before the first expanded", () => {
  // 13 messages, the last two unread: the first shows, 2–10 fold, 11 (what's answered) shows collapsed
  expect(foldRange(11, false)).toEqual({ from: 1, to: 10 });
  expect(foldRange(11, true)).toBeNull();
  // too few to be worth a fold
  expect(foldRange(4, false)).toBeNull();
  expect(foldRange(5, false)).toEqual({ from: 1, to: 4 });
  expect(foldRange(0, false)).toBeNull();
});

test("a draft below the thread isn't its newest message: the last one sent stays open", () => {
  const draft = { id: "d", labels: ["DRAFT"] };
  expect(newest([msg("1"), msg("2"), draft])).toBe(1);
  expect(newest([draft])).toBe(0);
  expect(newest([])).toBe(-1);
  const p = readerPlace("a", "t-draft");
  p.see([msg("1"), msg("2"), draft]);
  expect([...p.opened]).toEqual(["2"]);
});

test("an invite's title gets more lines as the text grows, never fewer than two", () => {
  expect(inviteTitleLines(1)).toBe(2);
  expect(inviteTitleLines(0.82)).toBe(2);
  expect(inviteTitleLines(1.235)).toBe(3);
  // accessibility extra-extra-extra-large: the words that took two lines take about six
  expect(inviteTitleLines(3.12)).toBe(7);
});

test("a one-line cap grows with the text too, so a long place or organizer isn't cut at the large sizes", () => {
  expect(linesAt(1, 1)).toBe(1);
  expect(linesAt(1, 1.353)).toBe(2);
  expect(linesAt(1, 3.12)).toBe(4);
});

test("side by side goes one above the other only at the accessibility sizes", () => {
  expect(accessibilitySize(1)).toBe(false);
  expect(accessibilitySize(1.353)).toBe(false); // extra-extra-extra-large, the largest usual size
  expect(accessibilitySize(1.647)).toBe(true); // AX1
  expect(accessibilitySize(3.12)).toBe(true);
});

test("Details' labels widen with the text, and go over their values at the accessibility sizes", () => {
  expect(detailLabelWidth(1)).toBe(40);
  expect(detailLabelWidth(0.82)).toBe(40);
  // the largest of the usual sizes: "From" at 19 pt needs about 43 pt
  expect(detailLabelWidth(1.353)).toBeGreaterThanOrEqual(46);
  expect(detailLabelWidth(1.647)).toBeNull();
  expect(detailLabelWidth(3.12)).toBeNull();
});

test("an offline reply in Outbox is no longer an editable draft in this conversation", () => {
  const draft = { id: "queued", account: "work", thread: "one" };
  const queued = [{ server: "local", draft }, { server: "other", draft: { ...draft, id: "other" } }];
  expect([...pendingDrafts(["held"], queued, "local", "work", "one")]).toEqual(["held", "queued"]);
  expect(pendingDrafts([], queued, "local", "home", "one").size).toBe(0);
  expect(pendingDrafts([], queued, "local", "work", "two").size).toBe(0);
});

test("withoutHeldReply: a held reply's own draft is left out by its id, never a draft begun beside it", () => {
  const m = (id: string, at: number, draft?: string) => ({ id, internal_date: at, labels: draft ? ["DRAFT"] : ["INBOX"], draft_id: draft });
  const ids = (ms: { id: string }[]) => ms.map((x) => x.id);
  // a quick reply sent before its first autosave never reached Drafts: an older draft in the thread stays
  const older = [m("a", 1), m("b", 2), m("begun-yesterday", 3, "older")];
  expect(ids(withoutHeldReply(older, new Set(["quick"])))).toEqual(["a", "b", "begun-yesterday"]);
  // a second reply begun during the hold is newer than the held one: it stays, the held one goes
  const second = [m("a", 1), m("held", 2, "r1"), m("second", 3, "r2")];
  expect(ids(withoutHeldReply(second, new Set(["r1"])))).toEqual(["a", "second"]);
  // two replies held at once: both go
  expect(ids(withoutHeldReply(second, new Set(["r1", "r2"])))).toEqual(["a"]);
  // a draft written in Gmail (no id of ours: Tern says null) is never taken for one
  const gmail = [m("a", 1), { ...m("theirs", 2), labels: ["DRAFT"], draft_id: null }];
  expect(ids(withoutHeldReply(gmail, new Set(["r1"])))).toEqual(["a", "theirs"]);
  const none = [m("a", 1), m("b", 2)];
  expect(withoutHeldReply(none, new Set(["r1"]))).toBe(none);
  expect(withoutHeldReply(second, new Set())).toBe(second);
});

test("withoutHeldReply: a Tern from before drafts carried ids (none has a draft_id at all) has the newest draft left out, as before", () => {
  // what such a Tern sends: no draft_id on any message, not even null
  const m = (id: string, at: number, draft = false) => ({ id, internal_date: at, labels: draft ? ["DRAFT"] : ["INBOX"] });
  const ids = (ms: { id: string }[]) => ms.map((x) => x.id);
  const thread = [m("a", 1), m("old-draft", 2, true), m("b", 3), m("held", 4, true)];
  expect(ids(withoutHeldReply(thread, new Set(["r1"])))).toEqual(["a", "old-draft", "b"]);
  // nothing held: all of it shows
  expect(withoutHeldReply(thread, new Set())).toBe(thread);
  // no draft in it yet (Tern hasn't saved it): nothing to leave out
  const none = [m("a", 1), m("b", 2)];
  expect(withoutHeldReply(none, new Set(["r1"]))).toBe(none);
  // this Tern's ids: a Gmail draft (null) beside a quick reply that never reached Drafts stays
  const gmail = [m("a", 1), { ...m("theirs", 2, true), draft_id: null }];
  expect(ids(withoutHeldReply(gmail, new Set(["quick"])))).toEqual(["a", "theirs"]);
});

test("reply keeps a whole short turn or the start of a tall body in view when the keyboard or type size changes", () => {
  const turn = { y: 233, height: 325 };
  expect(replyAnchor(turn, 80, 420)).toBe(233);
  expect(replyAnchor(turn, 80, 333)).toBe(233);
  expect(replyAnchor(turn, 80, 311)).toBe(309);
  expect(replyAnchor(turn, 80, 140)).toBe(309);
  expect(replyAnchor(turn, 0, 140)).toBe(233);
});


test("a short accessibility reference ends after complete lines instead of through the next baseline", () => {
  expect(referenceEdge(160, 1)).toBe(0);
  expect(referenceEdge(150, 3.57)).toBeCloseTo(150 - 4 - 24 * 3.57);
  expect(referenceEdge(182, 3.57)).toBeCloseTo(182 - 4 - 48 * 3.57);
  expect(referenceEdge(80, 3.57)).toBe(0);
});
