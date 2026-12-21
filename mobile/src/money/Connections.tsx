import * as Clipboard from "expo-clipboard";
import { useEffect, useState } from "react";
import type { AccountMapping, Bank, BankLink, EnableBankingStatus, SyncResult } from "../../../money/src/shared/enablebanking";
import type { IbkrStatus } from "../../../money/src/shared/ibkr";
import type { Job } from "../../../money/src/shared/jobs";
import type { CreatedMcpToken, McpTokenList } from "../../../money/src/shared/mcp";
import type { SnapTradeAccount, SnapTradeStatus } from "../../../money/src/shared/snaptrade";
import type { Account } from "../../../money/src/shared/types";
import { confirm, Picker, useAction } from "./Controls";
import { pickText } from "./Import";
import { formatDayTime } from "./insights/format";
import { Amount, Button, Field, Group, IconButton, Load, Page, Row, Sheet, useMoney, useRead } from "./native";

const banking = "/connections/enable-banking";
const ibkr = "/connections/ibkr";
const snap = "/connections/snaptrade";
const connections = "/settings?section=connections";
const date = (iso?: string | null) => iso ? formatDayTime(iso) : "Not yet";
const clean = (text: string) => text.replace(/ · /g, ", ");
const synced = (result: SyncResult) => result.error ?? `${result.added} added, ${result.updated} updated, ${result.matched} matched, ${result.removed} pending removed`;

export function Connections() {
  const { path, go } = useMoney();
  switch (path.split("#")[1]) {
    case "enable-banking": return <Banking />;
    case "ibkr": return <Brokers interactive />;
    case "snaptrade": return <Brokers />;
    case "mcp": return <Assistants />;
    case "sync": return <Sync />;
  }
  return <ConnectionList />;
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const brokerState = (status?: IbkrStatus | SnapTradeStatus) => !status ? undefined : status.lastError ? "Needs attention" :
  status.accounts.length ? count(status.accounts.length, "account") : status.configured || ("keys" in status ? status.keys.set : status.token.set) ? "Set up, no accounts yet" : "Not set up";

/** Each way in, with where it stands at a glance. */
function ConnectionList() {
  const { go } = useMoney();
  const bank = useRead<EnableBankingStatus>(banking);
  const links = useRead<BankLink[]>(`${banking}/links`);
  const interactive = useRead<IbkrStatus>(ibkr);
  const trade = useRead<SnapTradeStatus>(snap);
  const banks = !bank.data ? undefined : links.data?.length ? count(links.data.length, "bank") : bank.data.application ? "Ready to link a bank" : "Not set up";
  return <Page title="Connections">
    <Group title="Banks and brokers">
      <Row title="Enable Banking" subtitle={banks} icon="building.columns" onPress={() => go(`${connections}#enable-banking`)} />
      <Row title="Interactive Brokers" subtitle={brokerState(interactive.data)} icon="chart.line.uptrend.xyaxis" onPress={() => go(`${connections}#ibkr`)} />
      <Row title="SnapTrade" subtitle={brokerState(trade.data)} icon="chart.bar" onPress={() => go(`${connections}#snaptrade`)} />
    </Group>
    <Group>
      <Row title="Sync Activity" icon="arrow.triangle.2.circlepath" onPress={() => go(`${connections}#sync`)} />
      <Row title="Assistants" icon="bubble.left.and.bubble.right" onPress={() => go(`${connections}#mcp`)} />
    </Group>
  </Page>;
}

export function AccountConnection({ account }: { account: Account }) {
  const { go } = useMoney();
  const provider = account.provider;
  const links = useRead<BankLink[]>(provider === "enablebanking" ? `${banking}/links` : null);
  const broker = useRead<IbkrStatus | SnapTradeStatus>(provider === "ibkr" ? ibkr : provider === "snaptrade" ? snap : null);
  if (!provider) return <Group plain><Row icon={account.type === "investment" ? "link" : "building.columns"} title={account.type === "investment" ? "Link a Brokerage" : "Connect a Bank"}
    onPress={() => go(`${connections}#${account.type === "investment" ? "snaptrade" : "enable-banking"}`)} /></Group>;
  if (provider === "enablebanking") {
    const link = links.data?.find(item => item.accounts.some(bank => bank.accountId === account.id));
    return link ? <LinkedBank link={link} /> : <Group plain><Row icon="building.columns" title="Enable Banking" onPress={() => go(`${connections}#enable-banking`)} /></Group>;
  }
  const remote = broker.data?.accounts.find(item => item.id === account.id);
  const error = remote && "lastError" in remote ? remote.lastError : broker.data?.lastError;
  return <Group plain title="Connection" footer={error ?? undefined}>
    <Row title={provider === "ibkr" ? "Interactive Brokers" : "SnapTrade"} subtitle={remote?.asOf ? `Valued ${remote.asOf}` : "Waiting for a valuation"} onPress={() => go(`${connections}#${provider}`)} />
    {broker.data && <BrokerSync status={broker.data} />}
  </Group>;
}

function Copy({ label, value }: { label: string; value: string }) {
  const [copied, set] = useState(false);
  const { run } = useAction();
  return <Row title={label} subtitle={value}>
    <IconButton title={`Copy ${label}`} icon={copied ? "checkmark" : "doc.on.doc"} onPress={() => run(async () => { await Clipboard.setStringAsync(value); set(true); })} />
  </Row>;
}

function Assistants() {
  const { api, notify } = useMoney();
  const query = useRead<McpTokenList>("/mcp-tokens");
  const [name, enter] = useState("");
  const [adding, add] = useState(false);
  const [created, show] = useState<CreatedMcpToken>();
  const { run } = useAction();
  const url = query.data?.url;
  const close = () => { show(undefined); add(false); enter(""); };
  return <Page title="Assistants" bar={["space", { key: "add", label: "New Token", icon: "plus", onPress: () => add(true) }]}>
    {url && <Group footer="Assistants can read and change Money, not Mail or Calendar."><Copy label="MCP endpoint" value={url} /></Group>}
    {!query.data ? <Load error={query.error} retry={query.refetch} /> : <Group title="Access tokens">
      {query.data.items.map(item => <Row key={item.id} title={item.name} subtitle={item.lastUsedAt ? `Last used ${date(item.lastUsedAt)}` : "Not used yet"}>
        <IconButton title={`Revoke ${item.name}`} icon="minus.circle" onPress={() => confirm(`Revoke ${item.name}?`, "This token will stop working immediately.", "Revoke", () => run(async () => {
          await api(`/mcp-tokens/${item.id}`, { method: "DELETE" }); notify("Token revoked");
        }))} />
      </Row>)}
      {!query.data.items.length && <Button title="Create Access Token" onPress={() => add(true)} />}
    </Group>}
    {adding && <Sheet title={created ? "Access Token" : "New Token"} dirty={!created && !!name} onClose={close} disabled={!name.trim()} saveLabel="Create"
      onSave={created ? undefined : async () => show(await api<CreatedMcpToken>("/mcp-tokens", { method: "POST", body: { name: name.trim() } }))}>
      {created ? <Group footer="Copy this now. You can’t see the token again.">
        <Copy label={created.name} value={created.token} />
        {url && <Copy label="Configuration" value={JSON.stringify({ mcpServers: { money: { type: "http", url, headers: { Authorization: `Bearer ${created.token}` } } } }, null, 2)} />}
      </Group> : <Group><Field label="Name" autoFocus placeholder="Assistant name" value={name} onChangeText={enter} /></Group>}
    </Sheet>}
  </Page>;
}

function Sync() {
  const jobs = useRead<Job[]>("/jobs");
  const { api } = useMoney();
  const { busy, run } = useAction();
  const names: Record<string, string> = { ecb: "Exchange rates", ibkr: "Interactive Brokers", snaptrade: "SnapTrade", "enable-banking": "Enable Banking" };
  return <Page title="Sync Activity">{!jobs.data ? <Load error={jobs.error} retry={jobs.refetch} /> : jobs.data.map(job =>
    <Group key={job.name} title={names[job.name]} footer={job.lastError ?? undefined}>
      <Row title="Last run" value={date(job.lastStartedAt)} />
      <Row title="Next run" value={date(job.nextDueAt)} />
      <Button title={job.running ? "Running…" : "Run Now"} disabled={busy || job.running} onPress={() => run(async () => { await api(`/jobs/${job.name}/run`, { method: "POST" }); })} />
    </Group>)}</Page>;
}

function Banking() {
  const { api, path, followBank, notify } = useMoney();
  const query = useRead<EnableBankingStatus>(banking);
  const [keys, edit] = useState(false);
  const [country, select] = useState("");
  const [names] = useState(() => Intl.DisplayNames && new Intl.DisplayNames("en", { type: "region" }));
  const [bank, choose] = useState("");
  const banks = useRead<Bank[]>(country ? `${banking}/banks?country=${country}` : null);
  const { run, busy } = useAction();
  const status = query.data;
  if (!status) return <Load error={query.error} retry={query.refetch} />;
  const app = status.application;
  const start = () => run(async () => {
    const answer = await api<{ url: string; flow: string }>(`${banking}/links`, { method: "POST", body: { country, bank } });
    await followBank(answer);
  });
  const mapping = Number(new URLSearchParams(path.split("#")[0].split("?")[1]).get("map"));
  return <Page title="Banks">
    {status.links.map(link => <LinkedBank key={link.id} link={link} status={status} map={mapping === link.id} />)}
    {status.links.length > 1 && <Button disabled={busy} title="Sync All Banks" onPress={() => run(async () => notify(synced(await api<SyncResult>(`${banking}/sync`, { method: "POST" }))))} />}
    {app?.active && app.redirectRegistered && <Group title="Connect a bank" footer={banks.data && !banks.data.length ? "No banks available in this country." : undefined}>
      <Picker title="Country" value={country} choices={app.countries.map(id => ({ id, name: names?.of(id) ?? id })).sort((first, second) => first.name.localeCompare(second.name))} set={value => { select(value); choose(""); }} />
      {country && (banks.data ? <Picker title="Bank" value={bank} choices={banks.data.map(item => ({ id: item.name, name: item.name, detail: `${item.maxAccessDays} days of access` }))} set={choose} /> : <Load error={banks.error} retry={banks.refetch} />)}
      {!!bank && <Button title="Continue to Bank" onPress={start} disabled={busy} />}
    </Group>}
    <Group title="Enable Banking" footer={status.applicationError || (app && !app.active ? "Activate the application at Enable Banking." : !app?.redirectRegistered ? "Register the redirect URL with Enable Banking before connecting a bank." : undefined)}>
      <Row title={app?.name || "Application keys"} value={app?.environment} onPress={() => edit(true)} />
      <Copy label="Redirect URL" value={status.redirectUrl} />
      <Picker title="Sync every" value={status.syncHours} choices={[6, 12, 24].map(id => ({ id, name: `${id} hours` }))} set={hours => run(async () => {
        await api(`${banking}/interval`, { method: "PUT", body: { hours } });
      })} />
    </Group>
    {keys && <BankKeys status={status} close={() => edit(false)} />}
  </Page>;
}

function BankKeys({ status, close }: { status: EnableBankingStatus; close(): void }) {
  const { api } = useMoney();
  const [appId, setId] = useState("");
  const [privateKey, setKey] = useState("");
  const { run } = useAction();
  return <Sheet title="Enable Banking" onClose={close} dirty={!!appId || !!privateKey}
    disabled={(!appId && !status.appId.set) || (!privateKey && !status.privateKey.set) || (!appId && !privateKey)}
    onSave={async () => {
      await api(`${banking}/credentials`, { method: "PUT", body: { appId: appId.trim() || undefined, privateKey: privateKey.trim() || undefined } }); close();
    }}>
    <Group footer="Leave a field blank to keep its saved value.">
      <Field label="Application ID" value={appId} onChangeText={setId} autoCapitalize="none" autoCorrect={false} placeholder={status.appId.set ? "Saved" : "Required"} />
      <Field label="Private key" value={privateKey} onChangeText={setKey} autoCapitalize="none" autoCorrect={false} secureTextEntry placeholder={status.privateKey.set ? "Saved" : "PEM"} />
      <Button title="Choose PEM File" onPress={() => run(async () => { const [file] = await pickText(); if (file) setKey(file.text); })} />
    </Group>
  </Sheet>;
}

function LinkedBank({ link, status, map }: { link: BankLink; status?: EnableBankingStatus; map?: boolean }) {
  const { api, followBank, notify, go } = useMoney();
  const { run, busy } = useAction();
  const [mapping, show] = useState(map);
  const path = `${banking}/links/${link.id}`;
  const recorded = link.accounts.filter(item => item.accountId);
  const waiting = recorded.length < link.accounts.length;
  const ended = link.state === "expired" || link.state === "revoked";
  return <Group title={link.bank} footer={link.lastError ?? undefined}>
    <Row title={ended ? "Access ended" : `Access until ${date(link.validUntil)}`} subtitle={recorded.length ? `Last sync: ${date(link.lastSyncAt)}` : "No accounts linked"} />
    {recorded.map(item => <Row key={item.id} title={item.accountName ?? item.name} subtitle={item.identifier} onPress={() => go(`/accounts/${item.accountId}`)}>
      {item.bankBalance != null && <Amount amount={item.bankBalance} currency={item.currency} />}
    </Row>)}
    {status && waiting && !ended && <Button title="Link Accounts" onPress={() => show(true)} />}
    {!ended && !!recorded.length && <Button title={link.syncing ? "Syncing…" : "Sync Now"} disabled={busy || link.syncing} onPress={() => run(async () => notify(synced(await api<SyncResult>(`${path}/sync`, { method: "POST" }))))} />}
    <Button title="Renew Access" disabled={busy} onPress={() => run(async () => followBank(await api(`${path}/renew`, { method: "POST", body: { returnTo: "/" } })))} />
    {status ? <Button title="Disconnect" destructive disabled={busy} onPress={() => confirm(`Disconnect ${link.bank}?`, "Recorded accounts and transactions stay in Money.", "Disconnect", () => run(async () => { await api(path, { method: "DELETE" }); }))} /> :
      <Row title="Manage Bank" onPress={() => go(`${connections}#enable-banking`)} />}
    {mapping && status && waiting && <MapBank status={status} link={link} close={() => show(false)} />}
  </Group>;
}

function MapBank({ link, status, close }: { link: BankLink; status: EnableBankingStatus; close(): void }) {
  const { api, notify } = useMoney();
  const accounts = useRead<Account[]>("/accounts");
  const [selected, set] = useState<Record<number, AccountMapping["accountId"]>>({});
  const taken = new Set(status.links.flatMap(item => item.accounts.map(bank => bank.accountId)));
  const items = link.accounts.filter(bank => !bank.accountId).map(bank => {
    const options = accounts.data?.filter(item => !item.closed && item.currency === bank.currency && (!item.provider || item.provider === "enablebanking") && (!taken.has(item.id) || item.id === bank.suggestedAccountId)) ?? [];
    const suggested = options.find(item => item.id === bank.suggestedAccountId);
    const accountId = Object.hasOwn(selected, bank.id) ? selected[bank.id] : suggested?.id ?? (bank.currency ? "new" : null);
    return { bank, options, accountId };
  });
  const ids = items.map(item => item.accountId).filter(id => typeof id === "number");
  const duplicates = new Set(ids).size < ids.length;
  return <Sheet title="Link Accounts" onClose={close} dirty={!!Object.keys(selected).length} disabled={!accounts.data || duplicates} onSave={async () => {
    const mappings = items.map(({ bank, accountId }) => ({ bankAccountId: bank.id, accountId }));
    const result = await api<SyncResult>(`${banking}/links/${link.id}/accounts`, { method: "POST", body: { accounts: mappings } });
    close(); notify(synced(result));
  }}>
    {!accounts.data ? <Load error={accounts.error} retry={accounts.refetch} /> : <Group footer={duplicates ? "Choose a different account for each bank account." : undefined}>
      {items.map(({ bank, options, accountId }) => <Picker key={bank.id} title={`${bank.name} ${bank.identifier}`} value={accountId}
        choices={[{ id: null, name: "Skip" }, { id: "new" as const, name: `New ${bank.currency} account` }, ...options]}
        set={value => set({ ...selected, [bank.id]: value })} />)}
    </Group>}
  </Sheet>;
}

function Brokers({ interactive }: { interactive?: boolean }) {
  const { go, api } = useMoney();
  const path = interactive ? ibkr : snap;
  const title = interactive ? "Interactive Brokers" : "SnapTrade";
  const query = useRead<IbkrStatus | SnapTradeStatus>(path);
  const [dialog, show] = useState<"keys" | "link">();
  const { run, busy } = useAction();
  const status = query.data;
  if (!status) return <Load error={query.error} retry={query.refetch} />;
  const flex = "token" in status;
  const linked = flex ? status.token.set : status.keys.set;
  const disconnect = (route: string, label: string) => confirm(`Disconnect ${label}?`, "Your recorded accounts and transactions stay in Money.", "Disconnect", () => run(async () => {
    await api(route, { method: "DELETE" });
  }));
  return <Page title={title}>
    {(!!status.accounts.length || !!status.lastError || (flex && linked)) && <Group title="Accounts" footer={status.lastError ?? undefined}>
      {status.accounts.map(item => <Row key={item.id} title={clean(item.name)} onPress={() => go(`/accounts/${item.id}`)}
        subtitle={("lastError" in item && item.lastError) || (item.asOf ? `Valued ${item.asOf}` : "Waiting for a valuation")}>
        {item.value != null && <Amount amount={item.value} currency={item.currency} />}
      </Row>)}
      {(flex || !!status.accounts.length) && <BrokerSync status={status} />}
    </Group>}
    <Group footer={flex && status.missingSections.length ? `Add to the Flex query: ${status.missingSections.join(", ")}` : undefined}>
      {!flex && status.keys.set && <Button title="Link Another Account" icon="plus" onPress={() => show("link")} />}
      <Row title={flex ? linked ? "Update Flex Credentials" : "Connect Interactive Brokers" : linked ? "Update API Keys" : "Connect SnapTrade"} onPress={() => show("keys")} />
      {linked && <Button title="Disconnect" destructive disabled={busy} onPress={() => disconnect(path, title)} />}
    </Group>
    {!flex && !!status.accounts.length && <Group title="Individual connections">
      {status.accounts.map(item => <Button key={item.id} destructive title={`Disconnect ${clean(item.name)}`} disabled={busy}
        onPress={() => disconnect(`${snap}/accounts/${item.id}`, clean(item.name))} />)}
    </Group>}
    {dialog && (flex ? <Flex status={status} close={() => show(undefined)} /> : <SnapTrade status={status} saved={dialog === "link"} close={() => show(undefined)} />)}
  </Page>;
}

function BrokerSync({ status }: { status: IbkrStatus | SnapTradeStatus }) {
  const { api, notify } = useMoney();
  const { run, busy } = useAction();
  const flex = "token" in status;
  const until = flex ? status.nextPullAllowedAt : null;
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    if (!until || Date.parse(until) <= Date.now()) return;
    const timer = setTimeout(() => tick(Date.now()), Date.parse(until) - Date.now() + 100);
    return () => clearTimeout(timer);
  }, [until]);
  if (until && Date.parse(until) > now) return <Row title="Next pull available" value={date(until)} />;
  return <Button title={busy || status.running ? "Syncing…" : flex ? "Pull Report" : "Sync SnapTrade Accounts"} disabled={busy || status.running} onPress={() => run(async () => {
    const result = await api<IbkrStatus | SnapTradeStatus>(flex ? `${ibkr}/pull` : `${snap}/sync`, { method: "POST" });
    const errors = result.accounts.filter(item => "lastError" in item && item.lastError);
    notify(result.lastError || (errors.length ? "Check the account sync errors" : result.accounts.some(item => item.value != null && item.asOf) ? "Check the latest account values" : "Still waiting for a valuation"));
  })} />;
}

function Flex({ status, close }: { status: IbkrStatus; close(): void }) {
  const { api } = useMoney();
  const [token, setToken] = useState("");
  const [queryId, setId] = useState(status.queryId ?? "");
  return <Sheet title="IBKR Flex" onClose={close} dirty={!!token || queryId !== (status.queryId ?? "")}
    disabled={!queryId.trim() || (!token.trim() && !status.token.set)} onSave={async () => {
      await api(ibkr, { method: "PUT", body: { token: token.trim() || undefined, queryId: queryId.trim() } }); close();
    }}>
    <Group footer="Use the Activity Flex Query ID and Flex Web Service token. Tern checks them by pulling your report.">
      <Field label="Query ID" value={queryId} keyboardType="number-pad" onChangeText={setId} />
      <Field label="Token" secureTextEntry autoCapitalize="none" autoCorrect={false} value={token} placeholder={status.token.set ? "Saved" : "Required"} onChangeText={setToken} />
    </Group>
    <Group title="Include in your report">{["Account Information", "Net Asset Value (NAV) in Base", "Cash Report", "Open Positions", "Trades", "Cash Transactions"].map(name => <Row title={name} key={name} />)}</Group>
  </Sheet>;
}

function SnapTrade({ status, saved, close }: { status: SnapTradeStatus; saved: boolean; close(): void }) {
  const { api } = useMoney();
  const accounts = useRead<Account[]>("/accounts");
  const [clientId, setClient] = useState("");
  const [consumerKey, setKey] = useState("");
  const [available, show] = useState<SnapTradeAccount[]>();
  const [external, choose] = useState("");
  const [target, set] = useState<number | null>(null);
  const remote = available?.find(item => item.id === external);
  const keys = saved ? {} : { clientId: clientId.trim(), consumerKey: consumerKey.trim() };
  const update = status.keys.set && !saved;
  const save = async () => {
    if (update) await api(snap, { method: "PATCH", body: keys });
    else if (!available) {
      const list = await api<SnapTradeAccount[]>(`${snap}/accounts`, { method: "POST", body: keys });
      const eligible = list.filter(item => !status.accounts.some(other => other.externalId === item.id));
      show(eligible); choose(eligible[0]?.id ?? ""); return;
    } else await api(snap, { method: "PUT", body: { ...keys, snaptradeAccountId: external, accountId: target } });
    close();
  };
  return <Sheet title="SnapTrade" onClose={close} dirty={!!clientId || !!consumerKey || !!remote} onSave={save} saveLabel={update ? "Save" : available ? "Link" : "Continue"}
    disabled={(!saved && (!clientId.trim() || !consumerKey.trim())) || (!!available && !external)}>
    {!available && <Group footer="Link your broker in SnapTrade first. Use the Personal API keys from its dashboard.">
      {saved ? <Row title="Use saved API keys" /> : <Field label="Client ID" autoCapitalize="none" autoCorrect={false} value={clientId} onChangeText={setClient} />}
      {!saved && <Field label="Consumer key" secureTextEntry autoCapitalize="none" autoCorrect={false} value={consumerKey} onChangeText={setKey} />}
    </Group>}
    {available && (remote ? <Group>
      <Picker title="Brokerage" value={external} choices={available.map(item => ({ ...item, name: clean(item.name) }))} set={value => { choose(value); set(null); }} />
      <Picker title="In Money" value={target} choices={[{ id: null, name: "New Account" }, ...accounts.data?.filter(item => item.type === "investment" && !item.closed && !item.provider && (!remote.currency || item.currency === remote.currency)) ?? []]} set={set} />
    </Group> : <Group>
      <Row title="No unlinked accounts" subtitle="Connect a broker in SnapTrade, then try again." />
      <Button title="Try Again" onPress={() => show(undefined)} />
    </Group>)}
  </Sheet>;
}
