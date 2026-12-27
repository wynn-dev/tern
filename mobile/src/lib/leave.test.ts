import { expect, test } from "bun:test";
import { leaveThen, setLeaveGuard } from "./leave";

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

test("an older sheet's clear leaves a newer guard in place, and clearing twice takes nobody else's", () => {
  const clearOld = setLeaveGuard((go) => go());
  const asked: (() => void)[] = [];
  const clearNew = setLeaveGuard((go) => asked.push(go));
  clearOld();
  clearOld();
  let went = 0;
  leaveThen(() => went++);
  expect(went).toBe(0);
  expect(asked).toHaveLength(1);
  clearNew();
});

test("of two sheets, the top one closes first, and one that keeps its changes keeps both", () => {
  const order: string[] = [];
  const clearUnder = setLeaveGuard((go) => { order.push("under"); go(); });
  const clearTop = setLeaveGuard((go) => { order.push("top"); go(); });
  leaveThen(() => order.push("went"));
  expect(order).toEqual(["top", "under", "went"]);
  clearTop();
  const clearKept = setLeaveGuard(() => { order.push("kept"); });
  order.length = 0;
  leaveThen(() => order.push("went"));
  expect(order).toEqual(["kept"]);
  clearKept();
  clearUnder();
});
