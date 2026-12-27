import { createHash } from "node:crypto";
import type { Links } from "../../money/src/server/tern/links";
import type { Operation } from "../../money/src/server/tern/operations";
import { operationResult } from "./money-operations";

type Linked = { state: "linked"; context: string; sha256: string; role: "owner" | "ledger"; code?: string };
type Approval = Linked | { state: "unlinked" | "revoked"; code: string };
export type Action = { op: "search"; q: string } | { op: "asset" } | { op: "export"; kind: "database" | "transactions" } |
  ({ op: "request"; request?: Request } & Operation);
export type Command = { op: "status" } | { op: "revoke" } | (Action & { context: string });
type Reply = Record<string, unknown>;
type Engine = (client: string, command: Command) => Reply | Promise<Reply>;
let engine: Engine | undefined;

export const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const unavailable = () => new Error("Money unavailable");

export let phoneLinks: Pick<Links, "role" | "allowPhone" | "signIn"> | undefined;

export function attachMoney(dispatch: Engine, links?: Links) {
  if (engine) throw new Error("Money already running");
  engine = dispatch;
  phoneLinks = links;
  return () => {
    if (engine !== dispatch) return;
    engine = undefined;
    phoneLinks = undefined;
  };
}

export const moneyReady = () => !!engine;

export async function boundedJSON(message: Request | Response, limit = 65536) {
  const reader = message.body?.getReader();
  if (!reader) throw unavailable();
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
    if ((length += value.length) > limit) {
      await reader.cancel();
      throw unavailable();
    }
    chunks.push(value);
  }
}

async function call(client: string, command: Command, signal: AbortSignal): Promise<Reply> {
  signal.throwIfAborted();
  if (!engine) throw unavailable();
  const result = await engine(client, command);
  signal.throwIfAborted();
  return result;
}

export async function approval(client: string, signal: AbortSignal): Promise<Approval> {
  const { state, context, sha256, code, role } = await call(client, { op: "status" }, signal);
  if ((state === "unlinked" || state === "revoked") && typeof code === "string" && /^[0-9a-f]{12}$/.test(code)) return { state, code };
  if (state !== "linked" || typeof context !== "string" || !/^[\w-]{43}$/.test(context) ||
    typeof sha256 !== "string" || !/^[0-9a-f]{64}$/.test(sha256)) throw unavailable();
  if (role === "owner") return { state, context, sha256, role };
  return { state, context, sha256, role: "ledger", code: typeof code === "string" && /^[0-9a-f]{12}$/.test(code) ? code : undefined };
}

export async function revokeClient(client: string) {
  const reply = await call(client, { op: "revoke" }, AbortSignal.timeout(2500));
  if (reply.state !== "revoked") throw unavailable();
}

type MoneyItem = { kind: "transaction"; id: number; title: string; date: string; amount: number; currency: string };

function transaction({ kind, id, title, date, amount, currency }: MoneyItem): MoneyItem {
  if (kind !== "transaction" || !Number.isSafeInteger(id) || id < 1 || typeof title !== "string" || !title.trim() ||
    typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || new Date(date).toISOString().slice(0, 10) !== date ||
    !Number.isSafeInteger(amount) || typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency)) throw unavailable();
  return { kind, id, title, date, amount, currency };
}

export async function execute(client: string, link: Linked, action: Action, signal: AbortSignal) {
  if ((action.op === "export" || (action.op === "request" && action.ownerOnly)) && link.role !== "owner") return { forbidden: true };
  const result = await call(client, { ...action, context: link.context }, signal);
  if (result.state === "revoked" || result.state === "unlinked") return null;
  if (result.state !== "linked" || result.context !== link.context) throw unavailable();
  if (action.op === "export") {
    const { file } = result;
    if (!(typeof file === "string" || file instanceof Uint8Array)) throw unavailable();
    return { file };
  }
  if (action.op === "request") return { reply: operationResult(action, result.status, result.data, link.role) };
  if (action.op === "search") {
    if (!Array.isArray(result.items)) throw unavailable();
    return { items: result.items.slice(0, 10).map(transaction) };
  }
  const { html, sha256 } = result;
  if (typeof html !== "string" || !html || Buffer.byteLength(html) > 8 * 1024 * 1024 ||
    sha256 !== link.sha256 || digest(html) !== sha256) throw unavailable();
  return { html };
}
