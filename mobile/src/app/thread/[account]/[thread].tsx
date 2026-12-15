import { router, Stack, useLocalSearchParams, useNavigation, useRoute } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Reader } from "@/components/Reader";
import { C } from "@/components/theme";
import { UndoPill } from "@/components/UndoPill";
import { usePlaces } from "@/components/PlaceButtons";
import { onSizeClassChange } from "@/lib/layout";
import { withoutRoute } from "@/lib/stack";
import { useUi } from "@/lib/ui";
import { useSizeClass } from "@/lib/useSizeClass";
import { useThreadActions } from "@/lib/useThreadActions";

/** A thread on its own screen, folded. Unfolding pops it, and the reader pane beside the list shows it. */
export default function ThreadScreen() {
  const { left, right } = useSafeAreaInsets();
  const { account, thread } = useLocalSearchParams<{ account: string; thread: string }>();
  const { sizeClass } = useSizeClass();
  const navigation = useNavigation();
  const route = useRoute();
  const selected = useUi((s) => s.selected);
  const sel = selected ?? { account, thread };
  const actions = useThreadActions(sel);
  const places = usePlaces("mail");
  const unfolding = useRef(false);
  const [writing, setWriting] = useState(false);

  useEffect(() => {
    useUi.getState().setThreadPushed(true);
    return () => {
      useUi.getState().setThreadPushed(false);
      // Back (or a swipe back) closes the thread; unfolding keeps it open in the pane
      if (!unfolding.current) useUi.getState().select(null);
    };
  }, []);

  useEffect(() => {
    if (onSizeClassChange(sizeClass, { selected: true, threadPushed: true }) !== "pop") return;
    unfolding.current = true;
    navigation.setOptions({ animation: "none" });
    // only this screen leaves: a sheet open above it (a reply being written) stays where it is
    const state = navigation.getState();
    if (state) navigation.reset(withoutRoute(state, route.key) as Parameters<typeof navigation.reset>[0]);
  }, [sizeClass, navigation, route.key]);

  // archiving or deleting from here opens the next thread in its place (lib/client's act), as in Mail; after the
  // last one there's none, and it goes back to the list
  const wasOpen = useRef(false);
  useEffect(() => {
    if (selected) wasOpen.current = true;
    else if (wasOpen.current && navigation.isFocused() && router.canGoBack()) router.back();
  }, [selected]);

  return (
    <>
      <Stack.Screen options={{ title: "", headerLargeTitle: false, headerBackVisible: true }} />
      {/* Mail, Calendar and Money one tap each, as on the list: folding with Calendar open puts this thread under it */}
      <Stack.Toolbar placement="left">{places.buttons()}</Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel="More">
          {/* The reader itself starts the common reply. Less frequent actions stay available without an
              extra cluster beside the keyboard or a second visible Reply control. */}
          <Stack.Toolbar.Menu inline>
            <Stack.Toolbar.MenuAction icon="arrowshape.turn.up.left" onPress={actions.reply}>Reply in Composer</Stack.Toolbar.MenuAction>
            {actions.canReplyAll ? (
              <Stack.Toolbar.MenuAction icon="arrowshape.turn.up.left.2" onPress={actions.replyAll}>Reply All</Stack.Toolbar.MenuAction>
            ) : null}
            <Stack.Toolbar.MenuAction icon="arrowshape.turn.up.right" onPress={actions.forward}>Forward</Stack.Toolbar.MenuAction>
          </Stack.Toolbar.Menu>
          <Stack.Toolbar.Menu inline>
            <Stack.Toolbar.MenuAction icon={actions.unread ? "envelope.open" : "envelope.badge"} onPress={actions.unreadToggle}>
              {actions.unread ? "Mark as Read" : "Mark as Unread"}
            </Stack.Toolbar.MenuAction>
            <Stack.Toolbar.MenuAction icon={actions.starred ? "star.slash" : "star"} onPress={actions.star}>
              {actions.starred ? "Unstar" : "Star"}
            </Stack.Toolbar.MenuAction>
          </Stack.Toolbar.Menu>
          <Stack.Toolbar.MenuAction icon="square.and.pencil" onPress={() => router.push({ pathname: "/compose", params: { mode: "new" } })}>New Message</Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction icon={actions.inTrash ? "trash.slash" : "trash"} destructive={!actions.inTrash} onPress={actions.trash}>
            {actions.inTrash ? "Restore from Trash" : "Trash"}
          </Stack.Toolbar.MenuAction>
          {/* a thread opened from Spam offers to take it back out */}
          {actions.inSpam ? (
            <Stack.Toolbar.MenuAction icon="checkmark.shield" onPress={actions.spam}>
              Not Spam
            </Stack.Toolbar.MenuAction>
          ) : (
            <Stack.Toolbar.MenuAction icon="xmark.bin" destructive onPress={actions.spam}>
              Report Spam
            </Stack.Toolbar.MenuAction>
          )}
        </Stack.Toolbar.Menu>
      </Stack.Toolbar>
      <View style={{ flex: 1, backgroundColor: C.bg, paddingLeft: left, paddingRight: right }}>
        <Reader account={sel.account} thread={sel.thread} onWriting={setWriting} />
      </View>
      <UndoPill reader={sel} hideDraft={writing} bottom={writing ? undefined : 68} />
    </>
  );
}
