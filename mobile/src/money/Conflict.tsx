import { SymbolView } from "expo-symbols";
import { StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { C, GROUP_RADIUS } from "@/components/theme";
import type { Account } from "../../../money/src/shared/types";
import { MARGIN, support, TextAction, tone, type } from "./design";
import { transactionDay } from "./format";
import { takesCategory, type EntryForm, type EntryPart } from "./ledger";

const names: Record<EntryPart, string> = { money: "Amount and account", payee: "Payee", category: "Category", date: "Date", status: "Status", notes: "Note" };

function describe(part: EntryPart, form: EntryForm, accounts: Account[], category: (id: number) => string | undefined) {
  if (part === "money") {
    const account = accounts.find(item => item.id === form.accountId);
    const other = accounts.find(item => item.id === form.transferId);
    const amount = `${form.incoming ? "+" : "−"}${form.value || "0"} ${account?.currency ?? ""}`.trim();
    const received = other && other.currency !== account?.currency && form.received ? ` (${form.received} ${other.currency})` : "";
    return `${amount}, ${account?.name ?? "No account"}${other ? `, ${form.incoming ? "from" : "to"} ${other.name}${received}` : ""}`;
  }
  if (part === "payee") return form.transferId ? "None, as a transfer" : form.payee.name || "None";
  if (part === "category") return form.categoryId == null || (form.transferId && !takesCategory(accounts, form.accountId!, form.transferId)) ? "None" : category(form.categoryId) ?? "Another category";
  if (part === "date") return transactionDay(form.date);
  if (part === "status") return form.pending ? "Pending" : "Cleared";
  return form.notes || "Empty";
}

/**
 * The entry was changed elsewhere while this edit was open, in the same places. What it says now stands beside what was
 * typed; choosing one brings the edit up to date and saves nothing.
 */
export function EntryConflict({ parts, current, draft, accounts, category, keep, give }: {
  parts: EntryPart[]; current: EntryForm; draft: EntryForm; accounts: Account[]; category(id: number): string | undefined; keep(): void; give(): void;
}) {
  // at accessibility text sizes each side's name goes above its value
  const big = useWindowDimensions().fontScale >= 1.35;
  const side = (label: string, value: string, own?: boolean) => <View style={big ? undefined : styles.line}>
    <Text style={[styles.side, big && { width: "auto" }]}>{label}</Text>
    <Text style={[styles.text, !big && styles.beside, own && { fontWeight: "600" }]}>{value}</Text>
  </View>;
  return <View style={styles.box}>
    <View accessible accessibilityRole="alert" style={styles.head}>
      <SymbolView name="exclamationmark.circle.fill" size={17} tintColor={tone.warning} />
      <Text style={[type.headline, { flex: 1 }]}>Changed since you started</Text>
    </View>
    {parts.map(part => {
      const now = describe(part, current, accounts, category);
      const own = describe(part, draft, accounts, category);
      // the same category both here and there, on a transfer moved to where it may be cleared
      const mine = part === "category" && own === now && now !== "None" ? `${own}, if this transfer takes one` : own;
      return <View key={part} accessible accessibilityLabel={`${names[part]}. Now ${now}. Yours ${mine}.`} style={styles.part}>
        <Text style={styles.name}>{names[part]}</Text>
        {side("Now", now)}
        {side("Yours", mine, true)}
      </View>;
    })}
    <View style={styles.actions}>
      <TextAction title="Keep Mine" onPress={keep} />
      <TextAction title="Use Current" onPress={give} />
    </View>
  </View>;
}

const styles = StyleSheet.create({
  // the first of the form's groups, on its edges
  box: { paddingTop: 14, borderRadius: GROUP_RADIUS, borderCurve: "continuous", backgroundColor: C.cell },
  head: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: MARGIN },
  part: { paddingHorizontal: MARGIN, paddingTop: 10, gap: 2 },
  name: { fontSize: 14, color: support },
  line: { flexDirection: "row", flexWrap: "wrap", columnGap: 10 },
  side: { width: 48, fontSize: 15, lineHeight: 20, color: support },
  beside: { flexGrow: 1, flexShrink: 1, flexBasis: 160 }, text: { fontSize: 15, lineHeight: 20, color: C.label },
  actions: { flexDirection: "row", flexWrap: "wrap", marginTop: 2 },
});
