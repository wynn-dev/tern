import { expect, test } from "bun:test";
import { heldGuard, leaveThen, setLeaveGuard } from "./leave";

test("with no guard set, a move runs at once", () => {
  let went = 0;
  leaveThen(() => went++);
  expect(went).toBe(1);
});

test("a guard set gets the move instead, and clearing it lets moves through again", () => {
  const asked: (() => void)[] = [];
  const clear = setLeaveGuard((go) => asked.push(go));
  let went = 0;
  leaveThen(() => went++);
  expect(went).toBe(0);
  expect(asked).toHaveLength(1);
  asked[0]();
  expect(went).toBe(1);
  clear();
  leaveThen(() => went++);
  expect(went).toBe(2);
});

test("an older screen's clear leaves a newer guard in place", () => {
  const clearOld = setLeaveGuard((go) => go());
  const asked: (() => void)[] = [];
  const clearNew = setLeaveGuard((go) => asked.push(go));
  clearOld();
  let went = 0;
  leaveThen(() => went++);
  expect(went).toBe(0);
  expect(asked).toHaveLength(1);
  clearNew();
});

function holder(held: boolean) {
  const listeners = new Set<() => void>();
  const asked: (() => void)[] = [];
  const state = { held };
  const g = heldGuard({
    held: () => state.held,
    onChange: (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    ask: (go) => asked.push(go),
  });
  const set = (h: boolean) => {
    state.held = h;
    [...listeners].forEach((l) => l());
  };
  return { g, asked, listeners, set };
}

test("not held, the guard asks at once", () => {
  const h = holder(false);
  h.g.guard(() => {});
  expect(h.asked).toHaveLength(1);
  expect(h.listeners.size).toBe(0);
});

test("held (Money just back, checking access), the move waits and asks once it's let go, once", () => {
  const h = holder(true);
  let went = 0;
  h.g.guard(() => went++);
  expect(h.asked).toHaveLength(0);
  h.set(true);
  expect(h.asked).toHaveLength(0);
  h.set(false);
  expect(h.asked).toHaveLength(1);
  expect(h.listeners.size).toBe(0);
  h.set(false);
  expect(h.asked).toHaveLength(1);
  h.asked[0]();
  expect(went).toBe(1);
});

test("a newer move replaces one still waiting", () => {
  const h = holder(true);
  const went: string[] = [];
  h.g.guard(() => went.push("first"));
  h.g.guard(() => went.push("second"));
  expect(h.listeners.size).toBe(1);
  h.set(false);
  h.asked.forEach((go) => go());
  expect(went).toEqual(["second"]);
});

test("stop drops a waiting move as the screen goes", () => {
  const h = holder(true);
  h.g.guard(() => {});
  h.g.stop();
  expect(h.listeners.size).toBe(0);
  h.set(false);
  expect(h.asked).toHaveLength(0);
});
