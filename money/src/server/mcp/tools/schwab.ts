import { z } from "zod"
import { importSchwabFiles } from "../../schwab"
import { defineTool } from "../tool"
import { zId } from "./common"

export const importSchwabFilesTool = defineTool({
  name: "import_schwab_files",
  title: "Import Schwab files",
  description:
    'Brings Schwab\'s own CSV downloads into a USD investment account kept by hand (not one a connection keeps): positions (Accounts › Positions › Export) replaces the account\'s holdings and records its value on the file\'s "as of" date from the Positions Total line; transactions (Accounts › History › Export) adds trades as "Bought 10 VTI"/"Sold …", dividends, withholding tax, interest and fees, and cash moved in or out as Deposit/Withdrawal, which a rule with transferAccountId links to the bank\'s side. Give either file or both, as the file\'s text unchanged (title and total lines included). Importing an overlapping date range again adds nothing twice. All or nothing, as one Activity entry; an error names what is wrong with the file. Returns the holdings count, the value recorded, and the transactions added and skipped.',
  input: {
    accountId: zId,
    positions: z
      .string()
      .optional()
      .describe("Schwab's Positions CSV, as text"),
    transactions: z
      .string()
      .optional()
      .describe("Schwab's Transactions CSV, as text"),
  },
  kind: "write",
  idempotent: true,
  run: ({ accountId, positions, transactions }, { actor }) =>
    importSchwabFiles(actor(), accountId, { positions, transactions }),
})
