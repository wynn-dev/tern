import { expect, test } from "bun:test";
import { listDate } from "./format";
import { draftTo, fullSwipeAt, PILL, pillHeight, pillOffset, pillsRoom, pillWidth, preview, rowActions, rowLabel, stacksDate, swiped, rowExit, swipeRelease, leadingRuns } from "./row";
import type { Thread } from "./types";

const now = new Date(2026, 11, 3, 15, 0);
const t = {
  account_id: "a", thread_id: "t", subject: "Sunday dinner?", snippet: "Are you still coming Sunday?", last_date: new Date(2026, 11, 2, 9, 0).getTime(),
  participants: [{ name: "Linda Rivera", email: "linda@example.com" }], count: 1, unread: 0, starred: 0, in_inbox: 1, in_sent: 0, in_trash: 0,
  in_spam: 0, has_attachments: 0, labels: [], category: null, priority: null, summary: null, needs_reply: null, ai_at: null,
} satisfies Thread;

test("VoiceOver reads a row as Mail does: flags, who, subject, when, then the preview", () => {
  expect(rowLabel(t, { now })).toBe("Linda Rivera, Sunday dinner?, Yesterday, Are you still coming Sunday?");
});

test("the row's marks are read too: unread, starred, messages, attachment, the account in a mixed list", () => {
  const busy = { ...t, unread: 2, starred: 1, count: 3, has_attachments: 1, summary: "Mom asks about Sunday" };
  expect(rowLabel(busy, { account: "sam@northwind.io", now })).toBe(
    "Unread, Starred, Linda Rivera, Sunday dinner?, Yesterday, 3 messages, Attachment, In sam@northwind.io, Mom asks about Sunday",
  );
});

test("VoiceOver's actions rotor has the swipes first, then the rest of the long-press menu, as Mail's does", () => {
  expect(rowActions(t).map((a) => a.label)).toEqual(["Archive", "Trash", "Star", "Mark as Unread", "Reply", "Reply All", "Forward", "Select", "Report Spam"]);
  expect(rowActions({ ...t, unread: 1, starred: 1, in_inbox: 0, in_trash: 1, in_spam: 1 }).map((a) => a.name)).toEqual([
    "inbox", "untrash", "unstar", "read", "reply", "replyAll", "forward", "select", "notspam",
  ]);
  // each one carries the menu item it runs, so the rotor and the long press do the same thing
  expect(rowActions(t)[0].item).toMatchObject({ action: "archive" });
  expect(rowActions(t).find((a) => a.name === "forward")?.item).toMatchObject({ compose: "forward" });
});

test("a draft in Drafts has its swipe's one action: Delete Draft, not Trash, which would take the conversation", () => {
  const draft = { ...t, draft: { to: [], snippet: "", date: 0 } };
  expect(rowActions(draft).map((a) => [a.name, a.label])).toEqual([["deleteDraft", "Delete Draft"]]);
  expect(rowActions(draft)[0].item.action).toBeUndefined();
});

test("a search result says where it is; a draft in Drafts reads as who it's to, never as unread", () => {
  expect(rowLabel(t, { place: "Archived", now })).toBe("Linda Rivera, Sunday dinner?, Yesterday, In Archived, Are you still coming Sunday?");
  const draft = { ...t, unread: 1, draft: { to: [{ name: "Marco Bellini", email: "marco@lumen.com" }], snippet: "", date: new Date(2026, 11, 3, 9, 30).getTime() } };
  // the draft's own date, not the conversation's
  expect(rowLabel(draft, { now })).toBe(`Draft to Marco Bellini, Sunday dinner?, ${listDate(draft.draft.date, now)}, Nothing written yet`);
});

test("a draft is to the one name, or first names, or no one yet", () => {
  const a = { name: "Marco Bellini", email: "m@x.com" }, b = { name: "", email: "jo@y.com" };
  expect(draftTo({ to: [a], snippet: "", date: 0 })).toBe("Marco Bellini");
  expect(draftTo({ to: [a, b], snippet: "", date: 0 })).toBe("Marco, jo");
  expect(draftTo({ to: [], snippet: "", date: 0 })).toBe("no one yet");
});

test("the date goes under the sender only at the accessibility text sizes", () => {
  expect(stacksDate(1)).toBe(false);
  expect(stacksDate(1.35)).toBe(false); // the largest size short of the accessibility ones
  expect(stacksDate(1.65)).toBe(true);
  expect(stacksDate(3.12)).toBe(true);
});

test("a full swipe is past the buttons and over half the row, so showing the buttons never archives", () => {
  expect(fullSwipeAt(375, 234)).toBe(250); // folded: just past the three buttons, two thirds of the row
  expect(fullSwipeAt(600, 234)).toBe(360); // a wide list column: over half of it
});

test("the full swipe still waits past the rounded buttons' room: three of them, then a thumb's give", () => {
  expect(pillsRoom(3)).toBe(224);
  expect(fullSwipeAt(375, pillsRoom(3))).toBe(240); // the row rests open at 224, so letting go there never archives
  expect(fullSwipeAt(375, pillsRoom(3))).toBeGreaterThan(pillsRoom(3));
});

test("swipe buttons share what the row uncovers, each inset, and fit their room exactly once it's open", () => {
  const room = pillsRoom(3);
  expect(pillWidth(room, 3)).toBe(PILL.width);
  // the outermost sits its inset from the edge, each one inward a button and a gap further
  expect([0, 1, 2].map((i) => pillOffset(room, 3, i))).toEqual([PILL.edge + 2 * (PILL.width + PILL.gap), PILL.edge + PILL.width + PILL.gap, PILL.edge]);
  // the innermost leaves the gap between itself and the row
  expect(pillOffset(room, 3, 0) + PILL.width + PILL.gap).toBe(room);
  // half open, they're half grown, together; shut, they're nothing, never negative
  expect(pillWidth(PILL.edge + 3 * PILL.gap + 3 * 30, 3)).toBe(30);
  expect(pillWidth(0, 3)).toBe(0);
  expect(pillWidth(PILL.edge, 1)).toBe(0);
  // stretched past their room, they keep growing under the finger
  expect(pillWidth(room + 30, 3)).toBe(PILL.width + 10);
});

test("a swipe button swells from a dot to the row's height less its insets, and no taller", () => {
  expect(pillHeight(0, 80)).toBe(0);
  expect(pillHeight(10, 80)).toBe(12); // a capsule while small
  expect(pillHeight(PILL.width, 80)).toBe(80 - 2 * PILL.inset);
  expect(pillHeight(500, 80)).toBe(80 - 2 * PILL.inset);
  expect(pillHeight(Infinity, 4)).toBe(0); // a row too short for any never makes one inside out
});

test("one row's swipe buttons show at a time, and a tap or scroll closes them before doing anything else", () => {
  const shut: string[] = [];
  const a = { close: () => shut.push("a") };
  const b = { close: () => shut.push("b") };
  // nothing open: a tap opens the thread
  expect(swiped.closeOpen()).toBe(false);
  swiped.opened(a);
  // another row swiped open closes the first
  swiped.opened(b);
  expect(shut).toEqual(["a"]);
  // the next tap only closes it; the one after is a tap again
  expect(swiped.closeOpen()).toBe(true);
  expect(shut).toEqual(["a", "b"]);
  expect(swiped.closeOpen()).toBe(false);
  // a row that shut by itself (its action ran, or it was swiped back) isn't closed again
  swiped.opened(a);
  swiped.closed(a);
  expect(swiped.closeOpen()).toBe(false);
  // nor does a row that has gone forget another that's open
  swiped.opened(b);
  swiped.closed(a);
  expect(swiped.closeOpen()).toBe(true);
});

test("a row that goes with its buttons out (a search, another mailbox) doesn't swallow the new list's first tap", () => {
  const a = { close: () => {} };
  swiped.opened(a);
  // the swipeable never says it shut as it unmounts: the row forgets itself (ThreadRow's unmount effect)
  swiped.closed(a);
  expect(swiped.closeOpen()).toBe(false); // the first tap on the new list opens its thread
});

test("a search result previews the mail's own words when they, not the summary, have what was searched for", () => {
  const r = { summary: "Priya needs your roadmap section by Thursday", snippet: "Could you send me your slides on latency?" };
  expect(preview(r)).toBe(r.summary);
  expect(preview(r, ["latency"])).toBe(r.snippet);
  expect(preview(r, ["roadmap"])).toBe(r.summary);
  expect(preview(r, ["nowhere"])).toBe(r.summary);
  expect(preview({ summary: null, snippet: "Hi" }, ["latency"])).toBe("Hi");
  // a hit well into the mail: the preview starts a few words before it, so it's on the row's lines
  const long = { summary: "Priya needs your roadmap section by Thursday", snippet: "Hi Sam, We're pulling the Q4 roadmap deck together for the board on Monday. Could you send your latency numbers?" };
  expect(preview(long, ["latency"])).toBe("…Could you send your latency numbers?");
});

test("a row going off the edge goes once: a second tap on its buttons, or on the row, in the slide does nothing", () => {
  const exit = rowExit();
  expect(exit.going).toBe(false);
  expect(exit.start()).toBe(true); // Trash tapped
  expect(exit.start()).toBe(false); // Trash (or Archive) tapped again while it slides
  expect(exit.going).toBe(true); // a tap on the row then doesn't open it
  exit.back(); // the list kept it (All Mail), and it slid back
  expect(exit.start()).toBe(true);
});

// A full swipe held past the tick, then cancelled by iOS (a call, Control Center): the swipe settled it as a letting go
// and said it would open, and the row archived, or deleted a draft, without the finger ever lifting.
test("a cancelled touch never runs what a swipe would on letting go; a lifted one does, whichever is heard first", () => {
  const r = swipeRelease();
  const did: string[] = [];
  const settle = () => r.settle(() => did.push("archive"), () => did.push("back"));
  r.began();
  settle(); // the swipe says it will open before the touch's end is heard
  r.ended(true);
  expect(did).toEqual(["back"]);
  r.began();
  r.ended(true); // the cancel heard first
  settle();
  expect(did).toEqual(["back", "back"]);
  r.began();
  settle();
  r.ended(false);
  r.began();
  r.ended(false);
  settle();
  expect(did).toEqual(["back", "back", "archive", "archive"]);
  // a new touch forgets the last one's end, and what was waiting on it
  r.began();
  settle();
  r.began();
  r.ended(false);
  expect(did).toEqual(["back", "back", "archive", "archive"]);
});

// A second swipe on a row resting open, its touch unheard by the watcher: it reused the first swipe's letting go, so a
// cancel still deleted the draft; and after a cancelled first swipe, a real second full swipe did nothing.
test("a drag whose touch wasn't heard down never runs on an earlier touch's letting go", () => {
  const r = swipeRelease();
  const did: string[] = [];
  const settle = () => r.settle(() => did.push("deleteDraft"), () => did.push("back"));
  r.began();
  r.ended(false); // the first swipe, let go: it opened the row
  r.dragged(); // a second drag, no touch heard
  settle();
  expect(did).toEqual(["back"]);
  r.began();
  r.ended(true); // a cancelled swipe
  r.began(); // then a real one, heard
  r.dragged();
  settle();
  r.ended(false);
  expect(did).toEqual(["back", "deleteDraft"]);
});

// From the trailing buttons open, a drag back right past Read's line popped and ticked Read, though letting go only shuts.
test("only a drag from shut can run Read: one from the trailing buttons open can only shut the row", () => {
  expect(leadingRuns("shut")).toBe(true);
  expect(leadingRuns("right")).toBe(false); // the library's name for a drag that starts with the trailing buttons open
  expect(leadingRuns("left")).toBe(true);
});
