import type { InfiniteData } from "@tanstack/react-query";
import { router, Stack, useIsFocused, useNavigation } from "expo-router";
import { useHeaderHeight } from "expo-router/build/react-navigation/elements/Header/useHeaderHeight";
import { SymbolView } from "expo-symbols";
import { haptic } from "@/lib/haptics";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Dimensions, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { SearchBarCommands } from "react-native-screens";
import { Reader } from "@/components/Reader";
import { RecentSearches } from "@/components/RecentSearches";
import { ThreadList } from "@/components/ThreadList";
import { animatePicking } from "@/components/listGestures";
import { UndoPill } from "@/components/UndoPill";
import { explainOffline } from "@/components/offline";
import { C } from "@/components/theme";
import { actMany, queryClient, threadsKey, useAccounts, useThreads } from "@/lib/client";
import { useWidgetLink } from "@/lib/widget-links";
import { orderFor, type Page } from "@/lib/lists";
import { useConnection } from "@/lib/connection";
import { deleteDraftRows } from "@/lib/draftRows";
import { useRecentSearches } from "@/lib/recentSearches";
import { openDraft } from "@/lib/drafts";
import { useKeyboardHeight, useKeyboardPadding } from "@/lib/keyboard";
import { listColumnWidth, onSizeClassChange, parkedRoom, pillBottom, searchAtFoot, sizeClass as sizeClassOf } from "@/lib/layout";
import { unreadLabel } from "@/lib/format";
import { accountChoiceSubtitle, MAILBOXES, mailboxCount, mailboxTitle } from "@/lib/mailboxes";
import { dotImage } from "@/lib/dot";
import { shapeAt } from "@/lib/accountMark";
import { useWithoutColor } from "../../modules/tern-without-color";
import { useSession } from "@/lib/session";
import { covered, withRouteAbove } from "@/lib/stack";
import { bulkOffer, pickTitle } from "@/lib/select";
import { searchInput } from "@/lib/searchInput";
import { threadKey, type Action, type Thread } from "@/lib/types";
import { useSizeClass } from "@/lib/useSizeClass";
import { useThreadActions } from "@/lib/useThreadActions";
import { useShallow } from "zustand/react/shallow";
import { useUi } from "@/lib/ui";
import { usePlaces } from "@/components/PlaceButtons";

/**
 * The mail screen. Folded (compact width) it's the list, and a thread is pushed on top. Unfolded (regular width)
 * it's the list beside the reader. The list is the same component in both, so folding or unfolding keeps its
 * scroll position, and the open thread moves between the pane and the pushed screen without a slide.
 */
export default function Mail() {
  const { left, right, bottom } = useSafeAreaInsets();
  const { sizeClass, width } = useSizeClass();
  const navigation = useNavigation();
  const places = usePlaces("mail");
  const regular = sizeClass === "regular";
  const header = useHeaderHeight();
  // what Mail shows from the store, and the open thread only beside the list: opening one folded, or a pick, doesn't
  // draw the toolbars again
  const ui = useUi(
    useShallow((s) => ({
      view: s.view, account: s.account, query: s.query, unreadOnly: s.unreadOnly, picked: s.picked, selected: regular ? s.selected : null,
      setView: s.setView, setAccount: s.setAccount, setUnreadOnly: s.setUnreadOnly,
    })),
  );
  const accounts = useAccounts();
  const list = accounts.data?.accounts ?? [];
  const withoutColor = useWithoutColor();
  const noAccounts = !!accounts.data && !list.length;
  const labels = [...new Set((accounts.data?.labels ?? []).filter((l) => !ui.account || l.account_id === ui.account).map((l) => l.name))].sort();
  const actions = useThreadActions(regular ? ui.selected : null);
  const online = !useConnection((s) => s.offlineShown);
  const { fontScale } = useWindowDimensions();

  // Select: the picked threads, as the list has them, and what they offer done to all of them at once
  const picking = !!ui.picked;
  // the list's pages matter here only while picking: otherwise each page or live change would draw Mail again
  const threads = useThreads({ subscribed: picking });
  const pickedRows = useMemo(() => {
    if (!ui.picked) return [];
    const seen = new Set<string>();
    return (threads.data?.pages.flatMap((p) => p.threads) ?? []).filter((t) => ui.picked!.has(threadKey(t)) && !seen.has(threadKey(t)) && !!seen.add(threadKey(t)));
  }, [ui.picked, threads.data]);
  const offer = bulkOffer(pickedRows);
  const allKeys = () => (threads.data?.pages.flatMap((p) => p.threads) ?? []).map(threadKey);
  const allPicked = picking && pickedRows.length > 0 && pickedRows.length >= new Set(allKeys()).size;
  const endPicking = () => {
    animatePicking();
    useUi.getState().endPicking();
  };
  // picking in Drafts, the drafts are what's picked: Delete takes them and leaves their conversations (draftRows)
  const pickingDrafts = picking && ui.view === "drafts";
  // done to all of them, Select ends, as in Mail
  const bulk = (action: Action) => {
    if (!pickedRows.length) return;
    if (pickingDrafts) deleteDraftRows(pickedRows);
    else void actMany(pickedRows, action);
    endPicking();
  };

  const searchBar = useRef<SearchBarCommands>(null);
  // the search field up with nothing in it: Recent Searches shows over the list, as in Mail
  const [searching, setSearching] = useState(false);
  const [searchText, setSearchText] = useState("");
  const searchEmpty = !searchText.trim();
  // the field is out along the foot of the screen while it's up, and after the keyboard goes while anything is typed
  // in it, a stray space too; Cancel puts it back in the rail
  const searchOpen = searchAtFoot(searching, searchText);
  const [draftHeight, setDraftHeight] = useState(0);
  const [writing, setWriting] = useState(false);
  const editing = regular && !!ui.selected && !picking && writing;
  const focused = useIsFocused();
  const keyboard = useKeyboardHeight();
  const barBottom = searchOpen ? pillBottom({ left, right }, true, fontScale) : regular ? 20 : pillBottom({ left, right });
  const draftRoom = useAnimatedStyle(() => ({ marginBottom: parkedRoom(draftHeight, barBottom, bottom, keyboard.value, focused) }));
  const openThread = useCallback((t: Thread) => {
    // a search you found something with comes back under Recent Searches
    const query = useUi.getState().query;
    if (query) useRecentSearches.getState().add(query);
    // a draft in Drafts opens to be finished, as on the computer; beside the list, its conversation shows under it
    if (useUi.getState().view === "drafts") {
      if (sizeClassOf(Dimensions.get("window").width) === "regular") useUi.getState().select({ account: t.account_id, thread: t.thread_id });
      void openDraft(t.account_id, { threadId: t.thread_id });
      return;
    }
    // the chevrons step through the list as it shows now, as Mail's, while this thread's reader is open
    const ui = useUi.getState();
    ui.openFrom({ account: t.account_id, thread: t.thread_id }, orderFor(threadsKey(ui).join("\u0000"), queryClient.getQueryData<InfiniteData<Page>>(threadsKey(ui)), t));
    // a search's result opened beside the list: the keyboard goes, as Mail's, so it isn't over half the message (the
    // query and its results stay)
    searchBar.current?.blur();
    if (useUi.getState().threadPushed) return;
    if (sizeClassOf(Dimensions.get("window").width) === "compact") {
      useUi.getState().setThreadPushed(true);
      router.push({ pathname: "/thread/[account]/[thread]", params: { account: t.account_id, thread: t.thread_id } });
    }
  }, []);

  // opening where you were after iOS ended the app (lib/launch.ts): folded, the open thread is pushed over the list at
  // once, as it was; unfolded it's in the reader beside it already
  useEffect(() => {
    const s = useUi.getState();
    if (!s.selected || s.threadPushed || sizeClassOf(Dimensions.get("window").width) !== "compact") return;
    s.setThreadPushed(true);
    router.push({ pathname: "/thread/[account]/[thread]", params: { account: s.selected.account, thread: s.selected.thread, instant: "1" } });
  }, []);

  // folding with a thread in the reader pane pushes it, so it stays what you're looking at
  const last = useRef(sizeClass);
  useEffect(() => {
    if (last.current === sizeClass) return;
    last.current = sizeClass;
    const s = useUi.getState();
    if (onSizeClassChange(sizeClass, { selected: !!s.selected, threadPushed: s.threadPushed }) === "push" && s.selected) {
      s.setThreadPushed(true);
      const params = { account: s.selected.account, thread: s.selected.thread, instant: "1" };
      const state = navigation.getState();
      if (state && covered(state, "index")) {
        // a sheet is open (a reply being written): the thread goes under it, and the draft stays in front
        const route = { key: `thread-${Date.now()}`, name: "thread/[account]/[thread]", params };
        navigation.reset(withRouteAbove(state, "index", route) as Parameters<typeof navigation.reset>[0]);
      } else router.push({ pathname: "/thread/[account]/[thread]", params });
    }
  }, [sizeClass, navigation]);

  // a search runs once you pause typing, or at once on the keyboard's Search key (lib/searchInput)
  const search = useMemo(() => searchInput((q) => useUi.getState().setQuery(q)), []);
  useEffect(() => search.stop, [search]);
  useEffect(() => useWidgetLink.subscribe((next, previous) => {
    if (next.inbox === previous.inbox) return;
    search.stop();
    searchBar.current?.cancelSearch();
    setSearching(false);
    setSearchText("");
  }), [search]);
  // a recent search tapped: it runs at once, in the field, and the keyboard goes as with the Search key
  const runRecent = useCallback(
    (q: string) => {
      searchBar.current?.setText(q);
      setSearchText(q);
      search.submitted(q);
      useRecentSearches.getState().add(q);
      searchBar.current?.blur();
    },
    [search],
  );
  // switching Tern starts the list afresh (its Inbox, no query): the field's text goes too, with a search still waiting
  // on its pause, rather than standing over a list it no longer filters
  const token = useSession((s) => s.pairing?.token);
  const paired = useRef(token);
  useEffect(() => {
    if (paired.current === token) return;
    paired.current = token;
    search.stop();
    searchBar.current?.cancelSearch();
    setSearchText("");
    // another Tern's mail: the searches made in the last one aren't offered over it
    useRecentSearches.getState().clear();
  }, [token, search]);

  const unreadFilter = ui.view === "inbox" && !ui.query;
  const title = mailboxTitle(ui.view);
  const showActions = regular && actions.ready && !editing;
  const openSettings = () => router.push("/settings");

  return (
    <>
      {/* unfolded, a large title would push the reader pane down with it and jump as the list scrolls: the bar's own
          title instead, at a heading's size (Title 2), following the text size to where the bar still holds it */}
      <Stack.Screen
        options={{
          headerLargeTitle: !regular,
          headerTitleStyle: regular ? { fontSize: Math.round(22 * Math.min(fontScale, 1.5)), fontWeight: "700" } : undefined,
          title: picking ? pickTitle(pickedRows.length) : title,
          headerBackTitle: title,
        }}
      />
      <Stack.SearchBar
        ref={searchBar}
        placeholder="Search Mail"
        placement="integrated"
        autoCapitalize="none"
        onChangeText={(e) => {
          search.typed(e.nativeEvent.text);
          setSearchText(e.nativeEvent.text);
        }}
        onFocus={() => setSearching(true)}
        onBlur={() => setSearching(false)}
        onCancelButtonPress={() => {
          search.typed("");
          setSearchText("");
        }}
        // Search on the keyboard: the results now, not after the typing pause (the keyboard goes by itself)
        onSearchButtonPress={(e) => {
          search.submitted(e.nativeEvent.text);
          useRecentSearches.getState().add(e.nativeEvent.text);
        }}
      />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button hidden={!picking} onPress={() => (allPicked ? useUi.getState().setPicked(new Set()) : useUi.getState().setPicked(new Set(allKeys())))}>
          {allPicked ? "Deselect All" : "Select All"}
        </Stack.Toolbar.Button>
        {/* Mail, Calendar and Money first, where they are on Calendar and Money; the mailboxes after, a glass of their own */}
        {places.buttons(picking)}
        <Stack.Toolbar.Menu hidden={picking} separateBackground icon="tray.2" accessibilityLabel="Mailboxes">
          <Stack.Toolbar.Menu inline title="Mailboxes">
            {MAILBOXES.map((m) => (
              <Stack.Toolbar.MenuAction key={m.view} icon={m.icon} isOn={ui.view === m.view} subtitle={mailboxCount(m.view, accounts.data?.counts, ui.account)} onPress={() => ui.setView(m.view)}>
                {m.title}
              </Stack.Toolbar.MenuAction>
            ))}
          </Stack.Toolbar.Menu>
          {labels.length ? (
            <Stack.Toolbar.Menu title="Labels" icon="tag">
              {labels.map((l) => (
                <Stack.Toolbar.MenuAction key={l} icon="tag" isOn={ui.view === `label:${l}`} onPress={() => ui.setView(`label:${l}`)}>
                  {l}
                </Stack.Toolbar.MenuAction>
              ))}
            </Stack.Toolbar.Menu>
          ) : null}
          {list.length > 1 ? (
            <Stack.Toolbar.Menu inline title="Accounts">
              <Stack.Toolbar.MenuAction icon="person.2" isOn={!ui.account} onPress={() => ui.setAccount(null)} subtitle={accountChoiceSubtitle(ui.view, accounts.data?.counts, null)}>
                All Accounts
              </Stack.Toolbar.MenuAction>
              {/* each account in its own colour, as the list marks its rows, with what the mailbox in view holds for it */}
              {list.map((a, i) => (
                <Stack.Toolbar.MenuAction
                  key={a.id}
                  // with Differentiate Without Color on, the shape that marks the account's rows too (lib/accountMark)
                  icon={dotImage(a.color, withoutColor ? shapeAt(i) : "circle") ?? "person.crop.circle"}
                  isOn={ui.account === a.id}
                  onPress={() => ui.setAccount(a.id)}
                  subtitle={accountChoiceSubtitle(ui.view, accounts.data?.counts, a)}
                >
                  {a.email}
                </Stack.Toolbar.MenuAction>
              ))}
            </Stack.Toolbar.Menu>
          ) : null}
          {/* Find, across Mail, Calendar and Money, two taps from the list as it was from Tern's old menu: Search below is Mail's own */}
          <Stack.Toolbar.MenuAction icon="magnifyingglass" onPress={() => router.push("/find")}>Find</Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction icon="gearshape" onPress={openSettings}>Settings</Stack.Toolbar.MenuAction>
        </Stack.Toolbar.Menu>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        {/* the open thread's actions, in the bar while the reader is beside the list (the toolbar takes no fragments) */}
        <Stack.Toolbar.Button hidden={!picking} variant="done" onPress={endPicking}>
          Done
        </Stack.Toolbar.Button>
        {/* the rail holds nine buttons: offline beside an open thread, Trash goes to the top of More so that the offline
            button fits (else Search and New Message would drop into an overflow menu) */}
        <Stack.Toolbar.Button hidden={!showActions || picking || !online} icon={actions.inTrash ? "trash.slash" : "trash"} onPress={actions.trash} accessibilityLabel={actions.inTrash ? "Restore from Trash" : "Trash"} />
        {/* The inline action is the visible reply. The full composer and other mail actions stay in More. */}
        <Stack.Toolbar.Menu hidden={!showActions || picking} icon="ellipsis" accessibilityLabel="More">
          {!online ? (
            <Stack.Toolbar.MenuAction icon={actions.inTrash ? "trash.slash" : "trash"} onPress={actions.trash}>
              {actions.inTrash ? "Restore from Trash" : "Trash"}
            </Stack.Toolbar.MenuAction>
          ) : null}
          <Stack.Toolbar.MenuAction icon="arrowshape.turn.up.left" onPress={actions.reply}>Reply in Composer</Stack.Toolbar.MenuAction>
          {actions.canReplyAll ? (
            <Stack.Toolbar.MenuAction icon="arrowshape.turn.up.left.2" onPress={actions.replyAll}>Reply All</Stack.Toolbar.MenuAction>
          ) : null}
          <Stack.Toolbar.MenuAction icon="arrowshape.turn.up.right" onPress={actions.forward}>Forward</Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction icon={actions.starred ? "star.slash" : "star"} onPress={actions.star}>
            {actions.starred ? "Unstar" : "Star"}
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction icon={actions.unread ? "envelope.open" : "envelope.badge"} onPress={actions.unreadToggle}>
            {actions.unread ? "Mark as Read" : "Mark as Unread"}
          </Stack.Toolbar.MenuAction>
          {actions.inSpam ? (
            <Stack.Toolbar.MenuAction icon="checkmark.shield" onPress={actions.spam}>Not Spam</Stack.Toolbar.MenuAction>
          ) : (
            <Stack.Toolbar.MenuAction icon="xmark.bin" destructive onPress={actions.spam}>Report Spam</Stack.Toolbar.MenuAction>
          )}
        </Stack.Toolbar.Menu>
        {/* offline beside an open thread, its alert leads to Settings, as that's where to go when the computer is gone for good */}
        <Stack.Toolbar.Button
          hidden={online}
          icon="wifi.exclamationmark"
          tintColor={C.orange}
          onPress={() => explainOffline({ settings: showActions ? openSettings : undefined })}
          accessibilityLabel="Can't reach Tern"
          accessibilityHint="Shows why, and tries again"
        />
      </Stack.Toolbar>

      {/* the list is the first view on the screen, all the way down, so the large title collapses as it scrolls.
          The iPhone Duo keeps its bars in a rail along the right edge: keep the mail out from under it */}
      <View style={[styles.root, regular && styles.split, { paddingLeft: left, paddingRight: right }]} collapsable={false}>
        <Animated.View style={[regular ? { width: listColumnWidth(width) } : styles.fill, draftRoom]} collapsable={false}>
          <ThreadList onOpen={openThread} aboveKeyboard={!!draftHeight} writing={editing} />
          {searching && searchEmpty && !picking ? <RecentSearches onPick={runRecent} /> : null}
          {/* The unfolded title stays in place. Keep mail out of its translucent backdrop, including mid-drag,
              without moving the list or changing UIKit's insets when the Duo folds. */}
          {regular ? <View pointerEvents="none" style={[styles.heading, { height: header }]} /> : null}
        </Animated.View>
        {regular ? (
          <View style={styles.reader}>
            {picking ? (
              // the reader waits while you pick, saying how many it would act on, as Mail's on the iPad
              <KeyboardRoom>
                <SymbolView name={pickedRows.length ? "checkmark.circle" : "circle.dashed"} size={48} weight="light" tintColor={C.quaternary} />
                <Text style={styles.noneText}>{pickedRows.length ? `${pickedRows.length} Selected` : "Select Messages"}</Text>
              </KeyboardRoom>
            ) : ui.selected ? (
              <Reader account={ui.selected.account} thread={ui.selected.thread} split onWriting={setWriting} />
            ) : (
              <KeyboardRoom>
                <SymbolView name="envelope" size={48} weight="light" tintColor={C.quaternary} />
                <Text style={styles.noneText}>No Message Selected</Text>
              </KeyboardRoom>
            )}
          </View>
        ) : null}
      </View>
      {/* the bottom bar goes after the list: it renders a view of its own, and UIKit looks for the list along each
          first subview to collapse the large title as it scrolls */}
      <Stack.Toolbar>
        {/* picking: what to do to them all, Mark first (as Mail's), then the two that take them out of the list */}
        <Stack.Toolbar.Menu hidden={!picking || pickingDrafts} disabled={!pickedRows.length} title="Mark" icon="envelope.badge" accessibilityLabel="Mark">
          <Stack.Toolbar.MenuAction icon={offer.read === "read" ? "envelope.open" : "envelope.badge"} onPress={() => bulk(offer.read)}>
            {offer.read === "read" ? "Mark as Read" : "Mark as Unread"}
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction icon={offer.star === "star" ? "star" : "star.slash"} onPress={() => bulk(offer.star)}>
            {offer.star === "star" ? "Star" : "Unstar"}
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction icon="xmark.bin" destructive onPress={() => bulk("spam")}>
            Report Spam
          </Stack.Toolbar.MenuAction>
        </Stack.Toolbar.Menu>
        <Stack.Toolbar.Spacer hidden={!picking} />
        <Stack.Toolbar.Button hidden={!picking || pickingDrafts} disabled={!pickedRows.length} icon={offer.archive === "archive" ? "archivebox" : "tray.and.arrow.down"} accessibilityLabel={offer.archive === "archive" ? "Archive" : "Move to Inbox"} onPress={() => bulk(offer.archive)} />
        <Stack.Toolbar.Button hidden={!picking} disabled={!pickedRows.length} icon={pickingDrafts || offer.trash === "trash" ? "trash" : "trash.slash"} accessibilityLabel={pickingDrafts ? "Delete Drafts" : offer.trash === "trash" ? "Trash" : "Restore from Trash"} onPress={() => bulk(offer.trash)} />
        <Stack.Toolbar.Button
          hidden={picking}
          icon={ui.unreadOnly && unreadFilter ? "line.3.horizontal.decrease.circle.fill" : "line.3.horizontal.decrease.circle"}
          tintColor={C.label}
          disabled={!unreadFilter}
          accessibilityLabel={unreadLabel(ui.unreadOnly && unreadFilter)}
          accessibilityHint={!unreadFilter ? "Only in the Inbox" : ui.unreadOnly ? "Shows all mail" : "Shows only unread mail"}
          onPress={() => {
            haptic.select();
            ui.setUnreadOnly(!ui.unreadOnly);
          }}
        />
        <Stack.Toolbar.SearchBarSlot hidden={picking} />
        <Stack.Toolbar.Button
          hidden={picking}
          // a Tern with no account has nothing to send from: the list says to add one on the computer
          disabled={noAccounts}
          icon="square.and.pencil"
          accessibilityLabel="New Message"
          accessibilityHint={noAccounts ? "Add an account in Tern on your computer first" : undefined}
          onPress={() => router.push({ pathname: "/compose", params: { mode: "new" } })}
        >
          New Message
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      {/* unfolded, the bars are in the rail: the pill sits low in the list's column, not across the divider. A search
          open (focused, or its results still up) has its field along the foot instead: the pill sits over it */}
      <UndoPill
        reader={regular && !picking ? ui.selected : null}
        hideDraft={editing}
        onDraftHeight={setDraftHeight}
        bottom={barBottom}
        {...(regular ? { column: { left, width: listColumnWidth(width) } } : {})}
      />
    </>
  );
}

/** The reader pane's placeholder, centred in what the keyboard leaves of it: searching, it sat under the search field, half hidden. */
function KeyboardRoom({ children }: { children: React.ReactNode }) {
  return <Animated.View style={[styles.none, useKeyboardPadding()]}>{children}</Animated.View>;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  split: { flexDirection: "row" },
  heading: { position: "absolute", top: 0, left: 0, right: 0, backgroundColor: C.bg },
  fill: { flex: 1 },
  reader: { flex: 1, borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: C.separator },
  // at the accessibility sizes the words wrap, centred within the pane, rather than run out of its left-hand side
  none: { flex: 1, alignItems: "center", justifyContent: "center", gap: 10, paddingHorizontal: 24, backgroundColor: C.bg },
  noneText: { fontSize: 17, color: C.secondary, fontWeight: "500", textAlign: "center" },
});
