import { createHash } from "node:crypto";
import { lstatSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { operationResult, type Operation } from "./money-operations";

type Linked = { state: "linked"; context: string; sha256: string };
type Approval = Linked | { state: "unlinked" | "revoked"; code: string };
type Command = { op: "status" | "revoke" } | { op: "asset"; context: string } |
  { op: "search"; context: string; q: string } | ({ op: "request"; context: string } & Operation);
type Reply = Record<string, unknown>;

export const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const unavailable = () => new Error("Florin unavailable");

function serviceSocket() {
  const home = resolve(process.env.FLORIN_HOME || join(homedir(), ".florin"));
  const folder = join(home, "tern");
  const path = join(folder, "service.sock");
  const uid = process.getuid?.();
  const root = lstatSync(home);
  if (!root.isDirectory() || root.uid !== uid || (root.mode & 0o022) || Buffer.byteLength(path) > 103) throw unavailable();
  const directory = lstatSync(folder);
  if (!directory.isDirectory() || directory.uid !== uid || (directory.mode & 0o777) !== 0o700) throw unavailable();
  const socket = lstatSync(path);
  if (!socket.isSocket() || socket.uid !== uid) throw unavailable();
  return path;
}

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
  const body = JSON.stringify({ client, ...command });
  if (Buffer.byteLength(body) > 65536) throw unavailable();
  const response = await fetch("http://localhost/tern/v1", {
    unix: serviceSocket(), method: "POST", body, signal, proxy: false, redirect: "error", keepalive: false,
    credentials: "omit", cache: "no-store", headers: { "content-type": "application/json" },
  });
  if (response.status !== 200 || !/^application\/json(?:;|$)/i.test(response.headers.get("content-type") ?? "")) {
    await response.body?.cancel();
    throw unavailable();
  }
  const result = await boundedJSON(response, 16 * 1024 * 1024);
  signal.throwIfAborted();
  return result;
}

export async function approval(client: string, signal: AbortSignal): Promise<Approval> {
  const { state, context, sha256, code } = await call(client, { op: "status" }, signal);
  if ((state === "unlinked" || state === "revoked") && typeof code === "string" && /^[0-9a-f]{12}$/.test(code)) return { state, code };
  if (state !== "linked" || typeof context !== "string" || !/^[\w-]{43}$/.test(context) ||
    typeof sha256 !== "string" || !/^[0-9a-f]{64}$/.test(sha256)) throw unavailable();
  return { state, context, sha256 };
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

export type Action = { op: "search"; q: string } | { op: "asset" } | ({ op: "request" } & Operation);

export async function execute(client: string, link: Linked, action: Action, signal: AbortSignal) {
  const result = await call(client, { ...action, context: link.context }, signal);
  if (result.state === "revoked" || result.state === "unlinked") return null;
  if (result.state !== "linked" || result.context !== link.context) throw unavailable();
  if (action.op === "request") return { reply: operationResult(action, result.status, result.data) };
  if (action.op === "search") {
    if (!Array.isArray(result.items)) throw unavailable();
    return { items: result.items.slice(0, 10).map(transaction) };
  }
  const { html, sha256 } = result;
  if (typeof html !== "string" || !html || Buffer.byteLength(html) > 8 * 1024 * 1024 ||
    sha256 !== link.sha256 || digest(html) !== sha256) throw unavailable();
  return { html };
}
