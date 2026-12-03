import { QueryClientProvider } from "@tanstack/react-query";
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { useEffect } from "react";
import { useColorScheme } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { queryClient, useLiveEvents } from "@/lib/client";
import { useSession } from "@/lib/session";
import { useAppUpdates } from "@/lib/updates";

void SplashScreen.preventAutoHideAsync();

function Live() {
  useLiveEvents();
  return null;
}

export default function RootLayout() {
  const scheme = useColorScheme();
  const { loaded, pairing, load } = useSession();
  useAppUpdates(pairing);
  useEffect(() => {
    void load().finally(() => SplashScreen.hide());
  }, [load]);
  if (!loaded) return null;
  const paired = !!pairing;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider value={scheme === "dark" ? DarkTheme : DefaultTheme}>
          {paired ? <Live /> : null}
          <Stack screenOptions={{ headerTransparent: true, headerLargeTitleShadowVisible: false, headerShadowVisible: false }}>
            <Stack.Protected guard={paired}>
              <Stack.Screen name="index" />
              <Stack.Screen
                name="thread/[account]/[thread]"
                // unfolding pops the thread into the reader pane, and folding pushes it back, without a slide
                options={({ route }) => ({ title: "", animation: (route.params as { instant?: string } | undefined)?.instant ? "none" : "default" })}
              />
              <Stack.Screen name="compose" options={{ presentation: "modal", headerTransparent: false }} />
              <Stack.Screen name="settings" options={{ presentation: "modal", title: "Settings", headerTransparent: false }} />
              <Stack.Screen name="calendar" options={{ title: "Calendar" }} />
              {/* an event over the calendar, folded or unfolded: the grid keeps its whole width */}
              <Stack.Screen name="event" options={{ presentation: "formSheet", headerShown: false, sheetGrabberVisible: true, sheetAllowedDetents: [0.6, 1], sheetCornerRadius: 20 }} />
              <Stack.Screen name="new-event" options={{ presentation: "modal", headerTransparent: false }} />
              <Stack.Screen name="calendars" options={{ presentation: "modal", headerTransparent: false }} />
            </Stack.Protected>
            <Stack.Protected guard={!paired}>
              <Stack.Screen name="pair" options={{ headerShown: false }} />
            </Stack.Protected>
          </Stack>
        </ThemeProvider>
      </QueryClientProvider>
    </GestureHandlerRootView>
  );
}
