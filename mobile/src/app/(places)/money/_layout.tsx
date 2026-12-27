import { Stack } from "expo-router";
import { useEffect, useRef } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useStore } from "zustand";
import { instant, stackOptions } from "@/components/stackOptions";
import { C } from "@/components/theme";
import { dispatch, placeStates, rootState } from "@/lib/nav";
import { useSizeClass } from "@/lib/useSizeClass";
import { useMoneyHost } from "@/money/MoneyHost";
import { goSection } from "@/money/MoneyPage";
import { location } from "@/money/sections";
import { Sidebar } from "@/money/Sidebar";

export default function MoneyLayout() {
  const host = useMoneyHost();
  const { grant } = useStore(host.grants);
  const { path } = useStore(host.at);
  const regular = useSizeClass().sizeClass === "regular";
  const { left, top, bottom } = useSafeAreaInsets();
  // access that ended takes the pages opened with it: the next one starts from Home
  const last = useRef(grant);
  useEffect(() => {
    const was = last.current;
    last.current = grant;
    if (!was || was === grant) return;
    // once the pages have let go of what they held unsaved, or they'd ask to keep it
    const timer = setTimeout(() => {
      const { stack } = placeStates(rootState(), "money");
      if (stack?.key) dispatch({ type: "RESET", target: stack.key, payload: { ...stack, index: 0, routes: [{ key: `money-${Date.now()}`, name: "index", params: { instant: "1" } }] } });
    });
    return () => clearTimeout(timer);
  }, [grant]);
  return (
    <View style={{ flex: 1, flexDirection: "row", backgroundColor: C.bg }}>
      {/* before the pages in the row, which keep their place in the tree when the Duo folds: what's open in them stays */}
      {grant && regular ? (
        <View style={{ paddingLeft: left, paddingTop: top }}>
          <Sidebar where={location(path)} bottom={bottom} owner={grant.role === "owner"} onGo={goSection} />
        </View>
      ) : null}
      <View style={{ flex: 1 }}>
        <Stack screenOptions={{ ...stackOptions, headerTransparent: false }}>
          <Stack.Screen name="index" activityEnabled={false} options={(at) => ({ title: "Money", ...instant(at) })} />
        </Stack>
      </View>
    </View>
  );
}
