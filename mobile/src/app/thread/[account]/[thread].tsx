import { router, Stack, useLocalSearchParams, useNavigation, useRoute } from "expo-router";
import { useEffect, useRef } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Reader } from "@/components/Reader";
import { C } from "@/components/theme";
import { UndoPill } from "@/components/UndoPill";
import { onSizeClassChange } from "@/lib/layout";
import { withoutRoute } from "@/lib/stack";
import { useUi } from "@/lib/ui";
import { useSizeClass } from "@/lib/useSizeClass";
import { useNeighbours } from "@/lib/useNeighbours";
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
  const near = useNeighbours(sel);
  const unfolding = useRef(false);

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
      <Stack.Screen options={{ title: "", headerLargeTitle: false }} />
      <Stack.Toolbar placement="right">
        {/* the thread above and below in the list, as Mail's chevrons */}
        <Stack.Toolbar.Button icon="chevron.up" disabled={!near.hasPrev} onPress={near.up} accessibilityLabel="Previous Message" />
        <Stack.Toolbar.Button icon="chevron.down" disabled={!near.hasNext} onPress={near.down} accessibilityLabel="Next Message" />
        <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel="More">
          <Stack.Toolbar.MenuAction icon={actions.unread ? "envelope.open" : "envelope.badge"} onPress={actions.unreadToggle}>
            {actions.unread ? "Mark as Read" : "Mark as Unread"}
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
      <Stack.Toolbar>
        <Stack.Toolbar.Button icon={actions.inInbox ? "archivebox" : "tray.and.arrow.down"} onPress={actions.archive} accessibilityLabel={actions.inInbox ? "Archive" : "Move to Inbox"} />
        <Stack.Toolbar.Button icon={actions.inTrash ? "trash.slash" : "trash"} onPress={actions.trash} accessibilityLabel={actions.inTrash ? "Restore from Trash" : "Trash"} />
        <Stack.Toolbar.Spacer />
        <Stack.Toolbar.Button icon={actions.starred ? "star.fill" : "star"} onPress={actions.star} accessibilityLabel={actions.starred ? "Unstar" : "Star"} />
        <Stack.Toolbar.Menu icon="arrowshape.turn.up.left" accessibilityLabel="Reply">
          <Stack.Toolbar.MenuAction icon="arrowshape.turn.up.left" onPress={actions.reply}>Reply</Stack.Toolbar.MenuAction>
          {actions.canReplyAll ? (
            <Stack.Toolbar.MenuAction icon="arrowshape.turn.up.left.2" onPress={actions.replyAll}>Reply All</Stack.Toolbar.MenuAction>
          ) : null}
          <Stack.Toolbar.MenuAction icon="arrowshape.turn.up.right" onPress={actions.forward}>Forward</Stack.Toolbar.MenuAction>
        </Stack.Toolbar.Menu>
        <Stack.Toolbar.Button icon="square.and.pencil" onPress={() => router.push({ pathname: "/compose", params: { mode: "new" } })} accessibilityLabel="New Message" />
      </Stack.Toolbar>
      <View style={{ flex: 1, backgroundColor: C.bg, paddingLeft: left, paddingRight: right }}>
        <Reader account={sel.account} thread={sel.thread} />
      </View>
      <UndoPill />
    </>
  );
}
