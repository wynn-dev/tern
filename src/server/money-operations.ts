import type { ExpectedTransaction } from "../../money/src/shared/types";
import { matchOperation, type Operation } from "../../money/src/server/tern/operations";

export type OperationResult = { status: 200 | 201 | 204 | 400 | 404 | 409 | 422; data: unknown };

const id = (value: unknown) => Number.isSafeInteger(value) && (value as number) > 0;
const status = (value: unknown) => value === "pending" || value === "cleared";
const day = (value: unknown) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;

const expectedFields: Record<keyof ExpectedTransaction, (value: unknown) => boolean> = {
  accountId: id, date: day, amount: Number.isSafeInteger, notes: value => typeof value === "string", status,
  categoryId: value => value === null || id(value), payeeId: value => value === null || id(value),
  transferId: value => value === null || id(value), transferAccountId: value => value === null || id(value),
  transferAmount: value => value === null || Number.isSafeInteger(value),
};

/** The entry as an edit began: every field a save can depend on, and nothing else. */
function expectedEntry(value: unknown) {
  if (!value || typeof value !== "object" || Object.keys(value).length !== Object.keys(expectedFields).length) return false;
  return Object.entries(expectedFields).every(([key, valid]) => Object.hasOwn(value, key) && valid((value as Record<string, unknown>)[key]));
}

function transactionEdit(body: unknown) {
  if (!body || typeof body !== "object" || Array.isArray(body) || !Object.keys(body).some(key => key !== "expected")) return false;
  return Object.entries(body).every(([key, value]) => {
    switch (key) {
      case "notes": return typeof value === "string";
      case "payeeName": return value === null || typeof value === "string";
      case "amount": case "transferAmount": return Number.isSafeInteger(value);
      case "accountId": return id(value);
      case "payeeId": case "categoryId": case "transferAccountId": return value === null || id(value);
      case "status": return status(value);
      case "date": return day(value);
      case "expected": return expectedEntry(value);
      default: return false;
    }
  });
}

const reserved = /^(client|clientId|context|owner|ownerId|authorization|headers?|cookie|token|password|importedId|importedPayee|bookedDate|__proto__|constructor|prototype)$/i;
function ledgerBody(value: unknown, depth = 0): boolean {
  if (depth > 10) return false;
  if (value === null || typeof value !== "object") return true;
  return Object.entries(value).every(([key, item]) => !reserved.test(key) && ledgerBody(item, depth + 1));
}

export function parseOperation(input: unknown): { context: string; operation: Operation } | null {
  if (!input || typeof input !== "object" || Object.keys(input).some(k => !["context", "method", "path", "body"].includes(k))) return null;
  const { context, method, path, body } = input as Record<string, unknown>;
  if (typeof context !== "string" || !context || typeof method !== "string" ||
    typeof path !== "string" || path.length + "/api".length > 4096 || /[#\\\x00-\x1f]/.test(path)) return null;
  const operation = matchOperation(method, path);
  if (!operation || (operation.key === "PATCH /transactions/:id" && !transactionEdit(body))) return null;
  if (body !== undefined) {
    if (method === "GET" || !body || typeof body !== "object" || (!operation.ownerOnly && !ledgerBody(body))) return null;
    if (Array.isArray(body) && (operation.key !== "POST /transactions" ||
      !body.every(row => row && typeof row === "object" && !Array.isArray(row)))) return null;
  }
  return { context, operation: { ...operation, body } };
}

export function operationResult(operation: Operation, status: unknown, data: unknown, role: "ledger" | "owner"): OperationResult {
  if (operation.ownerOnly && role === "owner" && status === 400) return { status, data };
  // A checked save that was refused: the editor shows what the entry is now.
  if (status === 409 && operation.key === "PATCH /transactions/:id" && data && typeof data === "object" && "current" in data) return { status, data };
  if (status === 400 || status === 404 || status === 409 || status === 422) {
    return { status, data: { error: status === 404 ? "Not found" : "Operation refused" } };
  }
  if (status === 204 && data === null) return { status, data };
  if ((status !== 200 && status !== 201) || data === undefined) throw new Error("Unavailable");
  if (operation.key === "GET /settings" && role !== "owner") {
    const { currency, locale, timeZone } = data as Record<string, unknown>;
    if (![currency, locale, timeZone].every(x => typeof x === "string")) throw new Error("Unavailable");
    return { status, data: { currency, locale, timeZone } };
  }
  return { status, data };
}
