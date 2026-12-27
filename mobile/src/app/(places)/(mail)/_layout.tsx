import { Stack } from "expo-router";
import { instant, stackOptions } from "@/components/stackOptions";

export const unstable_settings = { initialRouteName: "index" };

export default function MailLayout() {
  return (
    <Stack screenOptions={stackOptions}>
      <Stack.Screen name="index" activityEnabled={false} />
      {/* unfolding takes the thread into the reader pane, and folding puts it back, without a slide */}
      <Stack.Screen name="thread/[account]/[thread]" options={(at) => ({ title: "", ...instant(at) })} />
    </Stack>
  );
}
