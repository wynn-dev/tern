import { beforeEach, expect, test } from "bun:test";
import { focusAfterRemoval, resetRowFocus, rotorActing } from "./rowFocus";

beforeEach(resetRowFocus);

test("archiving a row from the rotor moves VoiceOver to the row that takes its place", () => {
  rotorActing("a:2", 1000);
  expect(focusAfterRemoval(["a:1", "a:2", "a:3"], ["a:1", "a:3"], 1100)).toBe("a:3");
});

test("at the foot of the list it goes to the row above", () => {
  rotorActing("a:3", 1000);
  expect(focusAfterRemoval(["a:1", "a:2", "a:3"], ["a:1", "a:2"], 1100)).toBe("a:2");
});

test("the next row still listed is picked, past any that went at the same time", () => {
  rotorActing("a:2", 1000);
  expect(focusAfterRemoval(["a:1", "a:2", "a:3", "a:4"], ["a:1", "a:4"], 1100)).toBe("a:4");
});

test("an action that leaves the row listed (Star, Mark as Read) moves nothing, and waits for the row to go", () => {
  rotorActing("a:2", 1000);
  expect(focusAfterRemoval(["a:1", "a:2"], ["a:1", "a:2"], 1100)).toBeNull();
  expect(focusAfterRemoval(["a:1", "a:2"], ["a:1"], 1200)).toBe("a:1");
  // once used, a later change of the list doesn't move focus again
  expect(focusAfterRemoval(["a:1"], [], 1300)).toBeNull();
});

test("a row that goes long after the rotor action (a refetch) doesn't take focus, nor one never acted on", () => {
  expect(focusAfterRemoval(["a:1", "a:2"], ["a:1"], 1000)).toBeNull();
  rotorActing("a:2", 1000);
  expect(focusAfterRemoval(["a:1", "a:2"], ["a:1"], 5000)).toBeNull();
});

test("the last row going leaves nothing to focus", () => {
  rotorActing("a:1", 1000);
  expect(focusAfterRemoval(["a:1"], [], 1100)).toBeNull();
});
