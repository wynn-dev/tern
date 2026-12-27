import { QueryClientProvider } from "@tanstack/react-query";
import { router, Stack, useIsFocused, useNavigation } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { View } from "react-native";
import { C } from "@/components/theme";
import type { Account } from "../../../money/src/shared/types";
import { useSession } from "@/lib/session";
import { Closed } from "./Closed";
import type { EditTarget } from "./drafts";
import { EntryEditor } from "./Entry";
import { useMoneyHost, useShared } from "./MoneyHost";
import { Load, MoneyContext, useRead } from "./native";

/** The editor for one entry, or a new one, in a sheet over whichever place it was opened from. Money's edits wait in host.drafts. */
export function Editor({ id }: { id: number | null }) {
  const navigation = useNavigation();
  const focused = useIsFocused();
  const host = useMoneyHost();
  const { grant, common, suspended, trouble } = useShared();
  const server = useSession(s => s.pairing?.server ?? "");
  const [start] = useState(grant);
  const [known] = useState(() => !!host.drafts.find(id));
  useEffect(() => focused ? host.show() : undefined, [host, focused]);
  useEffect(() => () => host.drafts.park(id), [host, id]);
  // its access ended, or the app opened straight on this link: there's nothing here to edit
  const gone = !grant || grant !== start || !known;
  useEffect(() => {
    if (gone && focused) navigation.canGoBack() ? navigation.goBack() : router.replace("/");
  }, [gone, focused, navigation]);
  const value = useMemo(() => {
    const back = () => navigation.goBack();
    return common && { ...common, path: "/", go: back, back, mark: () => {}, bar: () => {}, wide: false, suspended: suspended || !!trouble,
      // Save and Next: the next entry in this sheet, not one more over it
      editEntry: (target: EditTarget) => { const next = host.drafts.open(target); navigation.setParams({ id: String(next ?? "new") } as never); } };
  }, [common, navigation, host, suspended, trouble]);
  if (gone || !value) return <Stack.Screen options={{ title: "" }} />;
  return <QueryClientProvider client={grant.client}><MoneyContext value={value}>
    <View style={{ flex: 1, backgroundColor: C.bg, opacity: suspended ? 0 : 1 }} pointerEvents={suspended ? "none" : "auto"} accessibilityElementsHidden={suspended}>
      <Accounts id={id} close={value.back} />
    </View>
    {trouble ? <View style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0 }}><Closed editing access={trouble} retry={host.access.refresh} server={server} /></View> : null}
  </MoneyContext></QueryClientProvider>;
}

function Accounts({ id, close }: { id: number | null; close(): void }) {
  const accounts = useRead<Account[]>("/accounts");
  return accounts.data ? <EntryEditor key={id ?? "new"} id={id} accounts={accounts.data} close={close} /> : <Load error={accounts.error} retry={accounts.refetch} />;
}
