# Tern

A fast, quiet, self-hosted mail client for all your Gmail accounts at once, with Claude doing the triage.

- **One inbox for every account.** Each one is color-coded and can be filtered on its own, and you send from whichever account you pick.
- **Fast by design.** Mail syncs into a local SQLite database with full-text search, so the UI never waits on Google. Actions show up instantly and sync in the background. The list is virtualized, and threads are prefetched when you hover them.
- **Your calendars too.** Every Google calendar of every account, including calendars you subscribe to by URL (Outlook, iCloud, …), ones people share with you, and holidays. You get a week and an agenda view, invites you can answer from the mail, and a quick way to add an event.
- **Keyboard first.** `j`/`k`, `e` to archive, `r` to reply, `⌘K` for everything else. Built with Geist, shadcn/ui and motion.
- **[Money and Find](#money-and-find).** Manage accounts, budgets, investments and subscriptions beside Mail and Calendar. Find a conversation, event or exact transaction without leaving your draft. Money is built into Tern.
- **AI on your Claude subscription.** Claude sorts new mail into smart views (Important, Personal, Work, Finance, Travel, …), writes a one-line summary for each thread, flags the ones that need your reply, summarizes long threads and drafts replies in your voice. All of it runs through the Claude Agent SDK on your own Claude Code login, never through a pay-per-use API key unless you [point it at your own endpoint](#your-own-ai-endpoint).
- **One binary.** `tern install` sets it up as a background service (launchd on macOS, systemd on Linux).

## Install

```sh
curl -fsSL https://raw.githubusercontent.com/wynn-dev/tern/main/install.sh | sh
```

This downloads the prebuilt binary for your machine (Linux or macOS, x64 or arm64) from the rolling [`edge` release](https://github.com/wynn-dev/tern/releases/tag/edge), which is rebuilt from every push to `main`. It checks the binary against `checksums.txt`, puts it at `~/.local/bin/tern` and runs `tern install`, which starts the background service. To only install the binary, set `TERN_SKIP_SETUP=1`. Once installed, Tern [updates itself](#update).

Or build from source with [Bun](https://bun.sh):

```sh
bun install
bun run build          # → dist/tern, a single self-contained binary
./dist/tern install    # installs ~/.local/bin/tern and starts the service
```

Then open http://localhost:7420.

### Update

Tern looks at the `edge` release when it starts and then every six hours. Each build knows the commit of `main` it was built from and when; the release publishes the same for the newest build in `build.json`. When edge is on a newer commit, *Settings → Updates* says so, and a small notice at the bottom of the sidebar offers it (*Not now* hides it until the next build). Nothing installs until you click **Update**. *Check for updates* looks right away.

Update downloads the same binary for your machine that `install.sh` would, checks it against the release's `checksums.txt`, writes it to a temporary file next to `~/.local/bin/tern` and renames it over the old one, so the binary is never half-written. Your accounts, mail and settings live in the data folder and aren't touched. Then:

- **Running as the service** (`tern install`): systemd or launchd restarts Tern on the new build. An open page reconnects by itself, Settings shows the new build, and a *Reload* button picks up the new interface.
- **Running in the foreground** (`tern serve`): the new binary is installed, and Tern asks you to restart it.

If anything goes wrong (no network, a checksum that doesn't match, a folder Tern can't write to, a service manager that can't restart it), the old binary stays in place and keeps running, and Tern says what happened.

From a terminal, `tern update` does the same thing. `tern version` prints the build you're on. Running the install one-liner again still works too. A build from source (`bun src/cli/main.ts`) doesn't update itself; use `git pull`.

### Connect Google (once)

Tern talks to Gmail through *your own* Google OAuth client, so your mail only ever flows between Google, your machine and Claude.

1. Create a project at https://console.cloud.google.com/projectcreate.
2. Enable the Gmail API and the Google Calendar API. Without the Calendar API, mail still works and the calendar says it's off.
3. On the OAuth consent screen, choose **External**, add your Gmail addresses as test users, then **Publish app**. While an app is in *Testing*, Google expires its sign-ins every 7 days. Once it's published (unverified is fine for personal use), they don't expire. When you sign in you'll see an "unverified app" warning: click *Advanced → Go to Tern*.
4. Create an **OAuth client ID** of type **Web application** with the redirect URI `http://localhost:7420/oauth/callback`.
5. Run `tern setup google` (or open Settings in the app) and paste the client ID and secret.

After that, add each Gmail account from **Settings → Add Gmail account**.

**Tern on another machine (a home server, say):** keep the redirect URI on `localhost`. After you sign in, Google sends your browser to a localhost page that won't load. Copy that page's address and paste it under *Settings → "Google couldn't send you back here?"*. To skip that step, put Tern behind HTTPS and set `tern config publicUrl https://mail.example.com`, then use that URL in the redirect URI.

### Turn on AI

Install [Claude Code](https://claude.com/claude-code) on the same machine, then run `claude` once and sign in with your Claude account. Tern finds it on `PATH` and uses that login. Run `tern doctor` to check. Models are set in Settings: Haiku sorts mail, Sonnet writes.

When Claude or your endpoint rate-limits sorting, Tern stops asking until the time it was given (or waits longer each time, from a minute up to an hour, when none was given). New mail keeps syncing and is sorted once the limit lifts. A pause of an hour or more shows on the AI dot and in Settings › AI.

Next to each model, Settings › AI has a reasoning effort: Default, Low, Medium, High, Extra high or Max. Default sends none, so Claude Code picks the model's own default. Higher effort thinks longer, so answers are slower and use more of your Claude limits (or your endpoint's tokens). Sorting runs in the background on every new thread, so keep it on Default or Low. From the shell: `tern config ai.writeEffort high`, `tern config ai.classifyEffort low`; `""` sets either back to Default.

#### Your own AI endpoint

To use your own Anthropic-compatible endpoint and key instead of your Claude login, open *Settings → AI → Your own endpoint* and fill in:

- **Endpoint URL**, e.g. `https://llm.example.com` (Claude Code adds `/v1/messages`).
- **API key**. Tern encrypts it at rest, the same way as your Google client secret, and never sends it back to the browser or writes it to the log. Settings only show whether a key is set.
- **Send the key as** `x-api-key` (the default, like `ANTHROPIC_API_KEY`) or a `Bearer` token (like `ANTHROPIC_AUTH_TOKEN`).

The Sorting and Summaries & drafts models then become text fields, so you can type whatever names your endpoint uses. Every call still goes through Claude Code and the Agent SDK, which is why Claude Code has to be installed even with your own endpoint. *Use my Claude login instead* clears the endpoint and key. From the shell, use `tern config ai.baseUrl https://llm.example.com`, `tern config ai.apiKey <key>` and `tern config ai.keyHeader bearer`. The status dot and `tern doctor` both say which mode Tern is in.

With no endpoint set, Tern removes `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` and `ANTHROPIC_BASE_URL` from the environment Claude Code runs in, so a key or URL left over in the server's environment can't send your mail somewhere else or bill an API account.

## Use

| Command | |
|---|---|
| `tern status` | service state, URL, data dir |
| `tern update` | install the newest edge build and restart the service |
| `tern version` | the version and build (commit, date) you're on |
| `tern open` | open in the browser |
| `tern logs -f` | follow the log |
| `tern restart` / `stop` / `start` | |
| `tern password` | require a password, so a browser on another machine can sign in |
| `tern config personal true` | [trust fresh Tern sign-ins with Money](#personal-sign-in) on a private installation only |
| `tern config [key] [value]` | e.g. `tern config port 8080`, `tern config sync.initialDays 120` |
| `tern doctor` | check the service, Google and Claude |
| `tern money status` / `list` | check ledger ownership / list device codes and roles |
| `tern uninstall [--purge]` | remove the service; `--purge` refuses to remove Money data or its recovery files |

New mail shows up within about 10 seconds. Tern asks Gmail for changes every 10 seconds, and also as soon as you come back to the Tern tab. Each check costs a sliver of Gmail's quota. To check less often, run `tern config sync.intervalSec 60` and then `tern restart`. `tern config sync.intervalSec 10` puts it back to the default. While Gmail is rate-limiting Tern, checks wait until Gmail allows them again, and the account says it's catching up.

Tern counts what you clear in it each day: unread inbox mail you read, and mail you archive or trash. The Inbox opens on Unread, which lists only unread mail. A thread you open stays there until you move on, so reading through it empties the list. When nothing in your inbox is unread, it marks the moment with a new piece of art each day and keeps your days-at-zero streak. Press `v` (or click All in the list header) to see read Inbox mail too. Tern remembers the choice for each account.

The calendar (`g c`) syncs every account's Google calendars into the same database. That covers the ones subscribed by URL and the ones shared with you, each in its own Google color, and each can be switched on or off in the sidebar. Calendars you can only view (subscribed, shared to read, free/busy, holidays) carry a lock or feed icon and say why. Quick add only offers calendars you can write to. An account added before Tern had a calendar asks once, in the calendar, for access to it. Mail keeps working whether you allow it or not. Invites in the reader show the event, anything it overlaps across your accounts, and Yes / Maybe / No. The answer goes through Google Calendar, so the organizer hears of it.

Calendar keys: `←/→` weeks · `t` today · `w`/`a` week or agenda · `j/k` events · `c` new event (`⌘↵` adds it) · `y/m/n` answer the open event or invite.

Keyboard: `j/k` move · `enter` open · `e` archive · `#` trash · `s` star · `u` unread · `v` unread / all · `r` reply · `a` reply all · `f` forward · `c` compose · `⌘↵` send · `z` undo · `/` search · `g i` inbox · `g d` drafts · `⌘K` commands · `?` all shortcuts.

### Find time in a reply

Reply under the message, then choose **Find time** (`⌘;` on Mac, `Ctrl+;` elsewhere). On the computer the week takes the place of the mail list. On iPhone the time choices take the place of the keyboard. Your reply stays in view.

Check which calendars are included before choosing a time. Tern checks your calendars, not the recipient’s. It inserts editable text with the UTC offset at the cursor or replaces the selected words. It doesn’t book an event or send anything. To take the time back out, use Undo in the editor or tap **Undo** beside the time on iPhone.

<details>
<summary>See an inline reply on the web and iPhone Duo (example data)</summary>

![Thursday at 9:30 previewed beside the conversation and selected text](shots/reply-time.png)

![Folded Duo showing time choices and unfolded Duo with the inbox beside the reply](shots/duo-reply.png)

</details>

## Money and Find

**Find** (`⌘⇧F` on Mac, `Ctrl+Shift+F` elsewhere) searches local mail outside Spam and Trash, shown calendars from 30 days ago to a year ahead, and transactions in Money. It shows up to ten matches per group. `/` still searches mail. Pick a transaction to open that exact entry, or open **Money** (`g m`) for the ledger. An entry opens beside its list, as mail does, and has its own address, so Back, Forward and refresh work there too. What you search or type never goes into the address.

Nothing is written until you save. Go to Mail to check a receipt halfway through a memo, and the edit waits as you left it: the sidebar lists it under Money with its payee and date. If the entry changed in the meantime, Tern shows both versions instead of overwriting one. Unfinished edits live in memory only, so closing the tab, signing out or unlinking Money drops them. A saved edit goes to the same ledger as bank sync and finance assistants.

Money's settings (currency, connections, payees, rules, export) are in Tern's **Settings → Money**. Press `?` in Money for its keys.

Find matches the title shown in each Money result. For example, try **Income** for an imported deposit, or **Transfer** for a transfer. Notes, raw bank text and account names aren't searched here. For the ledger's usual search and filters, open **Money → Transactions**.

<details>
<summary>See Find and Money on the web and iPhone Duo (example data)</summary>

![Find over Money, showing two receipts in Mail and their matching transactions](shots/find.png)

![The same transaction in Find on the folded phone and in the editor on the unfolded phone](shots/duo-money.png)

</details>

### Start or bring your ledger

`tern update` updates the entire service, including Money. Reload the website. On a paired iPhone, open Tern while connected, let the signed update download, then close and reopen it. If the native version differs, update through TestFlight first.

- **Already using Florin?** Updating Tern does not move your data. Run `tern money status`, then follow the [offline adoption and rollback guide](docs/money-adoption.md). Back up both homes, stop Tern, stop and disable Florin, then use `tern money adopt` with the original home and port. Start only Tern. Existing approvals stay ledger-only. **Never delete `~/.florin` or your original custom data directory: it still contains the live Money data.** Keep the old service disabled and intact for rollback. Do not initialize a replacement ledger.
- **Starting from scratch?** A clean first launch initializes Money automatically. If you already set up Tern but never had a ledger, stop Tern, run `tern money init`, then start it again. For a custom existing ledger, set `FLORIN_HOME` before the first launch instead; see the guide above.

### Personal sign-in

On a personal installation, sign in to Tern at its protected address and open **Money**. The same sign-in covers settings, imports, exports, bank and broker connections, rules and assistant tokens. No second login or approval. A Money outage doesn't sign you out of Tern.

**Installation owner, once:** only if everyone who knows the Tern password should have full control of Money, enable `tern config personal true` on the server as part of setup or the update. Set a private password first with `tern password` if it's missing or was ever shared. Changing modes signs browsers out; it never upgrades an old cookie. Leave this off on shared installations. To go back, use `tern config personal false` before sharing the password. Phones keep their individual permissions in either direction; review them in **Settings → Phone**. Removing the password turns personal sign-in off.

Use the protected address for **sign-in itself** as well as for Money. For headless Tailscale Serve, keep the exact HTTPS host **and port** (for example `https://desktop.example.ts.net:7421`) in `publicUrl` if the service can't discover its own MagicDNS name. See [transport requirements](#if-money-is-unavailable). Neither a login over plain LAN HTTP nor a phone token can grant full access to another device.

<details>
<summary>Money settings after one Tern sign-in (example data)</summary>

![Money settings after one Tern sign-in](shots/personal-money-settings.png)

</details>

### Use Money on your iPhone

Tap **Money** beside Mail and Calendar. Choose a section from the list button, or use the sidebar on an unfolded Duo. Home opens on this month's spending and net worth, then what needs doing. In **Transactions**, tap an entry to read it and tap its category there to change it on the spot. Swipe left to edit or delete it, or press and hold and choose **Select** to pick several. Tap an account to see its transactions. Unfold to see the list and the selected entry together. An unsaved edit can wait: swipe it down, look in Mail or Calendar, then tap it at the bottom to carry on. It's kept only while Tern stays open.

<details>
<summary>Home, transactions and account history on iPhone Duo (example data)</summary>

![Money Home with this month's spending, net worth and items needing attention](shots/duo-money-home.jpg)

![Transactions beside the selected entry, and a brokerage account with its three-month history](shots/duo-money-register.png)

</details>

Money edits stay in memory until you save or discard them, so you can leave a half-typed note, look up the receipt with Find or in Mail, and come back to it. After you leave the app, Tern checks your access again before showing an unfinished edit. If it can’t verify the same access, it clears the draft.

In Tern on the computer running it, or in a browser already authorized to manage Money, open **Settings → Phone**. Use Tailscale or HTTPS on your iPhone.

- **New personal phone:** choose **Pair a phone** and scan the QR. On personal sign-in this includes full Money access, including settings. Otherwise Money pairing covers reading and editing the ledger only. Check the scope before scanning. For a phone that shouldn't see your ledger, choose **Mail and Calendar only** instead.
- **Already paired:** permissions stay as they were. To give your own older phone full access without pairing again, match its name and pairing date in **Settings → Phone** and choose **Allow full Money access** from a personal sign-in. On a shared installation, **Allow Money** grants ledger access only.

An ordinary remote browser without full Money access can still pair for Mail and Calendar, but can't grant Money. Phones can't manage pairings. Unlinking or revoking Money keeps it off for that phone until you explicitly allow it again. A finance assistant still needs a separate finance-only MCP token.

<details>
<summary>Personal phone permissions in Settings (example data)</summary>

![Phone settings before and after allowing full Money access](shots/phone-money.png)

</details>

### Shared installations and advanced access

Only shared installations need separate browser approval:

1. Open **Money** in the browser at your protected Tern address.
2. On the computer running Tern, run `tern money list`. Match the 12-character code on **your** screen. Pending codes expire after five minutes.
3. Use `tern money approve CODE Laptop` for a device you trust to **read and edit** the ledger. Use `tern money owner CODE Laptop` only for a trusted administrator: this also allows managing providers, assistant tokens, imports, exports, rules and settings. The label is optional. To promote a linked device use its existing code; revoke and approve again to reduce access.
4. Choose **Check again** in the browser. Reopen Money after a role change or restart. If a save was interrupted, check the entry before making another edit. See the [Money guide](money/README.md) for bank and brokerage setup, rules and finance assistants.

**To disconnect**, choose **Unlink Money** on that client, or run `tern money list` and `tern money revoke CODE` on the computer. Revocation works even with Tern stopped. Reloading won't restore a revoked session. On personal installations a fresh protected password sign-in grants full access again; change the password if someone else knows it. On shared installations, signing out or resetting the password requires new browser approval. To remove a phone completely, unpair it under **Settings → Phone** on the computer, even if you already forgot it on the phone.

### If Money is unavailable

- Mail and Calendar keep working when Money is offline. Check `tern money status`, home permissions and whether another process is using the finance port (default `127.0.0.1:4680`). Don't start another copy to get around a conflict.
- Use direct localhost, or the computer's Tailscale address or full MagicDNS name with `tailscale status` available to the Tern service. Plain HTTP over a LAN isn't supported for Money. For an HTTPS proxy, use `tern config publicUrl https://mail.example.com` with your actual address and `tern restart`. Forward to Tern on loopback only, preserve `Host`, set `X-Forwarded-Proto: https` and replace `X-Forwarded-For` with the client address. Use `tern password` for remote browsers. Don't log request bodies or cache API responses at the proxy.
- Tern serves the isolated Money interface from its binary. Find uses request bodies, not URLs or a stored search history. Only the Money query reaches the ledger. Existing finance MCP clients keep their URL and token: the same Tern process serves only `/mcp` and the bank callback on the finance port, never Mail, Calendar or Find. Keep that listener private or behind your protected HTTPS proxy.

## Reach Tern from your phone

Tern listens only on this computer by default. To reach it from your phone, put both on your own network. [Tailscale](https://tailscale.com) is the easy way: install it on the computer and the phone, and sign in to both with the same account. Then let Tern listen beyond localhost and restart it:

```sh
tern config host 0.0.0.0     # or just your Tailscale address, e.g. 100.101.102.103
tern restart
```

Open *Settings → Phone → Pair a phone* and scan the QR with the Tern app. Check what's included before scanning: [personal pairing includes Money](#use-money-on-your-iphone) when offered, and lists only Tailscale or HTTPS addresses. The QR holds the addresses and a one-time code that works for 10 minutes. The app trades it for its own token. Each paired phone is listed with when it was last seen, and the trash button unpairs it at once.

Anything that doesn't come from this computer needs a token (`Authorization: Bearer <token>`) or, if you've set one with `tern password`, the password. A request forwarded by a proxy on this computer, like `tern serve` behind `tailscale serve`, counts as remote too. A browser signed in with the password can pair a phone too: the QR then also lists the address that browser opened Tern at, after your public URL and Tailscale addresses,, so pairing works behind `tailscale serve` or by a LAN name. To have that address listed when you pair on the computer itself, set `tern config publicUrl https://<machine>.<tailnet>.ts.net`. Tern stores only a hash of each token and never logs them. Pairing allows five tries a minute, and five wrong codes kill the code on screen.

## iPhone

Tern has an iPhone app (`mobile/`, Expo), installed through TestFlight. It reads, searches, archives, stars, replies and sends across all your accounts, and updates live like the web app. Folded, an iPhone Duo shows one column. Unfolded, it shows the list beside the reader, and the open thread stays open when you fold or unfold it.

The calendar button in the bar opens the calendar: every calendar of every account, each in its colour, as an agenda or a day (folded) or a work week across both screens (unfolded), on the same dates either way. Tap an event for its details, answer Yes, Maybe or No there or on the invite in the email, add one with +, and show or hide calendars from the list button. An account whose calendar access isn't allowed yet says so; allow it in Calendar in Tern on the computer.

To connect it, [make Tern reachable from your phone](#reach-tern-from-your-phone), then scan the code from *Settings → Phone → Pair a phone* with the app, or paste its link. The app keeps its token in the iPhone's Keychain. *Unpair* in the app's Settings forgets the token on the phone; to revoke it, remove the phone in Tern's Settings on the computer.

### Widgets

Open the updated TestFlight app once after pairing. Edit your Home Screen or customize your Lock Screen, choose **Add Widgets**, then search for **Tern**. Tap Next Up for the event, Today for the day, or the unread count for your inbox. Next Up hides event names on the Lock Screen by default.

The widgets work from the last calendar and inbox data the app saw. They can advance through the saved schedule without a connection, but they don't contact your server. Open Tern to refresh; iOS decides when to redraw a widget. The phone shares visible event titles, times and colors and an unread count with the extension, not message content, Money data or your pairing token. Unpairing clears this local copy.

### How the app updates

Most changes reach the phone without TestFlight. The app takes its JavaScript from the Tern it's paired with, as an over-the-air update ([expo-updates](https://docs.expo.dev/versions/latest/sdk/updates/), no EAS): each Tern release carries the app code of its own commit, signed in CI, so the phone runs the code that matches the server it talks to. The app asks on launch without waiting, downloads in the background, and starts the new code on the next launch. It also looks when it comes back after an hour away.

- **Signed.** The release workflow signs each update with the `TERN_UPDATES_KEY` secret; the app ships its certificate (`mobile/updates/certificate.pem`) and refuses anything unsigned, signed by another key, or changed after signing. Tern itself refuses to serve an update that doesn't verify. Only paired phones can fetch one, with a key derived from their pairing (its hash, so the pairing's token stays in the Keychain and out of backups). Pairing again, by any address, keeps the update the phone has. A new certificate changes the fingerprint (below), so it always ships in a TestFlight build.
- **Only for matching native code.** The app's runtime version is a fingerprint of its native code: native modules, the app config, and the app's own config plugins in `mobile/plugins/` (keep them there, not inline in `app.config.ts`, where the fingerprint can't see a change; a test checks). Tern offers an update only to a phone built with the same fingerprint; any other phone keeps its built-in code.
- **Never stuck.** A download that fails or doesn't match its hashes is dropped. An update that crashes before its first screen is rolled back to the last good update, or the built-in code, and never tried again (expo-updates is patched for this in `mobile/patches/`; a test checks an upgrade keeps the patch). Launch never waits for Tern: offline or slow, the app starts on the code it has. The built-in code and each update are dated by their last commit, and the phone runs the newest of the two, so a new TestFlight build is never replaced by older code.
- **Versions told apart.** If the phone's code and Tern's API don't match (Tern on the computer is older, or the phone hasn't restarted onto Tern's newer code yet), the app says what to do and carries on.

A TestFlight build is needed only for native changes. On each push to `main` that touches `mobile/`, `.github/workflows/ios.yml` compares the app's fingerprint with the last TestFlight build's, kept in the `testflight` tag's message (`git show testflight`). It builds on GitHub's macOS runner, signs with the App Store Connect API key and uploads to TestFlight only when:

- the fingerprint differs, or there's no readable record of the last build;
- the last build is 60 days old or more (a daily run checks, ahead of TestFlight's 90-day expiry, and keeps its own schedule on, which GitHub turns off after 60 quiet days);
- or you run the workflow by hand with *force* ticked.

The app and its WidgetKit extension (`dev.wynn.tern` and `dev.wynn.tern.widgets`) must both be provisioned for App Group `group.dev.wynn.tern.widgets`. If automatic signing can't provision it, the Apple Developer team owner must register the group and assign it to both IDs before retrying. The archive uses temporary identity-free signatures to carry those entitlements into Xcode's automatic App Store signing and upload. Changes to `mobile/widgets/` are native, just like changes to `mobile/modules/`.

The workflow needs five repository secrets: `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8` (the `.p8` file's text), `APPLE_TEAM_ID`, and, for the update's signature in `release.yml`, `TERN_UPDATES_KEY` (the update signing key's PEM text). Without it, releases carry no app update and phones keep the code they have. To work on the app:

```sh
cd mobile && bun install
bun test && bun run typecheck
bunx expo run:ios      # needs a Mac with Xcode 27; try it on the iPhone Duo simulator, folded and unfolded
```

## Develop

`bun run build` bundles the Money UI, migrations and engine in `dist/tern`. No separate repository, runtime download or service is required. The demo excludes Money. Before installing, importing modules, testing or building, point `HOME`, `TERN_HOME`, `FLORIN_HOME`, `XDG_CONFIG_HOME` and `XDG_DATA_HOME` at private disposable paths. Keep the two data directories separate. Use only a synthetic ledger; an explicit `FLORIN_HOME` selects the adoption path, not empty initialization. For an adopted test ledger, run `TERN_MONEY_NO_JOBS=1 FLORIN_PORT=14680 dist/tern serve --port 7420` with free ports. Use the same environment for CLI commands. See [Money attribution](money/README.md#source) and `/THIRD_PARTY_NOTICES.txt` in the packaged app.

```sh
bun run demo           # server with three fake accounts on :7420, no Google needed
bun run dev:web        # Vite on :5173, proxies /api to :7420
bun test
bun run typecheck
```

For iPhone performance checks, run `bun run build:money` first so earlier phones get the full embedded UI. Then start `./scripts/run-mobile-perf-fixture.sh`. It creates a private temporary home with synthetic mail, events and a ledger, and serves it on loopback only. The simulator can use port `17420` directly or `17421` with 60 ms round-trip latency, 10 ms jitter and 25 Mbps simulated bandwidth. The printed pairing endpoint issues one-time links for this fixture only. On the proxy port, `POST /__perf/reset` resets counters and `GET /__perf/stats` reports calls and bytes by route. Mail actions change only the temporary database. Stop with Ctrl-C to remove the fixture.

To test `install.sh` or the updater without a release, build a binary, serve it with its checksums and `build.json`, and point the script (or a running Tern, through the same variable) at that server:

```sh
bun run build:web && bun run build:embed
bun scripts/compile.ts --target bun-linux-x64 --outfile dist/release/tern-linux-x64
printf '{"sha":"%s","time":"%s"}\n' "$(git rev-parse HEAD)" "$(date -u +%FT%TZ)" > dist/release/build.json
(cd dist/release && sha256sum tern-* > checksums.txt && python3 -m http.server 8765) &
TERN_DOWNLOAD_URL=http://127.0.0.1:8765 sh install.sh
TERN_DOWNLOAD_URL=http://127.0.0.1:8765 ~/.local/bin/tern update
```

See [docs/DESIGN.md](docs/DESIGN.md) for the architecture.
