import { createHash } from "node:crypto";
import { listenPort, loadConfig } from "../../money/src/server/config";
import * as banking from "../../money/src/server/enablebanking";
import { id } from "../../money/src/server/http";
import { handleMcpRequest } from "../../money/src/server/mcp/http";

type BankResult = { link: number } | { linked: number } | { linkError: string };
type BankFlow = {
  context: string;
  callback?: URLSearchParams;
  result?: Promise<BankResult>;
};

const flows = new Map<string, BankFlow>();
const flowId = (state: string) => createHash("sha256").update(state).digest("hex");

export async function beginFlow(context: string, start: ReturnType<typeof banking.startLink>) {
  const { url, state } = await start;
  const flow = flowId(state);
  flows.set(flow, { context });
  setTimeout(() => flows.delete(flow), banking.PENDING_MS).unref();
  return { url, flow };
}

function receiveCallback(params: URLSearchParams) {
  const pending = flows.get(flowId(params.get("state") ?? ""));
  const headers = { "cache-control": "no-store", "referrer-policy": "no-referrer" };
  if (!pending || pending.callback || pending.result || !(params.get("code") || params.get("error"))) {
    return new Response("This bank link is no longer pending. Return to Money in Tern.", { status: 400, headers });
  }
  pending.callback = params;
  return new Response("Return to Money in Tern to finish connecting your bank. You can close this tab.", { headers });
}

async function finishFlow(params: URLSearchParams, request?: Request): Promise<BankResult> {
  const location = await banking.completeLink(params, request && banking.psuHeaders(request));
  const result = new URL(location, "http://localhost").searchParams;
  if (result.has("linkError")) return { linkError: result.get("linkError")! };
  if (result.has("link")) return { link: id(result.get("link")!) };
  return { linked: id(result.get("linked")!) };
}

export function bankResult(context: string, flow: string, request?: Request) {
  const pending = flows.get(flow);
  if (!pending || pending.context !== context) return { linkError: "Start the bank link again in Money." };
  if (pending.callback) {
    pending.result = finishFlow(pending.callback, request);
    delete pending.callback;
  }
  return pending.result ?? {};
}

export function startMoneyCompatibility() {
  const config = loadConfig();
  const port = listenPort(config);
  if (!config.host?.trim() || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("Invalid Money listener address");
  }
  return Bun.serve({
    hostname: config.host,
    port,
    idleTimeout: 0,
    development: false,
    fetch(request) {
      const { pathname, searchParams } = new URL(request.url);
      if (pathname === "/mcp") return handleMcpRequest(request);
      if (pathname === banking.CALLBACK_PATH && request.method === "GET") return receiveCallback(searchParams);
      return new Response(null, { status: 404 });
    },
    error: () => new Response(null, { status: 500 }),
  });
}
