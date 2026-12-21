import { getDocumentAsync } from "expo-document-picker";
import { File } from "expo-file-system";
import { useState } from "react";
import { StyleSheet, Text } from "react-native";
import { C } from "@/components/theme";
import { Hero, Note, TextAction, tone } from "./design";
import type { CsvPreview } from "../../../money/src/shared/import";
import type { SchwabFiles, SchwabImportResult } from "../../../money/src/shared/schwab";
import type { Account, CsvMapping, ImportResult } from "../../../money/src/shared/types";
import { confirm, Picker, SwitchRow, useAction } from "./Controls";
import { undoImport } from "./ledger";
import { Button, Group, Row, Sheet, useMoney } from "./native";

export async function pickText(multiple = false) {
  const result = await getDocumentAsync({ copyToCacheDirectory: true, multiple });
  if (result.canceled) return [];
  const files = result.assets.map(asset => new File(asset.uri));
  try {
    if (files.reduce((size, file) => size + file.size, 0) > 32 * 1024 * 1024) throw new Error("Choose files smaller than 32 MB in total.");
    return await Promise.all(files.map(async (file, index) => ({ name: result.assets[index].name, text: await file.text() })));
  } finally {
    for (const file of files) if (file.exists) file.delete();
  }
}

const formats: NonNullable<CsvMapping["dateFormat"]>[] = ["YYYY-MM-DD", "DD/MM/YYYY", "MM/DD/YYYY", "DD.MM.YYYY"];

export function Import({ accounts, accountId, close, schwab }: { accounts: Account[]; accountId?: number; close(): void; schwab?: boolean }) {
  const { owner, api, go, format, notify } = useMoney();
  const available = accounts.filter(account => !account.closed);
  const [id, setId] = useState(accountId ?? available[0]?.id);
  const [bank, setBank] = useState<{ fileNames: string[] } & SchwabFiles>();
  const [file, setFile] = useState<{ name: string; text: string }>();
  const [preview, show] = useState<CsvPreview>();
  const [mapping, map] = useState<CsvMapping>();
  const [result, finish] = useState<SchwabImportResult | ImportResult>();
  const { busy, run } = useAction();
  const path = `/accounts/${id}`;
  const ready = preview && mapping === preview.mapping && !preview.error && !!preview.added;
  const check = async (csv: string, columns?: CsvMapping) => {
    const data = await api<CsvPreview>(`${path}/import-preview`, { method: "POST", body: { csv, mapping: columns } });
    show(data); map(data.mapping);
  };
  const choose = () => run(async () => {
    const files = await pickText(!!schwab);
    if (!files.length) return;
    if (!schwab) {
      setFile(files[0]); show(undefined); map(undefined);
      return check(files[0].text);
    }
    const selected: SchwabFiles = {};
    for (const item of files) {
      const head = item.text.split(/\r?\n/, 6).join("\n").replaceAll('"', "").toLowerCase().trim();
      const kind = head.startsWith("positions") || (head.includes("symbol") && /market value|mkt val/.test(head)) ? "positions" :
        head.startsWith("transactions") || (head.includes("date") && head.includes("action")) ? "transactions" : null;
      if (!kind || selected[kind]) throw new Error("Choose one Schwab positions file, one transactions file, or both.");
      selected[kind] = item.text;
    }
    setBank({ ...selected, fileNames: files.map(item => item.name) });
  });
  const save = async () => {
    if (bank) finish(await api<SchwabImportResult>(`${path}/schwab`, { method: "POST", body: bank }));
    else if (file && ready) finish(await api<ImportResult>(`${path}/import`, { method: "POST", body: { csv: file.text, fileName: file.name, mapping } }));
  };
  if (!owner) return null;
  const split = !!mapping && !mapping.amount && !!(mapping.inflow || mapping.outflow);
  const headers = preview?.headers.map(name => ({ id: name, name })) ?? [];
  const account = accounts.find(item => item.id === id);
  return <Sheet title={result ? "Import Complete" : schwab ? "Schwab Files" : "Import CSV"} onClose={close} dirty={!result && !!(file || bank)}
    onSave={result ? undefined : save} saveLabel="Import" disabled={busy || !(ready || bank)}>
    {result ? <>
      <Hero align="center" caption={account ? `Added to ${account.name}` : "Added"} style={styles.lead}
        line={[result.skipped ? `${result.skipped} already recorded, left out` : "",
          "holdings" in result && result.holdings != null ? `${result.holdings} holdings` : ""].filter(Boolean).join(", ") || undefined}>
        <Text style={styles.count} accessibilityLabel={`${result.added} transactions added`}>{result.added}</Text>
      </Hero>
      <Group>
        {"value" in result && result.value && <Row title="Account value" value={format(result.value.value, account?.currency)} />}
        {!!result.change && <Row title="Review Import" icon="list.bullet.rectangle" onPress={() => { close(); go(`/activity?entry=${result.change}`); }} />}
      </Group>
      {!schwab && !!result.change && <TextAction title="Undo Import" icon="arrow.uturn.backward" destructive disabled={busy} onPress={() => confirm("Undo Import?",
        "Delete the transactions added by this file, including edits and any generated transfer entries. Separately recorded entries stay, unlinked.",
        "Undo Import", () => run(async () => { await undoImport(api, result.change!); close(); notify("Import undone"); }))} />}
    </> : <>
      <Group footer={schwab ? "Export Positions, Transactions or both from Schwab as CSV." : undefined}>
        <Picker title="Account" value={id} choices={available} disabled={busy || schwab} set={value => { setId(value); setFile(undefined); show(undefined); map(undefined); }} />
        {bank?.fileNames.map(name => <Row key={name} title={name} />)}
        {file && <Row title={file.name} />}
        <Button title={busy ? "Reading…" : schwab ? "Choose Files" : "Choose File"} icon="folder" onPress={choose} disabled={busy || !id} />
      </Group>
      {preview && mapping && <>
        {mapping === preview.mapping && (preview.error ? <Note style={{ color: tone.negative }}>{preview.error}</Note> :
          <Hero align="center" caption="Ready to import" style={styles.lead} line={preview.skipped ? `${preview.skipped} already recorded, left out` : undefined}>
            <Text style={styles.count} accessibilityLabel={`${preview.added} new transactions`}>{preview.added}</Text>
          </Hero>)}
        <Group title="Columns">
          <SwitchRow title="Separate money in and out" value={split} disabled={busy} set={value => map({ ...mapping,
            inflow: value ? preview.headers[0] : undefined, outflow: value ? preview.headers[1] : undefined, amount: value ? undefined : preview.headers[0] })} />
          {(["date", "payee", "notes", ...split ? ["inflow", "outflow"] : ["amount"]] as const).map(key => {
            const field = key as keyof CsvMapping;
            return <Picker key={key} title={key[0].toUpperCase() + key.slice(1)} value={mapping[field] ?? ""} disabled={busy}
              choices={key === "notes" ? [{ id: "", name: "None" }, ...headers] : headers} set={value => map({ ...mapping, [field]: value || undefined })} />;
          })}
          <Picker title="Date format" value={mapping.dateFormat ?? formats[0]} choices={formats.map(name => ({ id: name, name }))} disabled={busy} set={dateFormat => map({ ...mapping, dateFormat })} />
          <Picker title="Decimal" value={mapping.decimal ?? "."} choices={[{ id: ".", name: "1.23" }, { id: ",", name: "1,23" }]} disabled={busy}
            set={value => map({ ...mapping, decimal: value === "," ? "," : "." })} />
        </Group>
        <Group title={`Sample of ${preview.rows} rows`}>{preview.sample.map((cells, index) => <Row key={index} title={cells.join("  /  ")} />)}</Group>
      </>}
      {file && (!preview || preview.mapping !== mapping || preview.error) && <Button title="Check Preview" disabled={busy} onPress={() => run(() => check(file.text, mapping))} />}
    </>}
  </Sheet>;
}

const styles = StyleSheet.create({
  lead: { paddingTop: 20, paddingBottom: 8 },
  count: { fontSize: 56, fontWeight: "600", color: C.label, letterSpacing: -1.6, fontVariant: ["tabular-nums"] },
});
