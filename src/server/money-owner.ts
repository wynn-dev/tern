import * as data from "../../money/src/server/data";
import { checkObject } from "../../money/src/server/data/validate";
import { ECB_JOB, fxStatus } from "../../money/src/server/ecb";
import * as banking from "../../money/src/server/enablebanking";
import * as ibkr from "../../money/src/server/ibkr";
import { listJobs, runJobNow } from "../../money/src/server/jobs";
import { importSchwabFiles } from "../../money/src/server/schwab";
import * as snaptrade from "../../money/src/server/snaptrade";
import type { OwnerKey, OwnerOperation } from "../../money/src/server/tern/operations";
import type { AccountMapping, StartLink } from "../../money/src/shared/enablebanking";
import type { SchwabFiles } from "../../money/src/shared/schwab";
import type { CsvMapping, ImportRow, RuleInput } from "../../money/src/shared/types";
import { bankResult, beginFlow } from "./money-compat";

type OwnerCall = OwnerOperation & { context: string; request?: Request };

const body = <Value>(op: OwnerCall) => checkObject(op.body, "body") as Value;
const psu = ({ request }: OwnerCall) => request && banking.psuHeaders(request);

const handlers: Record<OwnerKey, (op: OwnerCall) => unknown> = {
  "PATCH /settings": op => ({ ...data.updateSettings("person", body(op)), effectiveTimeZone: data.effectiveTimeZone() }),
  "GET /setup": () => data.setupStatus(),
  "POST /setup/categories": op => data.applyStarterCategories("person", body(op)),
  "POST /rules": op => data.saveRules("person", body<{ rules: RuleInput[] }>(op).rules),
  "POST /rules/test": op => data.testRule(body(op)),
  "POST /rules/apply": op => data.applyRules("person", body(op)),
  "DELETE /rules/:id": op => data.deleteRules("person", [op.id]),
  "POST /accounts/:id/import": op => {
    const { csv, mapping, fileName, rows } = body<{ csv: string; mapping?: CsvMapping; fileName?: string; rows?: ImportRow[] }>(op);
    const name = typeof fileName === "string" ? fileName.trim().slice(0, 200) : "";
    const actor = name ? `import:${name}` as const : "import";
    return typeof csv === "string" && mapping ? data.importCsv(actor, op.id, csv, mapping)
      : data.importTransactions(actor, op.id, rows ?? []);
  },
  "POST /accounts/:id/import-preview": op => {
    const { csv, mapping } = body<{ csv: string; mapping?: CsvMapping }>(op);
    return data.previewCsv(op.id, csv, mapping);
  },
  "POST /accounts/:id/schwab": op => {
    const { positions, transactions, fileNames } = body<SchwabFiles & { fileNames?: unknown }>(op);
    const names = Array.isArray(fileNames) ? fileNames.filter(name => typeof name === "string")
      .map(name => name.trim()).filter(Boolean).join(", ").slice(0, 200) : "";
    return importSchwabFiles(names ? `import:${names}` : "import", op.id, { positions, transactions });
  },
  "GET /jobs": () => listJobs(),
  "POST /jobs/ecb/run": () => runJobNow("ecb"),
  "POST /jobs/enable-banking/run": () => runJobNow("enable-banking"),
  "POST /jobs/ibkr/run": () => runJobNow("ibkr"),
  "POST /jobs/snaptrade/run": () => runJobNow("snaptrade"),
  "GET /fx/status": () => fxStatus(),
  "POST /fx/refresh": async () => {
    await runJobNow(ECB_JOB);
    return fxStatus();
  },
  "GET /mcp-tokens": () => ({ items: data.listMcpTokens(), url: data.mcpUrl() }),
  "POST /mcp-tokens": op => data.createMcpToken("person", body<{ name: string }>(op).name),
  "DELETE /mcp-tokens/:id": op => data.deleteMcpToken("person", op.id),
  "GET /connections/enable-banking": () => banking.enableBankingStatus(),
  "GET /connections/enable-banking/banks": op => banking.listBanks(op.query.country ?? null),
  "PUT /connections/enable-banking/credentials": async op => {
    await banking.setCredentials(body(op));
    return banking.enableBankingStatus();
  },
  "PUT /connections/enable-banking/interval": op => {
    banking.setSyncHours(body<{ hours: unknown }>(op).hours);
    return banking.enableBankingStatus();
  },
  "GET /connections/enable-banking/links": () => banking.listBankLinks(),
  "POST /connections/enable-banking/links": op => {
    const { bank, country } = body<StartLink>(op);
    return beginFlow(op.context, banking.startLink({ bank, country }));
  },
  "DELETE /connections/enable-banking/links/:id": op => banking.disconnectLink("person", op.id),
  "POST /connections/enable-banking/links/:id/renew": op => beginFlow(op.context, banking.renewLink(op.id)),
  "POST /connections/enable-banking/links/:id/accounts": op =>
    banking.mapAccounts("person", op.id, body<{ accounts: AccountMapping[] }>(op).accounts, psu(op)),
  "POST /connections/enable-banking/links/:id/sync": op => banking.syncLink(op.id, { psu: psu(op) }),
  "GET /connections/enable-banking/result": op => bankResult(op.context, op.query.flow ?? "", op.request),
  "POST /connections/enable-banking/sync": op => banking.syncAll({ psu: psu(op) }),
  "GET /connections/ibkr": () => ibkr.getIbkrStatus(),
  "PUT /connections/ibkr": op => ibkr.connectIbkr("person", body(op)),
  "DELETE /connections/ibkr": () => ibkr.disconnectIbkr("person"),
  "POST /connections/ibkr/pull": () => ibkr.pullIbkr(),
  "GET /connections/snaptrade": () => snaptrade.getSnapTradeStatus(),
  "PUT /connections/snaptrade": op => snaptrade.connectSnapTrade("person", body(op)),
  "PATCH /connections/snaptrade": op => snaptrade.updateSnapTradeKeys(body(op)),
  "DELETE /connections/snaptrade": () => snaptrade.disconnectSnapTrade("person"),
  "POST /connections/snaptrade/accounts": op => snaptrade.listSnapTradeAccounts(body(op)),
  "DELETE /connections/snaptrade/accounts/:id": op => snaptrade.unlinkSnapTradeAccount("person", op.id),
  "POST /connections/snaptrade/sync": () => snaptrade.syncSnapTradeNow(),
};

export async function runOwner(op: OwnerCall) {
  try {
    const result = await handlers[op.key](op);
    return { status: result === undefined ? 204 : 200, data: result ?? null };
  } catch (error) {
    if (error instanceof data.InvalidInput || error instanceof ibkr.IbkrError || error instanceof snaptrade.SnapTradeError) {
      return { status: 400, data: { error: error.message } };
    }
    if (error instanceof data.NotFound) return { status: 404, data: { error: "Not found" } };
    throw error;
  }
}
