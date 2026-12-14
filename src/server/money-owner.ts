import * as data from "../../money/src/server/data";
import { checkObject } from "../../money/src/server/data/validate";
import { importSchwabFiles } from "../../money/src/server/schwab";
import type { SchwabFiles } from "../../money/src/shared/schwab";
import type { CsvMapping, ImportRow, RuleInput } from "../../money/src/shared/types";
import { moneyProviderOperation } from "./money-compat";
import type { Command } from "./florin";

type OwnerCommand = Extract<Command, { op: "request" }>;

function dispatch({ method, path, body: input, context, request }: OwnerCommand) {
  const body = <Value>() => checkObject(input, "body") as Value;
  switch (`${method} ${path}`) {
    case "PATCH /api/settings": return { ...data.updateSettings("person", body()), effectiveTimeZone: data.effectiveTimeZone() };
    case "GET /api/setup": return data.setupStatus();
    case "POST /api/setup/categories": return data.applyStarterCategories("person", body());
    case "POST /api/rules": return data.saveRules("person", body<{ rules: RuleInput[] }>().rules);
    case "POST /api/rules/test": return data.testRule(body());
    case "POST /api/rules/apply": return data.applyRules("person", body());
  }
  const rule = /^\/api\/rules\/([1-9]\d*)$/.exec(path);
  if (method === "DELETE" && rule) return data.deleteRules("person", [Number(rule[1])]);
  const account = /^\/api\/accounts\/([1-9]\d*)\/(import-preview|import|schwab)$/.exec(path);
  if (method === "POST" && account) {
    const accountId = Number(account[1]);
    if (account[2] === "schwab") {
      const { positions, transactions, fileNames } = body<SchwabFiles & { fileNames?: unknown }>();
      const names = Array.isArray(fileNames) ? fileNames.filter(name => typeof name === "string")
        .map(name => name.trim()).filter(Boolean).join(", ").slice(0, 200) : "";
      return importSchwabFiles(names ? `import:${names}` : "import", accountId, { positions, transactions });
    }
    const { csv, mapping, fileName, rows } = body<{ csv: string; mapping?: CsvMapping; fileName?: string; rows?: ImportRow[] }>();
    if (account[2] === "import-preview") return data.previewCsv(accountId, csv, mapping);
    const name = typeof fileName === "string" ? fileName.trim().slice(0, 200) : "";
    const actor = name ? `import:${name}` as const : "import";
    return typeof csv === "string" && mapping ? data.importCsv(actor, accountId, csv, mapping)
      : data.importTransactions(actor, accountId, rows ?? []);
  }
  return moneyProviderOperation(method, path, input, context, request);
}

export async function ownerOperation(command: OwnerCommand) {
  try {
    const result = await dispatch(command);
    return { status: result === undefined ? 204 : 200, data: result ?? null };
  } catch (error) {
    if (error instanceof data.InvalidInput) return { status: 400, data: { error: error.message } };
    if (error instanceof data.NotFound) return { status: 404, data: { error: "Not found" } };
    throw error;
  }
}
