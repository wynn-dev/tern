import { Stack } from "expo-router";
import { stackOptions } from "@/components/stackOptions";

export const unstable_settings = { initialRouteName: "index" };

/**
 * Find: a sheet over whichever place you're in, or over an entry you're editing, with a stack of its own. What it finds
 * opens inside it, so Back is the results and closing it is where you were, with nothing there moved.
 */
export default function FindLayout() {
  return (
    <Stack screenOptions={{ ...stackOptions, headerTransparent: false }}>
      <Stack.Screen name="index" options={{ title: "Find" }} />
      <Stack.Screen name="message" options={{ title: "", headerTransparent: true }} />
      <Stack.Screen name="money" options={{ title: "Money" }} />
    </Stack>
  );
}
