import { expect, mock, test } from "bun:test";

mock.module("expo-haptics", () => ({
  selectionAsync: async () => {},
  impactAsync: async () => {},
  notificationAsync: async () => {},
  ImpactFeedbackStyle: { Light: "light", Medium: "medium" },
  NotificationFeedbackType: { Success: "success", Warning: "warning", Error: "error" },
}));
const { createHaptics } = await import("./haptics");

function setup() {
  let t = 1_000;
  const played: string[] = [];
  const rec = (name: string) => async () => void played.push(name);
  const h = createHaptics(
    { select: rec("select"), light: rec("light"), medium: rec("medium"), success: rec("success"), warning: rec("warning"), error: rec("error") },
    () => t,
  );
  return { h, played, wait: (ms: number) => void (t += ms) };
}

test("each event plays its own feel", () => {
  const { h, played, wait } = setup();
  for (const f of [h.select, h.removed, h.success, h.warning, h.error]) {
    f();
    wait(500);
  }
  expect(played).toEqual(["select", "light", "success", "warning", "error"]);
});

test("a tap and the action it runs at once buzz once, not twice on top of each other", () => {
  const { h, played, wait } = setup();
  h.select();
  h.removed();
  wait(200);
  h.removed();
  expect(played).toEqual(["select", "light"]);
});

test("letting go of a swipe past its threshold runs the action quietly: the tick was its feedback", () => {
  const { h, played, wait } = setup();
  h.threshold();
  wait(400);
  h.select(); // the read toggle the swipe runs on release
  expect(played).toEqual(["medium"]);
  wait(2_000);
  h.select();
  expect(played).toEqual(["medium", "select"]);
});

test("dragging back under the threshold gives the next action its feedback again", () => {
  const { h, played, wait } = setup();
  h.threshold();
  wait(300);
  h.released();
  wait(300);
  h.select();
  expect(played).toEqual(["medium", "select"]);
});

test("a failure always says so, even right after a threshold's tick", () => {
  const { h, played, wait } = setup();
  h.threshold();
  wait(10);
  h.error();
  expect(played).toEqual(["medium", "error"]);
});
