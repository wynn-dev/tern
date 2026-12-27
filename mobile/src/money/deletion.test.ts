import { expect, test } from "bun:test";
import { deletionCheck as shared } from "../../../money/src/shared/deletion";
import type { Transaction } from "../../../money/src/shared/types";
import { deletionCheck } from "./deletion";

test("the app's check of a delete is the server's, whatever is deleted", () => {
  const row: Transaction = {
    id: 8, date: "2026-04-04", accountId: 1, accountName: "Card", amount: -300, payeeName: "Shop", payeeId: 3, categoryId: 5, categoryName: "Food",
    notes: "旅 “ticket” 🧾\n ", status: "pending", transferId: null, transferAmount: null, transferAccountId: null, transferAccountName: null,
    transferKept: false, startingBalance: false, importedId: "er:20", importedPayee: "SHOP", bookedDate: "2026-04-05",
  };
  const other: Transaction = { ...row, id: 21, notes: "", status: "cleared", transferId: 9, transferAccountId: 2, transferAmount: 289, transferKept: true, startingBalance: true,
    categoryId: null, payeeId: null, importedId: null, importedPayee: null, bookedDate: null };
  const many = Array.from({ length: 500 }, (_, id) => ({ ...(id % 2 ? row : other), id: 500 - id, amount: id * 7919 }));
  const lists = [[], [row], [other], [other, row], [row, other, row], many, ...many.map(item => [item]),
    // any one field, changed alone
    ...(Object.keys(row) as (keyof Transaction)[]).map(key => [{ ...row, [key]: "changed" } as unknown as Transaction])];
  for (const list of lists) expect(deletionCheck(list)).toBe(shared(list));
});
