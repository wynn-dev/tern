import { expect, test } from "bun:test";
import type { Account, Transaction, TransactionPatch } from "../../../money/src/shared/types";
import { createDrafts } from "./drafts";
import { entryForm } from "./ledger";
import { pickCategory } from "./pick";

const accounts = [{ id: 1, currency: "GBP", onBudget: true }, { id: 2, currency: "GBP", onBudget: true }] as Account[];
const row = { id: 9, accountId: 1, date: "2026-12-01", amount: -1250, notes: "", status: "cleared", categoryId: 3, payeeId: 4, payeeName: "Trainline",
  transferId: null, transferAccountId: null, transferAmount: null } as Transaction;

function setup() {
  const sent: { row: Transaction; patch: TransactionPatch }[] = [];
  const drafts = createDrafts();
  const saveEntry = async (row: Transaction, patch: TransactionPatch) => { sent.push({ row, patch }); return { ...row, ...patch } as Transaction; };
  return { sent, drafts, tools: { drafts, accounts, saveEntry } };
}
function park(drafts: ReturnType<typeof createDrafts>, patch: Parameters<typeof drafts.change>[1]) {
  drafts.open({ row });
  drafts.begin(9, entryForm(row, accounts));
  drafts.change(9, patch);
  drafts.park(9);
}

test("a picked category saves that alone, and Undo checks against what was saved", async () => {
  const { sent, tools } = setup();
  const { drafted, undo } = await pickCategory(tools, row, 5);
  expect(drafted).toBe(false);
  expect(sent).toEqual([{ row, patch: { categoryId: 5 } }]);
  await undo();
  expect(sent[1]).toEqual({ row: { ...row, categoryId: 5 }, patch: { categoryId: 3 } });
});

test("with an unsaved edit waiting, a category joins it and nothing is written", async () => {
  const { sent, drafts, tools } = setup();
  park(drafts, { notes: "Train to L" });
  const { drafted, undo } = await pickCategory(tools, row, 5);
  expect(drafted).toBe(true);
  expect(drafts.find(9)?.form).toMatchObject({ notes: "Train to L", categoryId: 5 });
  // a later pick isn't taken back by an older Undo
  drafts.change(9, { categoryId: 6 });
  await undo();
  expect(drafts.find(9)?.form?.categoryId).toBe(6);
  drafts.change(9, { categoryId: 5 });
  await undo();
  expect(drafts.find(9)?.form).toMatchObject({ notes: "Train to L", categoryId: 3 });
  expect(sent).toEqual([]);
});

test("a category is refused where the unsaved edit takes none, and while that edit is being saved", async () => {
  const { sent, drafts, tools } = setup();
  park(drafts, { transferId: 2, categoryId: null });
  await expect(pickCategory(tools, row, 5)).rejects.toThrow("takes no category");
  expect(drafts.find(9)?.form?.categoryId).toBeNull();
  drafts.change(9, { transferId: null });
  let finish = () => {};
  const saving = drafts.save(9, () => new Promise(resolve => { finish = resolve; }));
  await expect(pickCategory(tools, row, 5)).rejects.toThrow("still being saved");
  finish();
  await saving;
  expect(sent).toEqual([]);
});
