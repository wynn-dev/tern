# florin

florin is a budgeting app you run yourself. One `florin` command serves a
calm web dashboard, a JSON API and an MCP server on one local port, over one
SQLite file in `~/.florin`. It does a monthly plan per category with
leftover carrying over, accounts in any currency, transfers, CSV import and
four reports; it syncs your bank through [Enable Banking](https://enablebanking.com)
and your Interactive Brokers account through IBKR Flex, and a Schwab
brokerage account through [SnapTrade](https://snaptrade.com) or from Schwab's
own CSV downloads. Agents do most of the
day-to-day work through its MCP server, and every change says who made it.

![Overview, light](docs/screenshots/overview-light.png)

![Overview, dark](docs/screenshots/overview-dark.png)

More: [budget](docs/screenshots/budget-light.png) ·
[transactions](docs/screenshots/transactions-light.png) ·
[investment account](docs/screenshots/investment-light.png) ·
[reports](docs/screenshots/reports-light.png) ·
[activity](docs/screenshots/activity-dark.png) ·
[rules](docs/screenshots/rules-light.png) ·
[subscriptions](docs/screenshots/subscriptions-light.png) ·
[subscriptions on a phone](docs/screenshots/subscriptions-phone-dark.png) (all from the built-in demo data).

## Install

On Linux or macOS (x64 or arm64):

```sh
curl -fsSL https://raw.githubusercontent.com/wynn-dev/florin/main/install.sh | sh
```

It needs only curl (or wget), tar and a sha256 tool: the download carries its
own Node, so nothing else is installed and no package manager is involved. The
script checks the download against the release's `checksums.txt`, puts florin
in `~/.local/share/florin/<version>` and links `~/.local/bin/florin` to it. To
install a particular version, end the line with `| FLORIN_VERSION=0.2.0 sh`.

Then run it in the background, now and whenever the machine starts:

```sh
florin service install
```

It prints the address, by default http://127.0.0.1:4680, and on a fresh florin
the setup code the dashboard asks for before you choose a password. To try
florin without a service, `florin start` runs it in the terminal.

## First run

Open the address `florin service install` printed. The first-run page asks for
the setup code (`florin setup-code` prints it again), then takes you through
four short steps: a password and the budget's currency; your accounts (connect
a bank, connect Interactive Brokers, or add one by hand); starter categories
you can rename or untick; and an access token for an MCP client. Every step
after the first can be skipped and done later in Settings.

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

Subscriptions (in the sidebar, from Overview, or ⌘K) shows what the services
you pay for regularly cost a month and a year, and what renews when. Coming up
lays out the next five weeks as a strip of days, each day's expected charges a
mark: pick a day, by click, tap or the arrow keys, to see what renews on it and
for how much. Expected charges are projections and are kept apart from what was
actually charged; a monthly plan on the 31st renews on the last day of shorter
months. With several currencies the total is converted at today's rates and
marked ≈; without a rate for one of them, each currency's total stands alone.

Add one by hand with a name, amount, currency, how often and its next renewal;
no history is needed. Florin also looks through your own cleared outgoing
transactions on this device for the same amount from the same payee and account
at a steady interval, and lists those as possible subscriptions with the
charges behind them. They count only once you track them; Dismiss hides one for
good (Undo brings it back). Stop tracking takes one out of the totals and Track
again brings it back. None of this cancels anything with the provider or
changes your transactions.

## The service

```sh
florin service install     # set up the service and start it
florin service status      # running or not, since when, the address, the logs
florin service stop        # stop it until the next start, login or boot
florin service start
florin service uninstall   # stop and remove the service; your data stays
```

On Linux it is a systemd user unit, `~/.config/systemd/user/florin.service`,
restarted if it fails; `install` also turns on lingering
(`loginctl enable-linger`) so it starts at boot and keeps running while you are
logged out, and tells you the `sudo` line to run if it can't. Its logs are in
the journal: `journalctl --user -u florin -f`.

On macOS it is a launchd agent, `~/Library/LaunchAgents/io.github.wynn-dev.florin.plist`,
kept alive while you are logged in, with its log in `~/.florin/logs/florin.log`
(moved to `florin.log.1` once it passes 5 MB, at the next start).

`FLORIN_HOME` and `FLORIN_PORT`, if set when you run `florin service install`,
are written into the service.

## Updating

florin updates itself. Once a day it asks GitHub for the newest release, and
when there is a newer one it downloads it, checks it against the release's
`checksums.txt`, puts it next to the version you run, switches
`~/.local/share/florin/current` to it and restarts the service. If the new
version doesn't start within a minute, florin switches back to the version
before, restarts that, and says why in Settings; it doesn't try that version
again on its own. The version before is removed only once the new one runs.
Your data stays in `~/.florin`. A new version may upgrade the database on
first start; switching back to the previous version doesn't undo migrations.

Settings › General shows the version you run, when florin last checked, how
the last update went, an **Update now** button, and **Automatic updates**, a
switch to turn the daily update off (it is on unless you turn it off).
`florin update` does the same as Update now from a terminal, and
`florin update --check` only says whether there is a newer release.

This needs florin to run as its service (`florin service install`), so it can
restart itself; a florin started with `florin start` tells you to update it by
hand. Running the install line again also updates florin, as it always has.
florin 0.4.1 and older can't update themselves: run the install line once to
get a version that can.

## Your data and backups

Everything florin keeps is in one folder, `~/.florin` (or `FLORIN_HOME`):
`florin.db` (the SQLite database), `config.json` (the password hash, the
session secret and connector credentials, readable only by you), `tern/`
(local Money approvals and socket) and, on macOS,
`logs/`. Back up that folder to back up florin; `config.json` holds your bank,
IBKR and SnapTrade credentials, so keep the backup private.

Settings › General › Export gives you the same without the folder:
**Download CSV** (every transaction, oldest first, amounts as plain decimals)
and **Download database** (a consistent copy of `florin.db`, safe to take while
florin runs). To restore, stop florin, put the database back as
`~/.florin/florin.db` and start it again.

Settings › General also holds the budget's currency (fixed once transactions
exist), the locale numbers, money and dates are shown in, the time zone that
decides "today" and "this month" (the machine's unless you pick one), the
theme, the password and the public address.

## Uninstalling

```sh
florin service uninstall
rm -rf ~/.local/share/florin ~/.local/bin/florin
```

That leaves your data in `~/.florin`; remove that folder too to delete it.

## Connect your bank

florin pulls your bank's transactions through [Enable Banking](https://enablebanking.com),
using your own Enable Banking application.

1. At enablebanking.com, open the Control Panel and create an application
   (for personal use: production, activated by linking your own accounts).
   Keep the private key file (`.pem`) it gives you.
2. In florin, open Settings › Connections › Enable Banking and copy the URL
   under "Register this URL in Enable Banking", e.g.
   `https://florin.example.com/connect/enable-banking/callback`. It is built
   from florin's public address (Settings › General), so set that first if
   you reach florin through your own domain. Enable Banking only sends you
   back to `https://` addresses for production applications.
3. Add that URL to your application's redirect URLs (API applications › ⋮ ›
   Edit), and for a restricted application link your accounts there.
4. Back in florin, paste the application ID and upload or paste the private
   key. florin checks them with Enable Banking before saving them in
   `config.json`; they are never shown again or sent to the browser.
5. Link a bank: Accounts › Add account › Connect a bank (or Link a bank in
   Settings), pick the country and bank, approve at your bank, then choose
   which florin account each bank account feeds (a new one or an existing one).

The first sync pulls as much history as the bank gives. After that florin
syncs every 6 hours (or 12, or daily), and Sync now syncs straight away.
Access lasts as long as the bank allows, usually 180 days; florin shows when it
ends, and Renew asks the bank again while keeping your accounts as they are.
Some banks keep one connection per person, so linking a bank in florin can end
the same bank's connection in another app that uses Enable Banking.

## Connect Interactive Brokers

florin reads your IBKR account through IBKR's Flex Web Service: once a day,
and whenever you press Pull now, it fetches an Activity Flex report and keeps
the account's value for each day, its holdings and cash, and its trades,
dividends, interest, fees, deposits and withdrawals. The account appears in
florin in its IBKR base currency; if that isn't your budget's currency, it is
tracking only and counts in net worth at the ECB rate of each day.

In IBKR's Client Portal, under **Performance & Reports › Flex Queries**:

1. Create an **Activity Flex Query** (the + beside Activity Flex Query) named
   e.g. `florin`, with these sections:
   - **Account Information** (florin keeps only the account id and base
     currency; you may untick the personal fields)
   - **Net Asset Value (NAV) in Base**
   - **Cash Report**
   - **Open Positions**, with level of detail **Summary**
   - **Trades**, **Executions**
   - **Cash Transactions**
   - **Conversion Rates** (lets florin value cash and fees in a third
     currency; without it florin uses the ECB's rate)

   Delivery configuration: format **XML**, period **Last 365 Calendar Days**.
   General configuration: date format **yyyyMMdd**, time format **HHmmss**,
   date/time separator **;** (IBKR's defaults), include canceled trades **No**.
   Save it and note the **Query ID**, the number beside its name.

2. Open **Flex Web Service Configuration**, turn the service on, and generate a
   token. Pick a long validity (up to a year) and keep the token at hand.
3. In florin: Accounts › Add account › Connect Interactive Brokers (or
   Settings › Connections › Interactive Brokers), paste the token and the query
   ID, and Connect. florin pulls the report right away and only keeps the token
   once that works; the first pull brings in the past year.

IBKR's reports are end of day and IBKR allows one request a minute, so florin
pulls once a day and spaces pulls a minute apart. When the token expires,
florin says so in Settings; generate a new one in step 2 and Change it there.
If the query lacks a section, florin names the section to tick. Disconnecting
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
  Schwab's Deposit or Withdrawal. Rows have no Schwab id, so florin builds
  one from each row; importing an overlapping date range again adds nothing
  twice.

Both files are read before anything is written, and the import is one
Activity entry. If Schwab changes a file and a column florin needs is gone,
the error names it. Agents do the same with the `import_schwab_files` tool.
Long histories may need exporting in parts: Schwab caps an export's rows.

## Sync brokerages through SnapTrade

SnapTrade's free Personal plan reads your brokerage accounts (Schwab,
tastytrade, and others SnapTrade supports) for florin, so they stay up to date
without downloading files: once a day, and whenever you press Sync now, florin
replaces each linked account's holdings, records its value for the day and adds
new transactions (Bought, Sold, dividend, withholding tax, Interest, Fees,
Deposit, Withdrawal).

1. Sign up at [snaptrade.com](https://snaptrade.com) for the **Personal**
   plan and turn on two-factor authentication.
2. In SnapTrade's dashboard, open **Connections** and link your brokerage(s).
3. Open **API Key** and copy the **Client ID** and the **Consumer Key**.
4. In florin: Settings › Connections › SnapTrade › Connect, paste both and
   choose Next.
5. Pick the account to keep it in: an existing investment account (for Schwab,
   one already filled from Schwab's files keeps its rows and florin adds only
   the ones it lacks), or a new one. florin checks the keys with SnapTrade
   before it keeps them, then syncs right away.
6. To sync another brokerage alongside the first, choose **Link account** in
   Settings › Connections › SnapTrade and pick it from the list. Each linked
   account syncs independently and can be unlinked on its own.

SnapTrade's data is end of day. When SnapTrade loses its link to a brokerage,
florin says so on that account and in Settings while the other linked accounts
keep syncing: reconnect the brokerage under Connections in SnapTrade's
dashboard and florin picks up again on its own. Disconnecting forgets the keys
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
your own. When the account is fed by a bank link, IBKR or Schwab's files, florin links the row
to the one unlinked row there that mirrors it: the other way round, the same
amount (across currencies within 3% at the day's rate), within four days; the
closest date wins, and two equally close link nothing. If that row hasn't
arrived yet, the first stays a plain row (with the payee and category the
rules gave it) and is linked when the other side comes in, so the other
account needs no rule of its own. When the account is kept by hand, florin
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

Manage them in Settings › Rules or with the MCP tools
`list_rules`, `save_rules`, `delete_rules` and `apply_rules`.

## Using Money in Tern

Run the updated florin and Tern services on the same Mac or Linux computer,
under the same OS user. Keep your existing florin home. No extra port,
website, password sharing or MCP configuration is needed. The phone connects
to Tern, not directly to florin.

1. In Tern, open Money in the browser profile or paired phone you want to
   use. Check the code on **that device**. It expires in five minutes.
2. On the computer running florin, run `florin tern approve CODE` with the
   matching code. Optionally add a name, e.g. `florin tern approve CODE "My phone"`.
   This gives that client read **and write** access to the ledger. Don't
   approve a code sent to you by someone else.
3. Repeat once per browser profile or paired phone. Use Tern normally after
   that. The grant survives service restarts; an open view doesn't. Reopen
   Money and check the ledger before resubmitting an interrupted edit.

Tern's Find opens the matching transaction, even if it's outside the newest
page. It matches payee names, bank-imported ones included, and the titles it
shows: a manual payee, a category, “Transfer” or “Transaction”. A hit found by
its payee alone shows the payee. It doesn't match notes, raw bank text or
account names. For the full ledger search, use Transactions inside Money.
Here's an
older entry in a sample budget, with a mail draft still open:

![Editing the April 2009 Planning workshop transaction in Tern Money](docs/screenshots/tern-money.png)

`florin tern list` shows codes, states and any names you gave the clients.
`florin tern revoke CODE` removes a grant or cancels a pending code, even when
the service is stopped. Neither command needs a network connection. For a
custom home, set `FLORIN_HOME` for the commands as well as the services.
Approvals live in `tern/links.db`, not in the ledger export. Don't restore
old approvals from backup; to start with none, omit `tern/` when restoring
the home with florin stopped.

Money uses the same accounts, budgets, transactions, reports, subscriptions
and Activity as florin. Use standalone florin for provider setup and sync,
imports, exports, rule changes, access tokens and administration. The Tern
service talks to `tern/service.sock` inside your florin home over a local
Unix socket (`POST /tern/v1`). The home must belong to you and not be
writable by others; `tern/` is private (0700). Keep the absolute socket path
within 103 bytes. There's no network fallback. The standalone dashboard and
`/mcp` keep their usual authentication, even without Tern.

Update florin before Tern. An older or stopped florin can't supply Money.
Rolling back the program doesn't roll back your data. Don't mix ledger
writers from different releases or retry an old edit against a replacement
record. Back up the home before changing versions. The [transaction identity
upgrade](docs/transaction-identity.md) preserves existing entries and audit
lines, but doesn't attach ambiguous history to a replacement transaction.

## Connecting an MCP client

florin's MCP server lets agents read and work the whole budget: accounts,
transactions (including bulk categorising, transfers, linking the two sides of
a transfer and imports), budgets, categories, payees, rules, reports,
investments, subscriptions, the change log, and syncing linked banks, IBKR
and SnapTrade. Start with `overview`. This is a finance-only server, not a way
to access mail, calendars or cross-app search. It is HTTP only: there is no
stdio mode and no `florin mcp` command.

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

The MCP is served over streamable HTTP by the running florin, at its public
address (set in Settings) plus `/mcp`: `http://127.0.0.1:4680/mcp` locally, or
e.g. `https://florin.example.com/mcp` behind your own domain. Create an access
token in Settings › Connections › MCP (or in the last first-run step; it is
shown once, with the client config filled in). An agent on the same machine can
make its own with `florin token <name>`, which prints only the token (so
`florin token Assistant > token.txt` works) and lists it in Settings like the
others. Direct edits are recorded as `mcp:<token name>`; deleting the token cuts the
client off. Give your client the URL and the token as a bearer header, e.g. in
Claude Code's `.mcp.json`:

```json
{
  "mcpServers": {
    "florin": {
      "type": "http",
      "url": "http://127.0.0.1:4680/mcp",
      "headers": { "Authorization": "Bearer florin_…" }
    }
  }
}
```

## Development

You need Node 24 and pnpm. florin runs on Node; pnpm is its only package manager.

```sh
pnpm install
pnpm build                                   # → .output/
export FLORIN_HOME=$(mktemp -d) FLORIN_PORT=4691
pnpm florin seed-demo                        # 18 months of sample data
pnpm florin start                            # http://127.0.0.1:4691
```

On first start florin prints a one-time setup code; the dashboard asks for it
before you choose a password, so only someone who can see florin's output or
folder can claim it. `florin setup-code` prints it again, and `florin password`
sets or resets the password from the command line. Keep development instances
in a temporary `FLORIN_HOME` and off port 4680, the default.

For UI work, `pnpm dev` runs the same app with hot reload on port 4780, using
the data folder in `FLORIN_HOME`.

Checks: `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test` (runs
against a real database in a temporary folder) and `pnpm build`. CI runs them
all on every pull request.

`pnpm florin seed-demo` fills an empty florin with eighteen months of sample
data (the screenshots above come from it). To test bank sync for real, use an
Enable Banking **sandbox** application and its mock banks, never a production
one; the tests themselves run against a fake Enable Banking, a fake IBKR
Flex service and a fake SnapTrade, so CI needs no keys.

### Layout

- `src/server/db/` – the Drizzle schema and database setup (node:sqlite).
  `pnpm db:generate` turns schema changes into a migration in `drizzle/`;
  migrations are bundled into the build and applied when florin opens the database.
- `src/server/data/` – the data layer: every read and write of the budget.
  The `/api` routes and the MCP both call it. Every write takes an actor
  (`person`, `mcp:<client>`, `bank-sync:<bank>`, `ibkr`, `import:<file>`) and records a line
  in the change log.
- `src/shared/types.ts` – the API types, shared by the server and the web app.
- `src/server/jobs.ts` – background jobs (a plain in-process scheduler, state in
  the `jobs` table); `src/server/job-list.ts` registers them, one line each.
  `src/server/ecb.ts` is one: it keeps ECB rates for the currencies in use.
- `src/server/ibkr/` – the Interactive Brokers connector: the Flex Web Service
  client, the report parser and the sync (job `ibkr`, API under
  `/api/connections/ibkr`). Tests run it against a fake Flex service
  (`test/ibkr/fake-flex.ts`) serving a synthetic report; for development, run
  `node test/ibkr/fake-flex.ts 4799` and start florin with
  `FLORIN_IBKR_FLEX_URL=http://127.0.0.1:4799` (token `1234567890123456`,
  query `123456`). Fixtures are synthetic; never commit a real report.
- `src/server/schwab/` – Schwab's Positions and Transactions CSV files: the
  parsers (`csv.ts`) and the import (`index.ts`, API
  `POST /api/accounts/:id/schwab`). Tests read synthetic files in
  `test/fixtures/schwab/`; never commit a real export.
- `src/server/snaptrade/` – the SnapTrade connector: the signed client, the
  mapping to holdings and rows (`map.ts`) and the sync (job `snaptrade`, API
  under `/api/connections/snaptrade`). Tests run it against a fake SnapTrade
  (`test/snaptrade/fake-snaptrade.ts`); for development, run
  `node test/snaptrade/fake-snaptrade.ts 4791` and start florin with
  `FLORIN_SNAPTRADE_URL=http://127.0.0.1:4791`, using the keys in that file.
- `src/server/secrets.ts` – connector credentials, kept in `config.json` (0600),
  never in the database or any API answer.
- `src/server/enablebanking/` – bank sync: the Enable Banking client (JWT,
  errors), linking (`index.ts`) and syncing with de-duplication (`sync.ts`);
  its UI is in `src/components/connections/enable-banking/`, its tests run
  against a fake Enable Banking in `test/enablebanking/`.
- `src/routes/api/` – the REST API; `src/routes/mcp.ts` – the MCP endpoint.
- `src/server/mcp/` – the MCP server. Each tool is a `defineTool` in
  `tools/`, listed in `tools/index.ts`; `http.ts` serves them at `/mcp`.
- `src/routes/_app/` – dashboard pages; `src/components/ui/` – shadcn/ui components.
- `src/lib/format.ts` – every amount and date the dashboard shows; pages
  never call Intl themselves. `src/components/` – the shared parts pages build
  from: `Money`, `AmountInput`, the category and payee pickers, `SourceLabel`,
  the empty/error/skeleton states and `charts/` (`AreaTrend`, `Bars`,
  `SegmentedBar`, `Sparkline`).
- `src/server/update.ts` – florin updating itself: the daily `update` job, the
  install beside the running version, the restart and the way back; its state
  is `~/.local/share/florin/update.json`. `src/cli/update.ts` is `florin update`.
- `src/cli.ts` – the `florin` command.
- `test/` – tests (Vitest).

### Data

Money is stored as integer minor units (cents) in the currency of the account
it belongs to. The budget has one currency; only accounts in that currency can
be on budget. Accounts in other currencies are tracked and counted in net worth
using exchange rates against the euro, as the ECB publishes them.

### The build

`pnpm build` writes a self-contained `.output/`: `cli.mjs` (the `florin`
command), `server/` (the app server, dependencies included), `money.html`
(the isolated Money interface delivered only through the private service)
and `public/` (the dashboard's static files). Run it with `node .output/cli.mjs start`; it needs
nothing else installed.

### Releases

The build is plain JavaScript (SQLite is Node's built-in `node:sqlite`), so one
build serves every platform. `scripts/package.sh` turns it into
`dist/florin-<version>-<os>-<arch>.tar.gz` for linux-x64, linux-arm64,
darwin-x64 and darwin-arm64, each with the official Node binary for that
platform (the newest release of the major version in `engines`, checked
against nodejs.org's SHASUMS256) and the `bin/florin` launcher, plus
`dist/checksums.txt`. `scripts/test-install.sh` (Docker) installs the linux-x64
tarball with `install.sh` in a clean Debian container with no Node; CI runs it
on every pull request.

Every merge to main is released (`.github/workflows/release.yml`), except a
merge that changes only docs. Versions are 0.MINOR.PATCH: set MINOR by hand in
`package.json` (to `0.6.0`, say) for a release worth a new number; PATCH goes up
by one with every release on its own (`scripts/release-version.sh` counts the
tags), and nobody pushes tags. The workflow checks, builds and packages that
version, runs `scripts/test-install.sh`, then tags the commit and publishes the
GitHub Release that `install.sh` and florin's own updates download from.

`scripts/test-install.sh` also tests updating, in a Debian container running
systemd: it installs the release as a service next to a fake release feed
holding the same build as the next version, sees florin update itself and
restart on it, then offers a release that can't start and sees `florin update`
go back. `FLORIN_UPDATE_URL` points florin at such a feed (a folder of
tarballs and `checksums.txt`, over http(s) or `file:`); `florin service
install` writes it into the service, like `FLORIN_HOME` and `FLORIN_PORT`.

## License

MIT
