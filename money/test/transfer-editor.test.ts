import { expect, test } from "vitest"
import {
  initialValues,
  toInput,
} from "@/components/transactions/transaction-sheet"
import type { Transaction } from "@/shared/types"

const transfer: Transaction = {
  id: 640,
  date: "2026-12-12",
  accountId: 6,
  accountName: "Euro source",
  amount: -10000,
  transferAccountId: 7,
  transferAccountName: "Dollar recipient",
  transferId: 641,
  transferAmount: 11000,
  transferKept: false,
  status: "cleared",
  notes: "",
  startingBalance: false,
  payeeId: null,
  payeeName: null,
  categoryId: null,
  categoryName: null,
  importedId: null,
  importedPayee: null,
  bookedDate: null,
}

function currency(id: number | null) {
  if (id === 6) return "EUR"
  if (id === 9) return "GBP"
  return "USD"
}

function edit(accountId: number, received: string, entry = transfer) {
  const initial = initialValues(entry, undefined, currency)
  const values = { ...initial, accountId, amount: -10000, received }
  const input = toInput(values, entry, initial, currency)
  return input?.id === undefined ? undefined : input.patch
}

test("retyping 100 after moving from EUR to USD mirrors $100, not the old $110", () => {
  expect(edit(8, "")).toEqual({ accountId: 8, amount: -10000 })
  expect(edit(8, "110.00")).toEqual({ accountId: 8, amount: -10000 })
})

test("changing source currencies sends an explicit FX amount even if numerically unchanged", () => {
  expect(edit(9, "110.00")).toMatchObject({
    accountId: 9,
    transferAmount: 11000,
  })
  expect(edit(9, "125.00")).toMatchObject({
    accountId: 9,
    transferAmount: 12500,
  })
})

test("an account move never forces a rewrite of an independent linked entry", () => {
  expect(edit(8, "", { ...transfer, transferKept: true })).toEqual({
    accountId: 8,
  })
})
