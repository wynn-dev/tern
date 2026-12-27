import { Stack, useLocalSearchParams } from "expo-router";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { closeFindButton } from "@/components/CloseFind";
import { Reader } from "@/components/Reader";
import { C } from "@/components/theme";
import { useSheetInsets } from "@/lib/useSheetInsets";

/** A message opened from Find. Mail itself stays where you left it. */
export default function Found() {
  const { account, thread } = useLocalSearchParams<{ account: string; thread: string }>();
  const { left, right } = useSheetInsets();
  const { bottom } = useSafeAreaInsets();
  return (
    <>
      <Stack.Screen options={{ title: "", headerBackVisible: true }} />
      <Stack.Toolbar placement="right">{closeFindButton()}</Stack.Toolbar>
      <View style={{ flex: 1, backgroundColor: C.bg, paddingLeft: left, paddingRight: right, paddingBottom: bottom }}>
        <Reader standalone account={account} thread={thread} />
      </View>
    </>
  );
}
