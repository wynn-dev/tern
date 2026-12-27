import { SymbolView } from "expo-symbols";
import { useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { C } from "@/components/theme";
import type { FxStatus } from "../../../money/src/shared/jobs";
import type { SetupStatus } from "../../../money/src/shared/setup";
import type { Account, ApplyRulesResult, Payee, Rule, RuleInput, RuleTest } from "../../../money/src/shared/types";
import { currencies } from "./Accounts";
import { Connections } from "./Connections";
import { confirm, Picker, Search, useAction } from "./Controls";
import { useCategories } from "./category";
import { usePayees } from "./Entry";
import { EntryMark, Hero, Item, Note, TextAction, tone, type } from "./design";
import { transactionDay } from "./format";
import { Button, Field, Group, Load, Page, Row, Sheet, useBar, useMoney, usePull, useRead } from "./native";
import { location } from "./sections";

const regions: Record<string, string> = {
  "en-GB": "United Kingdom", "en-US": "United States", "en-IE": "Ireland", "en-AU": "Australia", "en-CA": "Canada",
  "de-DE": "Germany", "de-AT": "Austria", "de-CH": "Switzerland (German)", "fr-FR": "France", "fr-BE": "Belgium (French)",
  "fr-CH": "Switzerland (French)", "nl-NL": "Netherlands", "nl-BE": "Belgium (Dutch)", "es-ES": "Spain", "it-IT": "Italy",
  "pt-PT": "Portugal", "pt-BR": "Brazil", "sv-SE": "Sweden", "da-DK": "Denmark", "nb-NO": "Norway", "fi-FI": "Finland",
  "pl-PL": "Poland", "cs-CZ": "Czechia", "hu-HU": "Hungary", "ro-RO": "Romania", "el-GR": "Greece", "ja-JP": "Japan",
};
const zoneName = (zone: string) => zone.split("/").at(-1)!.replaceAll("_", " ");

export function Preferences() {
  const { path, owner, settings, go, share, unlink } = useMoney();
  const [editing, show] = useState<"format" | "starter" | "rates">();
  const page = location(path).page;
  const setup = useRead<SetupStatus>(owner && page === "/settings?section=general" ? "/setup" : null);
  if (page === "/settings?section=payees") return <Payees />;
  if (page === "/settings?section=rules") return <Rules />;
  if (page === "/settings?section=connections" && owner) return <Connections />;
  const close = () => show(undefined);
  return <Page title="Settings">
    <Group>
      {owner && <Row title="Connections" icon="link" onPress={() => go("/settings?section=connections")} />}
      <Row title="Payees" icon="person.2" onPress={() => go("/settings?section=payees")} />
      <Row title="Rules" icon="wand.and.stars" onPress={() => go("/settings?section=rules")} />
    </Group>
    <Group title="Money and time" footer={!owner ? "Manage connections, preferences and exports on your computer." : undefined}>
      <Row title="Budget currency" value={settings.currency} onPress={owner ? () => show("format") : undefined} />
      {owner && <Row title="Exchange rates" onPress={() => show("rates")} />}
      <Row title="Region" value={regions[settings.locale || "en-GB"] ?? settings.locale} onPress={owner ? () => show("format") : undefined} />
      <Row title="Time zone" value={zoneName(settings.timeZone || settings.effectiveTimeZone || "Automatic")} onPress={owner ? () => show("format") : undefined} />
      {owner && <Row title="Bank and assistant address" subtitle={settings.publicUrl || "Automatic"} onPress={() => show("format")} />}
    </Group>
    {owner && setup.data && (setup.data.categoriesReplaceable || !setup.data.accounts || !setup.data.mcpTokens) && <Group title="Setup">
      {!setup.data.accounts && <Row title="Add Account" onPress={() => go("/accounts?add=choose")} />}
      {setup.data.categoriesReplaceable && <Row title="Starter Categories" onPress={() => show("starter")} />}
      {!setup.data.mcpTokens && <Row title="Connect an Assistant" onPress={() => go("/settings?section=connections#mcp")} />}
    </Group>}
    {setup.error && <Load error={setup.error} retry={setup.refetch} />}
    {owner && <Group title="Export">
      <Row title="Transactions" value="CSV" icon="square.and.arrow.up" onPress={() => share("transactions")} />
      <Row title="Entire Ledger" value="SQLite" icon="square.and.arrow.up" onPress={() => share("database")} />
    </Group>}
    <Group title="This iPhone" footer="Mail and Calendar stay paired."><Button title="Unlink Money" destructive onPress={unlink} /></Group>
    {editing === "format" && <Format fixed={setup.data?.currencyFixed !== false} close={close} />}
    {editing === "starter" && <Starter close={close} />}
    {editing === "rates" && <Rates close={close} />}
  </Page>;
}

function Format({ fixed, close }: { fixed: boolean; close(): void }) {
  const { settings, api } = useMoney();
  const [currency, setCurrency] = useState(settings.currency);
  const [locale, setLocale] = useState(settings.locale);
  const [timeZone, zone] = useState(settings.timeZone);
  const [zones] = useState(() => Intl.supportedValuesOf?.("timeZone")?.map(id => ({ id, name: zoneName(id), detail: id })));
  const [choices] = useState(() => Object.entries(regions).map(([id, name]) => ({ id, name, detail: new Intl.NumberFormat(id).format(12345.67) })));
  const [publicUrl, address] = useState(settings.publicUrl);
  const body = { currency, locale, timeZone, publicUrl };
  const patch = Object.fromEntries(Object.entries(body).filter(([key, value]) => settings[key as keyof typeof body] !== value));
  return <Sheet title="Money and Time" onClose={close} dirty={!!Object.keys(patch).length} onSave={async () => {
    if (Object.keys(patch).length) await api("/settings", { method: "PATCH", body: patch }); close();
  }}>
    <Group footer={fixed ? "Your budget currency is fixed once you have transactions." : undefined}>
      {fixed ? <Row title="Currency" value={currency} /> : <Picker title="Currency" value={currency} choices={currencies} set={setCurrency} />}
      <Picker title="Region" value={locale || "en-GB"} fallback={locale} choices={choices} set={setLocale} />
      {zones?.length ? <Picker title="Time zone" value={timeZone} fallback={zoneName(timeZone)} set={zone}
        choices={[{ id: "", name: "Automatic" }, { id: "UTC", name: "UTC" }, ...zones.filter(item => item.id !== "UTC")]} /> :
        <Field label="Time zone" value={timeZone} placeholder={settings.effectiveTimeZone || "Automatic"} autoCapitalize="none" autoCorrect={false} onChangeText={zone} />}
      <Button title="Use iPhone Time Zone" onPress={() => zone(Intl.DateTimeFormat().resolvedOptions().timeZone)} />
    </Group>
    <Group title="Bank and assistant address" footer="Use the address that banks and assistants can reach. Leave blank for the default.">
      <Field label="" accessibilityLabel="Public address" value={publicUrl} placeholder="https://" autoCapitalize="none" autoCorrect={false} keyboardType="url" onChangeText={address} />
    </Group>
  </Sheet>;
}

function Rates({ close }: { close(): void }) {
  const rates = useRead<FxStatus>("/fx/status");
  const { api } = useMoney();
  const { busy, run } = useAction();
  return <Sheet title="Exchange Rates" onClose={close}>
    {!rates.data ? <Load error={rates.error} retry={rates.refetch} /> : <>
      <Group title="Latest rate" footer="Rates come from the European Central Bank each working day.">
        {rates.data.currencies.map(item => <Row key={item.currency} title={item.currency} value={item.latestDate ? transactionDay(item.latestDate) : "No rate yet"} />)}
      </Group>
      {rates.data.job.lastError ? <Note style={{ color: tone.negative }}>{rates.data.job.lastError}</Note> : null}
      <TextAction title={busy ? "Refreshing…" : "Refresh Rates"} icon="arrow.clockwise" disabled={busy} onPress={() => run(async () => { await api("/fx/refresh", { method: "POST" }); })} />
    </>}
  </Sheet>;
}

const starters = [
  { name: "Bills", categories: ["Rent", "Utilities", "Phone & internet", "Insurance"] },
  { name: "Everyday", categories: ["Groceries", "Eating out", "Transport", "Household"] },
  { name: "Lifestyle", categories: ["Shopping", "Entertainment", "Health", "Subscriptions"] },
  { name: "Savings", categories: ["Emergency fund", "Holidays"] },
].map(group => ({ name: group.name, categories: group.categories.map(name => ({ name, included: true })) }));

function Starter({ close }: { close(): void }) {
  const { api } = useMoney();
  const [groups, edit] = useState(starters);
  const { busy, run } = useAction();
  const selected = groups.map(group => ({ name: group.name, categories: group.categories
    .filter(item => item.included).map(item => item.name.trim()).filter(Boolean) })).filter(group => group.categories.length);
  const update = (item: { name: string; included: boolean }, patch: Partial<typeof item>) => edit(groups.map(group => ({ ...group,
    categories: group.categories.map(other => other === item ? { ...item, ...patch } : other) })));
  const submit = () => run(async () => {
    await api("/setup/categories", { method: "POST", body: { groups: selected } }); close();
  });
  return <Sheet title="Starter Categories" onClose={close} dirty={groups !== starters} disabled={busy}
    onSave={() => confirm("Replace Starter Categories?", "Empty names will be left out. This replaces your current starter groups.", "Replace", submit)}>
    {groups.map(group => <Group key={group.name} title={group.name}>
      {group.categories.map((item, index) => <View key={index} style={styles.actions}>
        <Pressable accessibilityRole="checkbox" accessibilityLabel={`Use ${item.name || group.name + " category"}`}
          accessibilityState={{ checked: item.included }} onPress={() => update(item, { included: !item.included })}
          style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
          <SymbolView name={item.included ? "checkmark.circle.fill" : "circle"} size={22} tintColor={item.included ? C.label : C.secondary} accessibilityElementsHidden importantForAccessibility="no" />
        </Pressable>
        <View style={{ flex: 1 }}><Field label="" accessibilityLabel={`${group.name} category name`} value={item.name} placeholder="Category"
          style={!item.included && { color: C.secondary, textDecorationLine: "line-through" }} onChangeText={name => update(item, { name })} /></View>
      </View>)}
    </Group>)}
    <Button title={selected.length ? "Start Empty" : "Use All"} onPress={() => edit(groups.map(group => ({ ...group,
      categories: group.categories.map(item => ({ ...item, included: !selected.length })) })))} />
  </Sheet>;
}

function Payees() {
  const { bottom } = useSafeAreaInsets();
  const [text, set] = useState("");
  const query = usePayees(text);
  const pull = usePull(query.refetch);
  const [picked, select] = useState<Payee[] | null>(null);
  const [editing, edit] = useState<Payee | "new" | "merge">();
  const toggle = (item: Payee) => select(previous => previous?.some(other => other.id === item.id) ? previous.filter(other => other.id !== item.id) : [...previous ?? [], item]);
  useBar(picked ? { title: picked.length ? `${picked.length} Selected` : "Select Payees", items: [
    { key: "merge", label: "Merge Payees", icon: "arrow.triangle.merge", disabled: picked.length < 2, onPress: () => edit("merge") },
    "space",
    { key: "done", label: "Done", icon: "checkmark", prominent: true, onPress: () => select(null) },
  ] } : { title: "Payees", items: [
    { key: "select", label: "Select Payees", icon: "checkmark.circle", onPress: () => select([]) },
    "space",
    { key: "add", label: "New Payee", icon: "plus", onPress: () => edit("new") },
  ] });
  return <View style={styles.list}>
    <View style={{ paddingHorizontal: 4, paddingTop: 6 }}><Search value={text} onChange={set} /></View>
    <FlatList data={query.items} keyExtractor={item => String(item.id)} contentContainerStyle={{ paddingBottom: bottom + 32 }}
      onEndReached={query.more} keyboardDismissMode="interactive" automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled"
      {...pull}
      ListEmptyComponent={query.isPending ? <Load /> : <Row title={text ? "No Matches" : "No Payees Yet"} />}
      ListFooterComponent={query.error ? <Load error={query.error} retry={query.refetch} /> : undefined}
      renderItem={({ item }) => <Pressable accessibilityRole="button" accessibilityState={picked ? { selected: picked.some(other => other.id === item.id) } : undefined} onLongPress={() => toggle(item)} onPress={() => picked ? toggle(item) : edit(item)}
        style={({ pressed }) => [styles.payee, pressed && { backgroundColor: C.selected }]}>
        {picked && <SymbolView name={picked.some(other => other.id === item.id) ? "checkmark.circle.fill" : "circle"} tintColor={C.tint} size={22} accessibilityElementsHidden importantForAccessibility="no" />}
        <Text numberOfLines={1} style={[type.body, { flex: 1 }]}>{item.name}</Text>
        <Text style={[type.subhead, { fontVariant: ["tabular-nums"] }]}>{item.transactionCount}</Text>
      </Pressable>} />
    {editing === "merge" && picked ? <Merge items={picked} close={() => edit(undefined)} done={() => { edit(undefined); select(null); }} /> :
      editing && editing !== "merge" && <PayeeEditor item={editing === "new" ? undefined : editing} close={() => edit(undefined)} />}
  </View>;
}

function Merge({ items, close, done }: { items: Payee[]; close(): void; done(): void }) {
  const [into, set] = useState(items[0].id);
  const { api } = useMoney();
  return <Sheet title="Merge Payees" saveLabel="Merge" onClose={close} onSave={async () => {
    await api(`/payees/${into}/merge`, { method: "POST", body: { ids: items.filter(item => item.id !== into).map(item => item.id) } }); done();
  }}>
    <Group footer="Transactions move to this payee. The other names are removed. This can’t be undone."><Picker title="Keep" value={into} choices={items} set={set} /></Group>
    <Group title="Remove">{items.filter(item => item.id !== into).map(item => <Row key={item.id} title={item.name} value={item.transactionCount} />)}</Group>
  </Sheet>;
}

function PayeeEditor({ item, close }: { item?: Payee; close(): void }) {
  const { api, notify, go } = useMoney();
  const [name, rename] = useState(item?.name ?? "");
  const [category, assign] = useState(item?.defaultCategoryId ?? null);
  const categories = useCategories();
  const { run } = useAction();
  const create = async (label: string, defaultCategoryId: number | null) => {
    const payee = await api<Payee>("/payees", { method: "POST", body: { name: label } });
    if (defaultCategoryId) await api(`/payees/${payee.id}`, { method: "PATCH", body: { defaultCategoryId } });
  };
  const dirty = name !== (item?.name ?? "") || category !== (item?.defaultCategoryId ?? null);
  return <Sheet title={item ? "Payee" : "New Payee"} dirty={dirty} onClose={close} disabled={!name.trim()} onSave={async () => {
    if (item) await api(`/payees/${item.id}`, { method: "PATCH", body: { ...(name !== item.name && { name: name.trim() }), ...(category !== item.defaultCategoryId && { defaultCategoryId: category }) } });
    else await create(name.trim(), category);
    close();
  }}>
    <View style={styles.payeeLead}>
      <EntryMark category={categories.items.find(entry => entry.id === category)?.name ?? ""} size={40} />
      <TextInput accessibilityLabel="Payee name" autoFocus={!item} placeholder="Payee Name" placeholderTextColor={C.tertiary} value={name} onChangeText={rename}
        returnKeyType="done" selectionColor={C.tint} maxFontSizeMultiplier={1.3} style={styles.naming} />
    </View>
    <Group>
      <Picker title="Default category" value={category} choices={[{ id: null, name: "None", leading: <EntryMark category="" uncategorized size={30} /> }, ...categories.items]} set={assign} />
      {item && <Row title="Transactions" disabled={dirty} value={item.transactionCount} onPress={() => { close(); go(`/transactions?payeeId=${item.id}`); }} />}
    </Group>
    {item && !item.transactionCount && <Button title="Delete Payee" destructive onPress={() => confirm(`Delete ${item.name}?`, "This removes the unused payee.", "Delete", () => run(async () => {
      await api(`/payees/${item.id}`, { method: "DELETE" }); close(); notify("Payee deleted", () => create(item.name, item.defaultCategoryId));
    }))} />}
  </Sheet>;
}

function Rules() {
  const { owner, api, notify } = useMoney();
  const query = useRead<Rule[]>("/rules");
  const [editing, edit] = useState<Rule | "new">();
  const [preview, show] = useState<ApplyRulesResult>();
  const action = useAction();
  return <Page title="Rules" bar={owner ? [
    { key: "apply", label: "Apply to Existing Transactions", icon: "wand.and.stars", hidden: !query.data?.length, disabled: action.busy, onPress: () => action.run(async () => {
      show(await api<ApplyRulesResult>("/rules/apply", { method: "POST", body: { dryRun: true } }));
    }) },
    "space", { key: "add", label: "Add Rule", icon: "plus", onPress: () => edit("new") }] : undefined}>
    {!query.data ? <Load error={query.error} retry={query.refetch} /> : <Group footer="Rules run in order. A later match overrides an earlier one.">
      {!query.data.length && <Row title="No Rules Yet" />}
      {query.data.map(rule => <Item key={rule.id} title={[rule.payee && /\$\d/.test(rule.payee) ? "Payee from the bank text" : rule.payee, rule.categoryName, rule.transferAccountName].filter(Boolean).join(", ") || "No change"}
        subtitle={<Text numberOfLines={2} style={[type.footnote, { fontFamily: "Menlo", fontSize: 13 }]}>{rule.pattern}</Text>}
        label={`${[rule.payee && /\$\d/.test(rule.payee) ? "Payee from the bank text" : rule.payee, rule.categoryName, rule.transferAccountName].filter(Boolean).join(", ")}, matches ${rule.pattern}`}
        onPress={owner ? () => edit(rule) : undefined} />)}
    </Group>}
    {preview && <Sheet title="Preview" saveLabel="Apply" disabled={!preview.changed} onClose={() => show(undefined)} onSave={async () => {
      const result = await api<ApplyRulesResult>("/rules/apply", { method: "POST", body: {} });
      show(undefined); notify(`${result.changed} transactions updated`);
    }}>
      <Hero align="center" caption="Applying every rule changes" style={{ paddingTop: 20 }}
        line={[[preview.payeesSet, "payee set", "payees set"], [preview.categoriesSet, "category set", "categories set"], [preview.transfersLinked, "transfer linked", "transfers linked"],
          [preview.transfersCreated, "transfer created", "transfers created"], [preview.payeesRemoved, "unused payee removed", "unused payees removed"]]
          .filter(([count]) => count).map(([count, one, many]) => `${count} ${count === 1 ? one : many}`).join(", ") || "Nothing to change"}>
        <Text style={styles.count}>{preview.changed} {preview.changed === 1 ? "entry" : "entries"}</Text>
      </Hero>
      <Note style={{ textAlign: "center" }}>Entries you edited by hand stay as they are.</Note>
    </Sheet>}
    {editing && <RuleEditor item={editing === "new" ? undefined : editing} count={query.data?.length ?? 0} close={() => edit(undefined)} />}
  </Page>;
}

function RuleEditor({ item, count, close }: { item?: Rule; count: number; close(): void }) {
  const { api, notify } = useMoney();
  const [initial] = useState(() => ({ pattern: item?.pattern ?? "", payee: item?.payee ?? "", categoryId: item?.categoryId ?? null,
    transferAccountId: item?.transferAccountId ?? null, position: item?.position ?? count + 1 }));
  const [draft, set] = useState(initial);
  const [test, result] = useState<RuleTest>();
  const accounts = useRead<Account[]>("/accounts");
  const categories = useCategories();
  const { run, busy } = useAction();
  const save = async (input: RuleInput) => { await api("/rules", { method: "POST", body: { rules: [input] } }); };
  return <Sheet title={item ? "Edit Rule" : "New Rule"} onClose={close} dirty={draft !== initial}
    disabled={busy || !draft.pattern.trim() || !(draft.payee.trim() || draft.categoryId || draft.transferAccountId)}
    onSave={async () => { await save({ ...draft, id: item?.id, payee: draft.payee.trim() || null }); close(); }}>
    <Group title="Match bank text">
      <Field label="" accessibilityLabel="Pattern" value={draft.pattern} placeholder="Words or a pattern, like ^albert heijn" autoCapitalize="none" autoCorrect={false}
        autoFocus={!item} spellCheck={false} style={styles.pattern} onChangeText={pattern => { result(undefined); set({ ...draft, pattern }); }} />
      <Picker title="Order" value={draft.position} choices={Array.from({ length: item ? count : count + 1 }, (_, index) => ({ id: index + 1, name: String(index + 1) }))} set={position => set({ ...draft, position })} />
    </Group>
    <Group title="Then">
      <Field label="Payee" value={draft.payee} onChangeText={payee => { result(undefined); set({ ...draft, payee }); }} />
      <Picker title="Category" value={draft.categoryId} choices={[{ id: null, name: "None" }, ...categories.items]} set={categoryId => set({ ...draft, categoryId })} />
      <Picker title="Transfer to" value={draft.transferAccountId} choices={[{ id: null, name: "None" }, ...accounts.data ?? []]} set={transferAccountId => set({ ...draft, transferAccountId })} />
    </Group>
    <Button title="Test Pattern" disabled={!draft.pattern || busy} onPress={() => run(async () => {
      result(await api<RuleTest>("/rules/test", { method: "POST", body: { pattern: draft.pattern, payee: draft.payee || undefined } }));
    })} />
    {test && <Group title={`${test.matches} matches`}>{test.examples.map((example, index) => <Row key={index} title={example.bankText} subtitle={example.payee ?? undefined} />)}</Group>}
    {item && <Button title="Delete Rule" destructive onPress={() => confirm("Delete Rule?", item.pattern, "Delete", () => run(async () => {
      await api(`/rules/${item.id}`, { method: "DELETE" }); close(); notify("Rule deleted", () => save({ ...initial, payee: item.payee }));
    }))} />}
  </Sheet>;
}

const styles = StyleSheet.create({
  payeeLead: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 20, paddingTop: 14, paddingBottom: 12 },
  naming: { color: C.label, fontWeight: "600", fontSize: 20, flex: 1, padding: 0 },
  list: { flex: 1, paddingHorizontal: 20, gap: 8, backgroundColor: C.bg },
  pattern: { fontFamily: "Menlo", fontSize: 16, minHeight: 44 },
  count: { fontSize: 30, fontWeight: "600", letterSpacing: -0.8, color: C.label, fontVariant: ["tabular-nums"] },
  actions: { flexDirection: "row", alignItems: "center" },
  payee: { flexDirection: "row", gap: 12, alignItems: "center", minHeight: 52, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: C.separator },
  text: { fontSize: 17, color: C.label, flex: 1 }, secondary: { color: C.secondary, fontSize: 15 },
});
