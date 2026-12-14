// pairOneToOne with made-up rows: the most pairs first, then the lowest
// costs part by part, where a greedy pick in either order misses a pair.
import { describe, expect, test } from "vitest"
import { pairOneToOne } from "@/server/data"

const within = (slack: number) => (row: number, leg: number) =>
  Math.abs(row - leg) <= slack * Math.abs(row) ? [Math.abs(row - leg)] : null

describe("pairOneToOne", () => {
  test("makes the most pairs when the oldest fit would take a later row's only one", () => {
    // $1030 fits both legs, $1000 only the first.
    expect(pairOneToOne([1030, 1000], [1000, 1060], within(0.03))).toEqual([
      [0, 1],
      [1, 0],
    ])
    // $100 fits both legs, $95 only the first.
    expect(pairOneToOne([100, 95], [97.5, 100], within(0.03))).toEqual([
      [0, 1],
      [1, 0],
    ])
  })

  test("among as many pairs, the lowest first part, then the lowest next", () => {
    expect(pairOneToOne([100, 100], [100, 101], within(0.03))).toEqual([
      [0, 0],
      [1, 1],
    ])
    // Equal amounts: the closest dates win, days apart on both sides.
    const day = (l: number, r: number) =>
      Math.abs(l - r) <= 4 ? [0, Math.abs(l - r)] : null
    expect(pairOneToOne([3, 6], [1, 4], day)).toEqual([
      [0, 0],
      [1, 1],
    ])
  })

  test("leaves rows without a fit alone", () => {
    expect(pairOneToOne([100, 500], [100], within(0))).toEqual([[0, 0]])
    expect(pairOneToOne([], [100], within(0))).toEqual([])
  })
})
