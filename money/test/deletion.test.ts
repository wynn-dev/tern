import { expect, test } from "bun:test"
import { DELETION_CHECK, deletionCheck } from "@/shared/deletion"
import type { Transaction } from "@/shared/types"

const entry: Transaction = {
  id: 1,
  accountId: 2,
  accountName: "Main",
  date: "2026-03-10",
  amount: -1200,
  payeeId: 3,
  payeeName: "Shop",
  categoryId: 4,
  categoryName: "Groceries",
  notes: "旅 “ticket”",
  status: "cleared",
  transferId: null,
  transferAccountId: null,
  transferAccountName: null,
  importedId: null,
  importedPayee: null,
  bookedDate: null,
  transferAmount: null,
  transferKept: false,
  startingBalance: false,
}

test("a delete's check has one form, whatever the entries' order", () => {
  const other = { ...entry, id: 2 }
  const check = deletionCheck([entry, other])
  expect(check).toMatch(DELETION_CHECK)
  expect(deletionCheck([other, entry, other])).toBe(check)
  expect(deletionCheck(JSON.parse(JSON.stringify([entry, other])))).toBe(check)
  expect(deletionCheck([entry])).not.toBe(check)
  expect(deletionCheck([])).toMatch(DELETION_CHECK)
})

test("it changes with anything a delete takes away, not with names or a balance", () => {
  const changes: Partial<Transaction>[] = [
    { accountId: 9 },
    { date: "2026-03-11" },
    { amount: -1201 },
    { notes: "" },
    { status: "pending" },
    { categoryId: null },
    { payeeId: null },
    { transferId: 9 },
    { transferAccountId: 9 },
    { transferAmount: 9 },
    { transferKept: true },
    { startingBalance: true },
    { importedId: "er:1" },
    { importedPayee: "SHOP" },
    { bookedDate: "2026-03-10" },
  ]
  const checks = changes.map((change) => deletionCheck([{ ...entry, ...change }]))
  expect(new Set([deletionCheck([entry]), ...checks]).size).toBe(16)
  expect(
    deletionCheck([{ ...entry, payeeName: "New name", balance: 100 }])
  ).toBe(deletionCheck([entry]))
})
