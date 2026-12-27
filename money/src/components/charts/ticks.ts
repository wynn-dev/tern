/**
 * Even, round steps that hold every value and zero, in minor units: at most
 * four labels, so "€1k, €0, −€1k" and never a raw "€836.3" beside a round one.
 */
export function roundTicks(values: number[]): number[] {
  const low = Math.min(0, ...values)
  const high = Math.max(0, ...values)
  if (low === high) return [0]
  // Whole units at least: a step of cents would read as the same label twice.
  for (let unit = 100; ; unit *= 10)
    for (const step of [unit, unit * 2, unit * 5]) {
      const from = Math.floor(low / step)
      const to = Math.ceil(high / step)
      if (to - from < 4)
        return Array.from(
          { length: to - from + 1 },
          (_, i) => (from + i) * step
        )
    }
}
