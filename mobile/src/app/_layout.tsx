import { QueryClientProvider } from "@tanstack/react-query";
import { Stack, ThemeProvider, useRootNavigationState } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { useEffect } from "react";
import { AppState, useColorScheme } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { ViewerHost } from "@/components/Attachments";
import { navigationTheme } from "@/components/navigationTheme";
import { PairLinkPrompt } from "@/components/PairLinkPrompt";
import { queryClient, useLiveEvents } from "@/lib/client";
import { useIncomingPair } from "@/lib/incoming";
import { keepLaunchInbox } from "@/lib/launch";
import { deleteLeavingNow } from "@/lib/draftRows";
import { openAgain } from "@/lib/drafts";
import { takeKeptDraft } from "@/lib/kept";
import { reconcileSends } from "@/lib/outbox";
import { warmCalendar } from "@/lib/prefetch";
import { useSession } from "@/lib/session";
import { useAppUpdates } from "@/lib/updates";
import { useToday } from "@/lib/useToday";
import { keepWidgetSession, useWidgets } from "@/lib/widgets";

void SplashScreen.preventAutoHideAsync();
keepLaunchInbox();
keepWidgetSession();

function Live() {
  useLiveEvents();
  const server = useSession((s) => s.pairing?.server);
  const ready = !!useRootNavigationState()?.key;
  const day = useToday();
  useWidgets(ready);
  // Warm Calendar (6 weeks around today) and the 2-day Widget slice in one background request after Inbox paints.
  useEffect(() => {
    if (!ready || !server) return;
    const t = setTimeout(() => void warmCalendar(day), 350);
    return () => clearTimeout(t);
  }, [ready, server, day]);
  // a send held for Undo as the app closed or was put away says how it went once the app's back
  useEffect(() => {
    void reconcileSends();
    const sub = AppState.addEventListener("change", (s) => s === "active" && void reconcileSends());
    return () => sub.remove();
  }, [server]);
  // a draft deleted from Drafts waits on its Undo before Tern hears of it: put away, the app tells Tern now
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => s === "background" && deleteLeavingNow());
    return () => sub.remove();
  }, []);
  // the draft open when the pairing ended opens again, once paired, over the inbox
  useEffect(() => {
    if (!ready || !server) return;
    const t = setTimeout(() => {
      const d = takeKeptDraft(server);
      if (d) openAgain(d);
    }, 350);
    return () => clearTimeout(t);
  }, [ready, server]);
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
      {/* the keyboard's height as it moves, for what rises with it (the Undo pill, compose's foot). No warm-up of the
          keyboard at launch (preload): its hidden field taking focus would stir VoiceOver and the app's own listeners */}
      <KeyboardProvider preload={false}>
        <QueryClientProvider client={queryClient}>
          <ThemeProvider value={navigationTheme(scheme === "dark")}>
            {paired ? <Live /> : null}
            {paired ? <PairLinkPrompt /> : null}
            {/* a soft edge under the bars, as Mail's: the hard one drew a line across the list that stopped short of
                the Duo's rail */}
            <Stack screenOptions={{ headerTransparent: true, headerLargeTitleShadowVisible: false, headerShadowVisible: false, scrollEdgeEffects: { top: "soft", bottom: "soft" } }}>
              <Stack.Protected guard={paired}>
                <Stack.Screen name="index" options={{ animation: "none" }} />
                <Stack.Screen name="find" options={{ title: "Find", headerTransparent: false }} />
                <Stack.Screen name="money" options={{ title: "Money", headerTransparent: false, animation: "none" }} />
                <Stack.Screen
                  name="thread/[account]/[thread]"
                  // unfolding pops the thread into the reader pane, and folding pushes it back, without a slide
                  options={({ route }) => ({ title: "", animation: (route.params as { instant?: string } | undefined)?.instant ? "none" : "default" })}
                />
                <Stack.Screen name="compose" options={{ presentation: "modal", headerTransparent: false }} />
                {/* Settings' grouped list insets itself under the system's bar, as in Apple's own Settings sheets */}
                <Stack.Screen name="settings" options={{ presentation: "modal", title: "Settings" }} />
                <Stack.Screen name="calendar" options={{ title: "Calendar", animation: "none" }} />
                {/* an event over the calendar, folded or unfolded: the grid keeps its whole width */}
                <Stack.Screen name="event" options={{ presentation: "formSheet", headerShown: false, sheetGrabberVisible: true, sheetAllowedDetents: [0.6, 1], sheetCornerRadius: 20 }} />
                <Stack.Screen name="new-event" options={{ presentation: "modal", headerTransparent: false }} />
                <Stack.Screen name="calendars" options={{ presentation: "modal", headerTransparent: false }} />
                {/* going to a date, from the calendar's title: a month, as tall as it is */}
                <Stack.Screen name="go-to" options={{ presentation: "formSheet", headerShown: false, sheetGrabberVisible: true, sheetAllowedDetents: "fitToContents", sheetCornerRadius: 20 }} />
              </Stack.Protected>
              <Stack.Protected guard={!paired}>
                <Stack.Screen name="pair" options={{ headerShown: false }} />
              </Stack.Protected>
            </Stack>
            {/* an attachment open in the viewer stays open across a fold, which swaps the reader under it */}
            {paired ? <ViewerHost /> : null}
          </ThemeProvider>
        </QueryClientProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}
