import { Stack } from "expo-router";
import { stackOptions } from "@/components/stackOptions";

export default function CalendarLayout() {
  return (
    <Stack screenOptions={{ ...stackOptions, headerTransparent: false }}>
      <Stack.Screen name="index" options={{ title: "Calendar" }} />
    </Stack>
  );
}
