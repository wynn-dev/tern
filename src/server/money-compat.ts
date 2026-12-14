import { createHash } from "node:crypto";
import { listenPort, loadConfig } from "../../money/src/server/config";
import { createMcpToken, deleteMcpToken, listMcpTokens, mcpUrl } from "../../money/src/server/data";
import { checkObject, InvalidInput, NotFound } from "../../money/src/server/data/validate";
import { ECB_JOB, fxStatus } from "../../money/src/server/ecb";
import * as banking from "../../money/src/server/enablebanking";
import { id } from "../../money/src/server/http";
import * as ibkr from "../../money/src/server/ibkr";
import { listJobs, runJobNow } from "../../money/src/server/jobs";
import { handleMcpRequest } from "../../money/src/server/mcp/http";
import * as snaptrade from "../../money/src/server/snaptrade";
import type { AccountMapping, StartLink } from "../../money/src/shared/enablebanking";

type BankResult = { link: number } | { linked: number } | { linkError: string };
type BankFlow = {
  context: string;
  callback?: URLSearchParams;
  result?: Promise<BankResult>;
};

const flows = new Map<string, BankFlow>();
const flowId = (state: string) => createHash("sha256").update(state).digest("hex");

async function beginFlow(context: string, start: ReturnType<typeof banking.startLink>) {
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

function bankResult(context: string, flow: string, request?: Request) {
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

export async function moneyProviderOperation(method: string, path: string, input: unknown, context: string, request?: Request): Promise<unknown> {
  if (!context) throw new InvalidInput("A Money owner context is required");
  const [route, search] = path.split(/\?(.*)/s);
  if (route.includes(":")) throw new NotFound("Unknown Money provider operation");
  const params = new URLSearchParams(search);
  const match = /^\/api\/(connections\/enable-banking\/links|connections\/snaptrade\/accounts|mcp-tokens)\/([1-9]\d*)(\/(?:accounts|renew|sync))?$/.exec(route);
  const key = `${method} ${match ? `/api/${match[1]}/:id${match[3] ?? ""}` : route}`;
  const row = match ? id(match[2]) : 0;
  const query = key === "GET /api/connections/enable-banking/banks" ? "country"
    : key === "GET /api/connections/enable-banking/result" ? "flow" : undefined;
  if (params.size && (!query || params.size !== 1 || !params.has(query))) throw new InvalidInput("Invalid query parameter");
  const body = <T>() => checkObject(input, "body") as T;
  const psu = request && banking.psuHeaders(request);
  try {
    switch (key) {
      case "GET /api/connections/enable-banking": return banking.enableBankingStatus();
      case "GET /api/connections/enable-banking/banks": return banking.listBanks(params.get("country"));
      case "PUT /api/connections/enable-banking/credentials":
        await banking.setCredentials(body());
        return banking.enableBankingStatus();
      case "PUT /api/connections/enable-banking/interval":
        banking.setSyncHours(body<{ hours: unknown }>().hours);
        return banking.enableBankingStatus();
      case "GET /api/connections/enable-banking/links": return banking.listBankLinks();
      case "POST /api/connections/enable-banking/links": {
        const { bank, country } = body<StartLink>();
        return beginFlow(context, banking.startLink({ bank, country }));
      }
      case "POST /api/connections/enable-banking/links/:id/renew": return beginFlow(context, banking.renewLink(row));
      case "GET /api/connections/enable-banking/result": return bankResult(context, params.get("flow") ?? "", request);
      case "POST /api/connections/enable-banking/links/:id/accounts":
        return banking.mapAccounts("person", row, body<{ accounts: AccountMapping[] }>().accounts, psu);
      case "POST /api/connections/enable-banking/links/:id/sync": return banking.syncLink(row, { psu });
      case "POST /api/connections/enable-banking/sync": return banking.syncAll({ psu });
      case "DELETE /api/connections/enable-banking/links/:id": return banking.disconnectLink("person", row);
      case "GET /api/connections/ibkr": return ibkr.getIbkrStatus();
      case "PUT /api/connections/ibkr": return await ibkr.connectIbkr("person", body());
      case "POST /api/connections/ibkr/pull": return await ibkr.pullIbkr();
      case "DELETE /api/connections/ibkr": return ibkr.disconnectIbkr("person");
      case "GET /api/connections/snaptrade": return snaptrade.getSnapTradeStatus();
      case "POST /api/connections/snaptrade/accounts": return await snaptrade.listSnapTradeAccounts(body());
      case "PUT /api/connections/snaptrade": return await snaptrade.connectSnapTrade("person", body());
      case "PATCH /api/connections/snaptrade": return await snaptrade.updateSnapTradeKeys(body());
      case "DELETE /api/connections/snaptrade/accounts/:id": return snaptrade.unlinkSnapTradeAccount("person", row);
      case "POST /api/connections/snaptrade/sync": return await snaptrade.syncSnapTradeNow();
      case "DELETE /api/connections/snaptrade": return snaptrade.disconnectSnapTrade("person");
      case "GET /api/mcp-tokens": return { items: listMcpTokens(), url: mcpUrl() };
      case "POST /api/mcp-tokens": return createMcpToken("person", body<{ name: string }>().name);
      case "DELETE /api/mcp-tokens/:id": return deleteMcpToken("person", row);
      case "GET /api/fx/status": return fxStatus();
      case "POST /api/fx/refresh":
        await runJobNow(ECB_JOB);
        return fxStatus();
      case "GET /api/jobs": return listJobs();
      default: {
        const job = /^POST \/api\/jobs\/(ecb|enable-banking|ibkr|snaptrade)\/run$/.exec(key);
        if (job) return runJobNow(job[1]);
        throw new NotFound("Unknown Money provider operation");
      }
    }
  } catch (error) {
    if (error instanceof ibkr.IbkrError || error instanceof snaptrade.SnapTradeError) throw new InvalidInput(error.message);
    throw error;
  }
}
