import { Stack } from "expo-router";

export default function Layout() {
  return (
    <Stack screenOptions={{ headerTransparent: true, headerLargeTitleShadowVisible: false, headerShadowVisible: false, scrollEdgeEffects: { top: "soft", bottom: "soft" } }}>
      <Stack.Screen name="calendar" />
    </Stack>
  );
}
