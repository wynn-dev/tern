import { QueryClientProvider } from "@tanstack/react-query";
import { Stack, ThemeProvider } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { useEffect } from "react";
import { useColorScheme } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { navigationTheme } from "@/components/navigationTheme";
import { PairLinkPrompt } from "@/components/PairLinkPrompt";
import { queryClient, useLiveEvents } from "@/lib/client";
import { useIncomingPair } from "@/lib/incoming";
import { keepLaunchInbox } from "@/lib/launch";
import { useSession } from "@/lib/session";
import { useAppUpdates } from "@/lib/updates";

void SplashScreen.preventAutoHideAsync();
keepLaunchInbox();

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
  const paired = !!pairing;
  // a pairing link held at launch is the Pair screen's to ask about when there's no pairing to switch from
  useEffect(() => {
    if (loaded && !paired) useIncomingPair.getState().drop();
  }, [loaded, paired]);
  if (!loaded) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider value={navigationTheme(scheme === "dark")}>
          {paired ? <Live /> : null}
          {paired ? <PairLinkPrompt /> : null}
          {/* a soft edge under the bars, as Mail's: the hard one drew a line across the list that stopped short of
              the Duo's rail */}
          <Stack screenOptions={{ headerTransparent: true, headerLargeTitleShadowVisible: false, headerShadowVisible: false, scrollEdgeEffects: { top: "soft", bottom: "soft" } }}>
            <Stack.Protected guard={paired}>
              <Stack.Screen name="index" />
              <Stack.Screen
                name="thread/[account]/[thread]"
                // unfolding pops the thread into the reader pane, and folding pushes it back, without a slide
                options={({ route }) => ({ title: "", animation: (route.params as { instant?: string } | undefined)?.instant ? "none" : "default" })}
              />
              <Stack.Screen name="compose" options={{ presentation: "modal", headerTransparent: false }} />
              {/* Settings' grouped list insets itself under the system's bar, as in Apple's own Settings sheets */}
              <Stack.Screen name="settings" options={{ presentation: "modal", title: "Settings" }} />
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
