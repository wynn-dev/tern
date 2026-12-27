import { Stack, useIsFocused } from "expo-router";
import { useEffect } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { closeFindButton } from "@/components/CloseFind";
import { UndoPill } from "@/components/UndoPill";
import { C } from "@/components/theme";
import { findOpen } from "@/lib/nav";
import { useMoneyHost } from "@/money/MoneyHost";
import { Results } from "@/money/Results";

/** One search across Mail, Calendar and Money. */
export default function Find() {
  const host = useMoneyHost();
  const focused = useIsFocused();
  const { left, right } = useSafeAreaInsets();
  useEffect(() => focused ? host.show() : undefined, [host, focused]);
  // opened again over an entry edited from it, there are two: the search goes with the last
  useEffect(() => () => { if (!findOpen()) host.find.clear(); }, [host]);
  return (
    <>
      <Stack.Screen options={{ title: "Find", headerStyle: { backgroundColor: C.groupedBg } }} />
      <Stack.Toolbar placement="left">{closeFindButton()}</Stack.Toolbar>
      <View style={{ flex: 1, backgroundColor: C.groupedBg, paddingLeft: left, paddingRight: right }}>
        <Results />
      </View>
      <UndoPill />
    </>
  );
}
