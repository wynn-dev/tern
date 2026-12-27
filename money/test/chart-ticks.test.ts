import { expect, test } from "bun:test"
import { roundTicks } from "../src/components/charts/ticks"

test("a chart's steps are round, even and hold every value", () => {
  expect(roundTicks([-60_660, 83_630])).toEqual([-100_000, 0, 100_000])
  expect(roundTicks([0, 571_808])).toEqual([0, 200_000, 400_000, 600_000])
  expect(roundTicks([-50_000, -1])).toEqual([-60_000, -40_000, -20_000, 0])
  expect(roundTicks([12])).toEqual([0, 100])
  expect(roundTicks([])).toEqual([0])
  expect(roundTicks([0, 0])).toEqual([0])
})
