// Numbers from Tern's request paths and queries.
import { InvalidInput, NotFound } from "./data/validate"

/** A numeric id from a path parameter. */
export function id(value: string): number {
  const n = Number(value)
  if (!Number.isSafeInteger(n) || n <= 0) throw new NotFound("not found")
  return n
}

export function optionalInt(value: string | undefined): number | undefined {
  if (value === undefined || value === "") return undefined
  const n = Number(value)
  if (!Number.isSafeInteger(n))
    throw new InvalidInput(`${value} is not a whole number`)
  return n
}
