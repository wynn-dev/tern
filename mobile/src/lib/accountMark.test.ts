import { expect, test } from "bun:test";
import { shapeAt, shapeOf, SHAPES } from "./accountMark";

const accounts = [{ id: "a" }, { id: "b" }, { id: "c" }];

test("each account gets its own shape, in Tern's order, the first keeping its circle", () => {
  expect(accounts.map((a) => shapeOf(accounts, a.id))).toEqual(["circle", "square", "triangle"]);
  expect(new Set(SHAPES).size).toBe(SHAPES.length);
});

test("past five accounts the shapes come round again; an unknown account is a circle", () => {
  expect(shapeAt(5)).toBe("circle");
  expect(shapeAt(6)).toBe("square");
  expect(shapeOf(accounts, "zzz")).toBe("circle");
  expect(shapeOf(undefined, "a")).toBe("circle");
});
