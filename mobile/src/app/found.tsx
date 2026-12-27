import { Stack, useLocalSearchParams } from "expo-router";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Reader } from "@/components/Reader";
import { C } from "@/components/theme";

/** A message opened from Find, over it: Back is Find, as it was, and Mail stays where you left it. */
export default function Found() {
  const { account, thread } = useLocalSearchParams<{ account: string; thread: string }>();
  const { left, right, bottom } = useSafeAreaInsets();
  return (
    <>
      <Stack.Screen options={{ title: "" }} />
      <View style={{ flex: 1, backgroundColor: C.bg, paddingLeft: left, paddingRight: right, paddingBottom: bottom }}>
        <Reader standalone account={account} thread={thread} />
      </View>
    </>
  );
}
