import { z } from "zod"
import {
  cashFlow,
  cashFlowReport,
  getSettings,
  incomeExpenseReport,
  incomeVsExpenses,
  listAccounts,
  listAccountValues,
  listActivity,
  listFxRates,
  listHoldings,
  liveTransactionChangeIds,
  netWorth,
  netWorthRange,
  netWorthReport,
  resolveRange,
  spendingByCategory,
  spendingByDay,
  spendingReport,
} from "../../data"
import { InvalidInput } from "../../data/validate"
import { defineTool } from "../tool"
import { page, zDate, zId, zLimit, zMonth, zOffset } from "./common"

const REPORTS = {
  net_worth: netWorth,
  spending: spendingByCategory,
  income_expenses: incomeVsExpenses,
  cash_flow: cashFlow,
}

export const getReport = defineTool({
  name: "get_report",
  title: "Read a report",
  description:
    'A report over a date range (default the last twelve months), in the budget\'s currency as integer minor units. net_worth: assets, debts and net worth at each month end, accounts in other currencies converted at that date\'s rate; by default it starts at the first date with data when that is less than twelve months ago (from says where). spending: money spent per expense category over the range, largest first, as positive numbers. income_expenses: income and expenses (positive) per month. cash_flow: per month of the cash accounts (on-budget checking, savings and cash), money in and money out (positive) without transfers, transfers (net of money moved to or from the other accounts: paying a card, investing) and net = in − out + transfers; moving money between two cash accounts is none. spending and income_expenses count on-budget accounts only. None counts a transfer between the person\'s own accounts as spending or income, whichever accounts (the budget does count a categorised transfer to an off-budget account in its category), and all leave out opening balances. Example: { report: "spending", from: "2026-10-01", to: "2026-10-31" }.',
  input: {
    report: z.enum(["net_worth", "spending", "income_expenses", "cash_flow"]),
    from: zDate.optional(),
    to: zDate.optional(),
  },
  kind: "read",
  run: ({ report, from, to }) => {
    const range =
      report === "net_worth"
        ? netWorthRange({ from, to })
        : resolveRange({ from, to })
    return {
      currency: getSettings().currency,
      report,
      ...range,
      rows: REPORTS[report](range),
    }
  },
})

const dashboardReports = {
  net_worth: netWorthReport,
  spending: spendingReport,
  income_expenses: incomeExpenseReport,
  cash_flow: cashFlowReport,
}

export const getDashboardReport = defineTool({
  name: "get_dashboard_report",
  title: "Read a dashboard report with breakdowns",
  description:
    "The dashboard detail behind get_report, in budget-currency minor units: net_worth by account (check missingRates and leftOut), spending by group and category with prior-period comparison, income_expenses with savings rates, or cash_flow with balances. Filter by accounts and dates; all starts at the first data. spending_by_day takes only month and compares cumulative spending with the month before.",
  input: {
    report: z.enum([
      "net_worth",
      "spending",
      "income_expenses",
      "cash_flow",
      "spending_by_day",
    ]),
    accountIds: z.array(zId).optional(),
    from: zDate.optional(),
    to: zDate.optional(),
    all: z.boolean().optional(),
    step: z
      .enum(["day", "week", "month"])
      .optional()
      .describe("Net worth only"),
    month: zMonth.optional().describe("Daily spending only"),
  },
  kind: "read",
  run: ({ report, month, ...query }) => {
    const currency = getSettings().currency
    if (report === "spending_by_day") {
      if (Object.keys(query).length)
        throw new InvalidInput("spending_by_day takes only month")
      return { currency, report, ...spendingByDay(month) }
    }
    if (month !== undefined)
      throw new InvalidInput("month is only for spending_by_day")
    if (query.step && report !== "net_worth")
      throw new InvalidInput("step is only for net_worth")
    return { currency, report, ...dashboardReports[report](query) }
  },
})

export const getInvestments = defineTool({
  name: "get_investments",
  title: "Read investments",
  description:
    "Investment accounts (or one, by accountId) with their current holdings and their value over time, in the account's own currency as integer minor units (a holding's price is per unit in the holding's currency, as a decimal). Value history defaults to the last twelve months; from/to narrow it. valueIn<budget currency> is the latest value converted at today's rate.",
  input: {
    accountId: zId.optional(),
    from: zDate.optional(),
    to: zDate.optional(),
  },
  kind: "read",
  run: ({ accountId, from, to }) => {
    const { currency } = getSettings()
    const range = resolveRange({ from, to })
    const accounts = listAccounts().filter((a) =>
      accountId === undefined
        ? a.type === "investment" || listHoldings(a.id).length > 0
        : a.id === accountId
    )
    if (accountId !== undefined && !accounts.length)
      throw new InvalidInput(`there is no account ${accountId}`)
    return accounts.map((a) => ({
      accountId: a.id,
      name: a.name,
      currency: a.currency,
      value: a.balance,
      ...(a.currency !== currency
        ? { [`valueIn${currency}`]: a.budgetBalance }
        : {}),
      holdings: listHoldings(a.id),
      values: listAccountValues(a.id).filter(
        (v) => v.date >= range.from && v.date <= range.to
      ),
    }))
  },
})

export const getExchangeRates = defineTool({
  name: "get_exchange_rates",
  title: "Read exchange rates",
  description:
    "ECB reference rates florin uses to convert accounts in other currencies, as units of the currency per 1 EUR. Without currency: the latest rate of each currency. With currency: its rates over from/to, newest first.",
  input: {
    currency: z.string().optional().describe("ISO 4217, e.g. USD"),
    from: zDate.optional(),
    to: zDate.optional(),
    limit: zLimit(100, 1000),
  },
  kind: "read",
  run: (input) => ({ base: "EUR", rates: listFxRates(input) }),
})

export const getActivity = defineTool({
  name: "get_activity",
  title: "Read the change log",
  description:
    "Who changed what, newest first: every write records its actor and a one-line summary. For transactions, only entityId identifies a live row; historicalEntityId is for audit only, never for lookup or editing. Actors: person (the dashboard), mcp:<client> (an MCP client, by its token's name), bank-sync:<bank> (Enable Banking sync of that bank, or SnapTrade sync of that broker), ibkr (the Interactive Brokers report), import:<file> (a CSV import), demo (sample data). actor filters to one exactly; a prefix ending in ':' matches all of a kind: 'mcp:' every MCP client, 'bank-sync:' every bank, 'import:' every file. Paged.",
  input: {
    actor: z.string().optional(),
    limit: zLimit(50, 500),
    offset: zOffset,
  },
  kind: "read",
  run: ({ actor, limit = 50, offset = 0 }) => {
    const result = listActivity({ actor, limit, offset })
    const live = liveTransactionChangeIds(result.items)
    return page(
      result.items.map((c) => ({
        at: c.at,
        actor: c.actor,
        action: c.action,
        entity: c.entity,
        ...(c.entityId === null
          ? {}
          : c.entity === "transaction" && !live.has(c.id)
            ? { historicalEntityId: c.entityId }
            : { entityId: c.entityId }),
        summary: c.summary,
      })),
      result.total,
      offset
    )
  },
})
