import { Stack, useIsFocused } from "expo-router";
import { useEffect } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { UndoPill } from "@/components/UndoPill";
import { C } from "@/components/theme";
import { useMoneyHost } from "@/money/MoneyHost";
import { Results } from "@/money/Results";

/** One search across Mail, Calendar and Money. What it opens goes over it, so Back finds the search as it was. */
export default function Find() {
  const host = useMoneyHost();
  const focused = useIsFocused();
  const { left, right } = useSafeAreaInsets();
  useEffect(() => focused ? host.show() : undefined, [host, focused]);
  useEffect(() => () => host.find.clear(), [host]);
  return (
    <>
      <Stack.Screen options={{ title: "Find", headerStyle: { backgroundColor: C.groupedBg } }} />
      <View style={{ flex: 1, backgroundColor: C.groupedBg, paddingLeft: left, paddingRight: right }}>
        <Results />
      </View>
      <UndoPill />
    </>
  );
}
