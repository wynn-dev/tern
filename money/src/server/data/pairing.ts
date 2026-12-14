/**
 * Pairs two lists one to one: as many pairs as can be made, and among
 * those, the ones whose costs add up least, compared part by part (the
 * first part decides, the next only on a tie). cost answers null for two
 * that can't pair. Exact: a minimum-cost maximum matching, solved by
 * successive shortest paths in each group of rows that can reach each
 * other (a few rows each, as rows pair only within days of each other).
 * Ties go to the earlier rows of each list. Answers the pairs as indices.
 */
export function pairOneToOne<TLeft, TRight>(
  left: readonly TLeft[],
  right: readonly TRight[],
  cost: (l: TLeft, r: TRight) => readonly number[] | null
): Array<[number, number]> {
  // Edges, and the groups they join (left i is node i, right j is n + j).
  const n = left.length
  const edges: Array<Map<number, readonly number[]>> = left.map(() => new Map())
  const parent = Array.from({ length: n + right.length }, (_, i) => i)
  const root = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]]
    return i
  }
  for (let i = 0; i < n; i++)
    for (let j = 0; j < right.length; j++) {
      const c = cost(left[i], right[j])
      if (!c) continue
      edges[i].set(j, c)
      parent[root(i)] = root(n + j)
    }
  const groups = new Map<number, number[]>()
  for (let i = 0; i < n; i++)
    if (edges[i].size) {
      const g = groups.get(root(i))
      if (g) g.push(i)
      else groups.set(root(i), [i])
    }

  const pairOf: Array<number | null> = right.map(() => null)
  const matched: Array<number | null> = left.map(() => null)
  for (const lefts of groups.values()) {
    // Each round adds one pair along the cheapest path from a free left row
    // to a free right row through the pairs made so far (Bellman-Ford, as
    // going back along a pair costs its negative).
    for (;;) {
      const dist = new Map<number, readonly number[]>()
      const from = new Map<number, number>()
      const leftDist = new Map<number, readonly number[]>()
      for (const i of lefts) if (matched[i] === null) leftDist.set(i, [])
      for (let changed = true; changed;) {
        changed = false
        for (const [i, d] of leftDist)
          for (const [j, c] of edges[i]) {
            if (matched[i] === j) continue
            const via = add(d, c)
            const was = dist.get(j)
            if (was && compare(via, was) >= 0) continue
            dist.set(j, via)
            from.set(j, i)
            const k = pairOf[j]
            if (k === null) continue
            const back = add(
              via,
              edges[k].get(j)!.map((x) => -x)
            )
            const had = leftDist.get(k)
            if (!had || compare(back, had) < 0) {
              leftDist.set(k, back)
              changed = true
            }
          }
      }
      let end: number | null = null
      for (const [j, d] of dist)
        if (
          pairOf[j] === null &&
          (end === null ||
            compare(d, dist.get(end)!) < 0 ||
            (compare(d, dist.get(end)!) === 0 && j < end))
        )
          end = j
      if (end === null) break
      for (let j: number | null = end; j !== null;) {
        const i: number = from.get(j)!
        const before: number | null = matched[i]
        matched[i] = j
        pairOf[j] = i
        j = before
      }
    }
  }
  const out: Array<[number, number]> = []
  matched.forEach((j, i) => {
    if (j !== null) out.push([i, j])
  })
  return out
}

/** Costs part by part; a missing part counts as 0. */
function add(a: readonly number[], b: readonly number[]): number[] {
  return Array.from(
    { length: Math.max(a.length, b.length) },
    (_, k) => (a[k] ?? 0) + (b[k] ?? 0)
  )
}

function compare(a: readonly number[], b: readonly number[]): number {
  for (let k = 0; k < Math.max(a.length, b.length); k++) {
    const d = (a[k] ?? 0) - (b[k] ?? 0)
    if (d) return d
  }
  return 0
}
