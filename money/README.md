# Money in Tern

On a [personal installation](../README.md#personal-sign-in), sign in to Tern or [pair your phone](../README.md#use-money-on-your-iphone) and open Money. [Shared installations](../README.md#shared-installations-and-advanced-access) keep separate approvals. On a new ledger, use a device with full Money access to set up categories, budget currency and time zone. Use Settings › Money › General to export a CSV or consistent SQLite copy; keep downloads and shared files private. A database export is **not** a full backup: it omits configuration, connector keys and device approvals. Before switching from Florin, read [adoption and rollback](../docs/money-adoption.md).

Owners manage connections, import files, change rules and issue assistant tokens. The finance public address in Money settings is separate from Tern's main address. Keep the existing HTTPS origin and proxy routes to the finance listener for an adopted ledger. For a bank link, confirm the destination in Tern and return to the same owner tab or phone after consent. If interrupted, start a new consent rather than reusing the callback.

![Money owner settings for bank, broker and assistant connections, using example data](../shots/money-connections.png)

<details>
<summary>The same controls on a paired iPhone Duo</summary>

![Owner connections on an unfolded iPhone Duo, using example data](../shots/duo-money-connections.png)

</details>

## The budget

Each month you plan how much goes to each expense category. Per category the
Budget page shows what you planned, what you spent and what is left. What is
left carries into the next month. A category that spent more than it had shows
"€40.00 over" in red for that month; the next month it starts again at zero,
and the amount it went over comes out of your money not planned yet instead.
Cover it within the month and nothing comes out: Move money from a category
with money left, or Cover what went over, which plans the extra for every
category that went over at once, from the money not planned yet. The money not
planned yet is all the money that came in so far, minus everything planned so
far, minus what went over in the months before; so a budget started after
months of history starts clean rather than deep in the red. Planning more than
you have reads as "You planned €500.00 more than you have".

A monthly goal is one amount you aim to spend under each month. Set it from
the Budget page's ⋯ menu (click it to change it; clear it to remove it), or
have an agent use `set_monthly_goal`. With a goal, the Budget page and
Overview lead with it: "€3,210.00 spent of €5,000.00", what is left or how
much you are over. It counts what the spending report counts (on-budget
accounts, refunds taken off, never moves between your own accounts), except
categories you leave out of it (a category's ⋯ › Counts toward goal; for
investing, a company's costs or one-off costs). It is only a target: it
changes none of the budget's numbers.

Moving money between your own accounts is a transfer: two linked
transactions, one in each account, each in that account's currency. When both
sides already came in on their own (from two banks, or from your bank and
IBKR), link them rather than adding a transfer: select the two on the
Transactions page and choose Link as transfer, or have an agent use
`suggest_transfers` and `link_transfers`; for a move that recurs, a rule with
a transfer account (see Rules) links it as it arrives. Each keeps its bank details, so later
syncs add nothing; linking clears their payees (and categories, where a
transfer has none), and Undo right after linking puts those back. A transfer
is never spending or income in Overview and Reports, whichever accounts it is
between; the budget is different on purpose: a transfer to an off-budget
account (an investment, say) given a category counts in that category, as
money leaving the budget.

## Subscriptions

Subscriptions (in the navigation or from Overview) shows what the services
you pay for regularly cost a month and a year, and what renews when. Coming up
lays out the next five weeks as a strip of days, each day's expected charges a
mark: pick a day, by click, tap or the arrow keys, to see what renews on it and
for how much. Expected charges are projections and are kept apart from what was
actually charged; a monthly plan on the 31st renews on the last day of shorter
months. With several currencies the total is converted at today's rates and
marked ≈; without a rate for one of them, each currency's total stands alone.

Add one by hand with a name, amount, currency, how often and its next renewal;
no history is needed. Money also looks through your own cleared outgoing
transactions on this device for the same amount from the same payee and account
at a steady interval, and lists those as possible subscriptions with the
charges behind them. They count only once you track them; Dismiss hides one for
good (Undo brings it back). Stop tracking takes one out of the totals and Track
again brings it back. None of this cancels anything with the provider or
changes your transactions.

## Connect your bank

Money pulls your bank's transactions through [Enable Banking](https://enablebanking.com),
using your own Enable Banking application.

1. At enablebanking.com, open the Control Panel and create an application
   (for personal use: production, activated by linking your own accounts).
   Keep the private key file (`.pem`) it gives you.
2. In Tern, open Settings › Money › Connections › Enable Banking and copy the URL
   under "Register this URL in Enable Banking", e.g.
   `https://money.example.com/connect/enable-banking/callback`. It is built
   from Money's public address (Settings › Money › General), so set that first if
   you reach Money through your own domain. Enable Banking only sends you
   back to `https://` addresses for production applications.
3. Add that URL to your application's redirect URLs (API applications › ⋮ ›
   Edit), and for a restricted application link your accounts there.
4. Back in Money, paste the application ID and upload or paste the private
   key. Money checks them with Enable Banking before saving them in
   `config.json`; they are never shown again or sent to the browser.
5. Link a bank: Accounts › Add account › Connect a bank (or Link a bank in
   Settings), pick the country and bank, approve at your bank, then choose
   which Money account each bank account feeds (a new one or an existing one).

The first sync pulls as much history as the bank gives. After that Money
syncs every 6 hours (or 12, or daily), and Sync now syncs straight away.
Access lasts as long as the bank allows, usually 180 days; Money shows when it
ends, and Renew asks the bank again while keeping your accounts as they are.
Some banks keep one connection per person, so linking a bank in Money can end
the same bank's connection in another app that uses Enable Banking.

## Connect Interactive Brokers

Money reads your IBKR account through IBKR's Flex Web Service: once a day,
and whenever you press Pull now, it fetches an Activity Flex report and keeps
the account's value for each day, its holdings and cash, and its trades,
dividends, interest, fees, deposits and withdrawals. The account appears in
Money in its IBKR base currency; if that isn't your budget's currency, it is
tracking only and counts in net worth at the ECB rate of each day.

In IBKR's Client Portal, under **Performance & Reports › Flex Queries**:

1. Create an **Activity Flex Query** (the + beside Activity Flex Query) named
   e.g. `Money`, with these sections:
   - **Account Information** (Money keeps only the account id and base
     currency; you may untick the personal fields)
   - **Net Asset Value (NAV) in Base**
   - **Cash Report**
   - **Open Positions**, with level of detail **Summary**
   - **Trades**, **Executions**
   - **Cash Transactions**
   - **Conversion Rates** (lets Money value cash and fees in a third
     currency; without it Money uses the ECB's rate)

   Delivery configuration: format **XML**, period **Last 365 Calendar Days**.
   General configuration: date format **yyyyMMdd**, time format **HHmmss**,
   date/time separator **;** (IBKR's defaults), include canceled trades **No**.
   Save it and note the **Query ID**, the number beside its name.

2. Open **Flex Web Service Configuration**, turn the service on, and generate a
   token. Pick a long validity (up to a year) and keep the token at hand.
3. In Money: Accounts › Add account › Connect Interactive Brokers (or
   Settings › Money › Connections › Interactive Brokers), paste the token and the query
   ID, and Connect. Money pulls the report right away and only keeps the token
   once that works; the first pull brings in the past year.

IBKR's reports are end of day and IBKR allows one request a minute, so Money
pulls once a day and spaces pulls a minute apart. When the token expires,
Money says so in Settings; generate a new one in step 2 and Change it there.
If the query lacks a section, Money names the section to tick. Disconnecting
forgets the token and keeps the account and its history.

## Import Schwab files

A Schwab brokerage account (including Schwab One International) comes in from
the two CSV files schwab.com lets you download; there is no connection to set
up and nothing to renew. Add an investment account in US dollars, off budget,
then on its page choose ⋯ › Import Schwab files and drop one or both:

- **Positions** (Accounts › Positions › Export): replaces the account's
  holdings (cash as a cash holding) and records the Positions Total as the
  account's value on the file's "as of" date. Each import adds a point to the
  value chart and net worth; the account is worth its latest value.
- **Transactions** (Accounts › History, pick the dates, Export): trades read
  "Bought 10 VTI" or "Sold 5 AAPL" with the price and fee in the notes;
  dividends "VTI dividend", NRA withholding "VTI withholding tax", then
  Interest and Fees; shares moved without money (journaled shares, a stock
  plan deposit) come in at 0 with the shares in the notes. Cash moved in or
  out (MoneyLink, wires, journals) comes in as Deposit or Withdrawal, so a
  rule naming the Schwab account as its transfer account links your bank's
  side to it (see Rules), whichever arrives first: a bank row the rule sent
  there before the account had any of Schwab's rows is taken over by
  Schwab's Deposit or Withdrawal. Rows have no Schwab id, so Money builds
  one from each row; importing an overlapping date range again adds nothing
  twice.

Both files are read before anything is written, and the import is one
Activity entry. If Schwab changes a file and a column Money needs is gone,
the error names it. Agents do the same with the `import_schwab_files` tool.
Long histories may need exporting in parts: Schwab caps an export's rows.

## Sync brokerages through SnapTrade

SnapTrade's free Personal plan reads your brokerage accounts (Schwab,
tastytrade, and others SnapTrade supports) for Money, so they stay up to date
without downloading files: once a day, and whenever you press Sync now, Money
replaces each linked account's holdings, records its value for the day and adds
new transactions (Bought, Sold, dividend, withholding tax, Interest, Fees,
Deposit, Withdrawal).

1. Sign up at [snaptrade.com](https://snaptrade.com) for the **Personal**
   plan and turn on two-factor authentication.
2. In SnapTrade's dashboard, open **Connections** and link your brokerage(s).
3. Open **API Key** and copy the **Client ID** and the **Consumer Key**.
4. In Tern: Settings › Money › Connections › SnapTrade › Connect, paste both and
   choose Next.
5. Pick the account to keep it in: an existing investment account (for Schwab,
   one already filled from Schwab's files keeps its rows and Money adds only
   the ones it lacks), or a new one. Money checks the keys with SnapTrade
   before it keeps them, then syncs right away.
6. To sync another brokerage alongside the first, choose **Link account** in
   Settings › Money › Connections › SnapTrade and pick it from the list. Each linked
   account syncs independently and can be unlinked on its own.

SnapTrade's data is end of day. When SnapTrade loses its link to a brokerage,
Money says so on that account and in Settings while the other linked accounts
keep syncing: reconnect the brokerage under Connections in SnapTrade's
dashboard and Money picks up again on its own. Disconnecting forgets the keys
and keeps every account and its history.

## Rules

Rules name and categorise transactions from the bank's text. Each has a
pattern (a JavaScript regular expression, always case-insensitive) and sets a
payee, a category, a transfer account, or several; the payee may use `$1`…`$9` for parts of the match,
which are tidied like a bank's name ("CORNER SHOP 12" → "Corner Shop 12").
They run top to bottom on every new row, from a bank or IBKR sync, a CSV file
or an agent's import: a rule matches when its pattern is found in the bank's text,
the notes, or the payee name as it stands, and a later match overrides an
earlier one. So a generic rule first can pull the shop out of the notes, and
rules after it name and categorise that shop:

| Pattern                         | Payee        | Category  |
| ------------------------------- | ------------ | --------- |
| `^BEA, [^,]*?Pay\s+(.+?)\s+NR:` | `$1`         |           |
| `albert heijn \d\|^ah \d`       | Albert Heijn | Groceries |

A category that comes with the row wins; with no rule category, the payee's
default category applies. Rows in an off-budget account get no category from
rules or the payee. Only the final name becomes a payee. Applying the
rules to existing transactions only fills what is untouched (no category, or
the bank's own name, or a name the rules gave, as payee) unless told to
overwrite, and removes payees it
leaves empty.

A rule with a transfer account makes a matching row a move to that account of
your own. When the account is fed by a bank link, IBKR or Schwab's files, Money links the row
to the one unlinked row there that mirrors it: the other way round, the same
amount (across currencies within 3% at the day's rate), within four days; the
closest date wins, and two equally close link nothing. If that row hasn't
arrived yet, the first stays a plain row (with the payee and category the
rules gave it) and is linked when the other side comes in, so the other
account needs no rule of its own. When the account is kept by hand, Money
creates the other leg there. In an investment account only the broker's deposits
and withdrawals (IBKR's or Schwab's) can be the other side, never trades, interest, dividends or
fees. As with any transfer, the row loses its category between two on-budget
accounts and keeps it when the other account is off budget. Nothing is linked
without a rule naming the account, and applying the rules never unlinks.

| Pattern               | Category    | Transfer to         |
| --------------------- | ----------- | ------------------- |
| `interactive brokers` | Investments | Interactive Brokers |
| `schwab`              | Investments | Schwab              |
| `to savings pocket`   |             | Savings pocket      |

Manage them in Settings › Money › Rules or with the MCP tools
`list_rules`, `save_rules`, `delete_rules` and `apply_rules`.

## Connecting an MCP client

Money's MCP server lets agents read and work the whole budget: accounts,
transactions (including bulk categorising, transfers, linking the two sides of
a transfer and imports), budgets, categories, payees, rules, reports,
investments, subscriptions, the change log, and syncing linked banks, IBKR
and SnapTrade. Start with `overview`. This is a finance-only server, not a way
to access mail, calendars or cross-app search. It is HTTP only: there is no
stdio mode.

- `get_report` returns compact rows as before. `get_dashboard_report` adds
  account selection, comparisons, net-worth breakdowns and `spending_by_day`.
  To inspect the entries behind a figure, use `search_transactions` with
  `scope`, `accountIds` and `categoryIds`. Use `transactionId` to check the
  exact entry before editing with `update_transactions`.
- `get_subscriptions` lists tracked and stopped plans, renewals, totals by
  currency and possible recurring bills. Ask before adding a plan with
  `create_subscription` (`confirmed: true`; include `suggestionKey` for a
  reviewed suggestion). `dismiss_subscription_suggestion` hides or restores
  a suggestion. `update_subscription` edits a plan or stops (`active: false`)
  and restores (`active: true`) tracking. **Tracking is local:** it never
  creates a payment, changes a transaction or cancels a provider subscription.
- `sync_snaptrade` refreshes only accounts already linked in Settings. Check
  `lastError` overall and per account, then use `get_investments` for holdings
  and value history. Syncs are recorded under the connector, not the client.
  There are no tools for linking accounts, setting keys or trading.

Use the **Assistants** section under Settings › Money › Connections to create a named token. Alternatively, `tern money token NAME` prints the token once. Give the client the displayed streamable HTTP URL (default `http://127.0.0.1:4680/mcp`) and the token as a bearer header. Do not put tokens in URLs or commit them. Existing clients retain their original tokens and endpoint. Edits are recorded as `mcp:<token name>`. Revoking a device does not revoke separately issued assistant tokens: remove those in Connections.

## Source

Adapted from Florin 0.5.7, commit `db34609ba9e0f93ffd5a67ada0e2f45fa76b9a8c`, copyright © 2026 wynn, under the [MIT license](LICENSE). This directory includes the ledger, migrations, jobs, provider integrations, finance MCP, UI and tests. Tern supplies authentication, the scoped Money bridge, CLI, installation and updates. There is no separate Money build to install or service to start. The packaged application serves third-party notices at `/THIRD_PARTY_NOTICES.txt`.
