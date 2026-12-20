import { haptic } from "@/lib/haptics";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, LayoutAnimation, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
// Gesture Handler's list, so its scroll waits for two fingers to be a pick or not (see listGestures)
import { FlatList, GestureDetector, RefreshControl } from "react-native-gesture-handler";
import Animated from "react-native-reanimated";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { api, threadsKey, useAccounts, useThread, useThreads, useToast } from "@/lib/client";
import { listWaiting, useConnection, WAIT_SAID_MS } from "@/lib/connection";
import { useKeyboardPadding } from "@/lib/keyboard";
import { useSession } from "@/lib/session";
import { searchTerms } from "@/lib/highlight";
import { animatesRowChange, footOf, heldOpen, refreshFailure, refreshWait, startsAtTop, TRYING_MS, withOpen, type Shown } from "@/lib/lists";
import { prefetchThreads } from "@/lib/prefetch";
import { swiped } from "@/lib/row";
import { previewSize } from "@/lib/rowMenu";
import { focusDue, removalFocus } from "@/lib/rowFocus";
import { shapeAt } from "@/lib/accountMark";
import { emptyCopy, mailboxTitle, noMailYet, placeOf, searchScope, stillListed } from "@/lib/mailboxes";
import { threadKey, type Thread } from "@/lib/types";
import { useShallow } from "zustand/react/shallow";
import { useUi } from "@/lib/ui";
import { useDensity } from "@/lib/useDensity";
import { useToday } from "@/lib/useToday";
import { zeroUnread } from "@/lib/zeroUnread";
import { Empty } from "./EmptyState";
import { ZeroUnread } from "./ZeroUnread";
import { useListGestures } from "./listGestures";
import { focusRow, ThreadRow } from "./ThreadRow";
import { C } from "./theme";

/** After the gap closes (`collapse`) and VoiceOver has said what was done (UndoPill's "Archived"). */
const FOCUS_AFTER_MS = 600;

const collapse = () => LayoutAnimation.configureNext(LayoutAnimation.create(200, "easeInEaseOut", "opacity"));

/**
 * The unified list: every account's threads in one, newest first, with each account's colour when they're mixed.
 * In Unread, the thread you opened stays listed while it's open and collapses out once you move on.
 */
type ListProps = { onOpen: (t: Thread) => void; aboveKeyboard: boolean; writing: boolean };
export const ThreadList = memo(function ThreadList(props: ListProps) {
  // the list's own safe area: what of it the header above and the bars below cover, as the list's scroll view sees it
  return (
    <SafeAreaProvider style={styles.fill}>
      <List {...props} />
    </SafeAreaProvider>
  );
});

function List({ onOpen, aboveKeyboard, writing }: ListProps) {
  const q = useThreads();
  const accounts = useAccounts();
  const { selected, account, view, unreadOnly, query, picked } = useUi(useShallow((s) => ({ selected: s.selected, account: s.account, view: s.view, unreadOnly: s.unreadOnly, query: s.query, picked: s.picked })));
  const picking = !!picked;
  const lines = useDensity((s) => s.lines);
  const [refreshing, setRefreshing] = useState(false);

  // the open thread, held so the Unread view keeps showing it after it's read
  const unreadList = view === "inbox" && unreadOnly && !query;
  const current = unreadList ? selected : null;
  const latest = useThread(current?.account, current?.thread).data?.thread;
  const held = useRef<Thread | null>(null);
  const rows = useMemo(() => {
    const all = q.data?.pages.flatMap((p) => p.threads) ?? [];
    const seen = new Set<string>();
    const sel = selected && `${selected.account}:${selected.thread}`;
    const deduped = all.filter((t) => (seen.has(threadKey(t)) ? false : (seen.add(threadKey(t)), true)));
    // In Unread, a thread marked read stays listed only while it is the open thread; once unselected, drop it without
    // requiring a redundant network refetch of the Unread list.
    const list = unreadList ? deduped.filter((t) => t.unread > 0 || threadKey(t) === sel) : deduped;
    const found = sel ? list.find((t) => threadKey(t) === sel) : undefined;
    if (found) {
      held.current = found;
      return list;
    }
    // in Unread, the open thread stays listed: the one you read here, or one opened again (an Undo) that's read
    held.current = heldOpen(unreadList, sel, held.current, () => latest && stillListed(view, latest, false) ? latest : null);
    return withOpen(list, held.current, latest);
  }, [q.data, selected, unreadList, view, latest]);

  const selKey = selected ? `${selected.account}:${selected.thread}` : null;
  const scope = threadsKey({ view, account, unreadOnly, query }).join("\u0000");
  const gestures = useListGestures(rows, selKey, scope);

  // a row the actions rotor archived or deleted: VoiceOver goes on to the row in its place once the gap has closed
  // (lib/rowFocus), rather than back to the top of the screen
  const keys = useRef<string[]>([]);
  const focusing = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    const now = rows.map(threadKey);
    const move = removalFocus(keys.current, now);
    keys.current = now;
    if (!move) return;
    // not called off by the rows changing again: the refresh Tern's live event brings lands well inside the wait.
    // Where it goes is settled then: an action that failed and put the row back leaves VoiceOver on that row.
    clearTimeout(focusing.current);
    focusing.current = setTimeout(() => focusRow(focusDue(move, keys.current)), FOCUS_AFTER_MS);
  }, [rows]);
  useEffect(() => () => clearTimeout(focusing.current), []);

  const shown: Shown = { list: scope, loaded: !!q.data, pages: q.data?.pages.length ?? 0, count: rows.length };
  const was = useRef(shown);
  // configured in the render that changes the rows, so it's set before React commits them: from an effect (after the
  // commit) it raced the native mount, and an archive's rows below jumped up in a frame instead of closing the gap
  if (animatesRowChange(was.current, shown)) collapse();
  useEffect(() => {
    if (startsAtTop(was.current, shown)) gestures.toTop();
    was.current = shown;
  }, [shown.list, shown.loaded, shown.pages, shown.count]); // eslint-disable-line react-hooks/exhaustive-deps

  // the foot of the list: a page that didn't load keeps its row's place until the next one lands (lib/lists footOf)
  const stuck = useRef<{ list: string; pages: number } | null>(null);
  const [trying, setTrying] = useState(false);
  const foot = footOf(
    { pages: q.data?.pages.length ?? 0, hasNext: q.hasNextPage, fetchingNext: q.isFetchingNextPage, nextFailed: q.isFetchNextPageError, failed: q.isError, fetching: q.isFetching, trying },
    stuck.current?.list === shown.list ? stuck.current.pages : null,
  );
  stuck.current = foot.stuck === null ? null : { list: shown.list, pages: foot.stuck };
  useEffect(() => {
    if (foot.fetchNext) void q.fetchNextPage();
  }, [foot.fetchNext]); // eslint-disable-line react-hooks/exhaustive-deps
  const tryAgain = useCallback(async () => {
    setTrying(true);
    const [r] = await Promise.all([q.fetchNextPage(), new Promise((done) => setTimeout(done, TRYING_MS))]);
    setTrying(false);
    if (r.isError) haptic.error();
  }, [q]);

  // from the accounts alone, not the whole answer: its counts change as mail is read, and every row would draw again
  const owned = accounts.data?.accounts;
  const colors = useMemo(() => (owned && owned.length > 1 && !account ? new Map(owned.map((a, i) => [a.id, { ...a, shape: shapeAt(i) }])) : null), [owned, account]);
  const mine = useMemo(() => owned?.map((a) => a.email) ?? [], [owned]);
  const mineSet = useMemo(() => new Set(mine.map((e) => e.toLowerCase())), [mine]);
  const me = owned?.length === 1 ? owned[0].email : undefined;
  const scoped = owned?.find((a) => a.id === account);

  // a search's words, marked in its results
  const terms = useMemo(() => (query ? searchTerms(query) : undefined), [query]);
  // a search through all your mail says where each result is (Inbox, Archived, Trash, a label), as Mail's does
  const places = useMemo(() => {
    if (!query || searchScope(view) !== "all") return null;
    const names = new Map((accounts.data?.labels ?? []).map((l) => [`${l.account_id}:${l.id}`, l.name]));
    return (t: Thread) => placeOf(t, (id) => names.get(`${t.account_id}:${id}`));
  }, [query, view, accounts.data]);

  // a pull that can't reach Tern says so, rather than spinning and putting back the same list as if it were current
  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    haptic.pulled();
    // Tern answers this ask at once: one that doesn't answer in a few seconds means it's out of reach, said at once
    const failed = await refreshFailure(
      () => api.syncAll(refreshWait(useConnection.getState().online)),
      async () => {
        const [list] = await Promise.all([q.refetch(), accounts.refetch()]);
        if (list.isError) throw list.error;
      },
    );
    setRefreshing(false);
    if (failed) {
      useToast.getState().show(failed);
      haptic.error();
    }
  }, [q, accounts]);

  const { fontScale, width, height } = useWindowDimensions();
  const previewCardSize = useMemo(() => previewSize(width, height), [width, height]);
  // back after a night away, yesterday's mail says "Yesterday", not the time it came
  const today = useToday();
  const todayDate = useMemo(() => new Date(today), [today]);

  // Quietly warm the top visible threads after the list settles so opening a top email avoids a network spinner.
  const topIds = rows.slice(0, 6).map(threadKey).join(",");
  useEffect(() => {
    if (!rows.length || q.isPlaceholderData || query) return;
    return prefetchThreads(rows, { limit: 6, concurrency: 2, delayMs: 450 });
  }, [topIds, q.isPlaceholderData, query]); // eslint-disable-line react-hooks/exhaustive-deps

  const renderItem = useCallback(
    ({ item }: { item: Thread }) => {
      const a = colors?.get(item.account_id);
      const place = places?.(item);
      return (
        <ThreadRow
          thread={item}
          selected={threadKey(item) === selKey}
          accountColor={a?.color ?? null}
          accountEmail={a?.email}
          accountShape={a?.shape}
          me={me}
          place={place?.text}
          placeIcon={place?.icon}
          fontScale={fontScale}
          onPress={onOpen}
          lines={lines}
          mine={mine}
          mineSet={mineSet}
          previewCardSize={previewCardSize}
          picking={picking}
          picked={!!picked?.has(threadKey(item))}
          today={today}
          todayDate={todayDate}
          terms={terms}
        />
      );
    },
    [selKey, colors, me, places, fontScale, onOpen, lines, mine, mineSet, previewCardSize, picking, picked, today, todayDate, terms],
  );

  // the open thread stays in view as it changes from outside the list: an archive opening the next, the reader's
  // arrows, an Undo opening it again. Beside the reader you see the row you're on; folded, Back lands on it
  useEffect(() => {
    if (selKey) gestures.reveal(selKey);
  }, [selKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // The list scrolls under the see-through header and bars. An empty list's message sits over it, in the part left
  // between them, rather than in it: centred in what you see, and still while you drag. The list under it still
  // pulls to refresh, with nothing in it to move or to show a scroll bar for.
  const insets = useSafeAreaInsets();
  const keyboardRoom = useKeyboardPadding();

  // nothing to show yet (no mail kept from the last launch, or a mailbox not opened before): after a moment it says
  // which computer it's waiting for, and once that's known not to answer, why, and that the mail comes by itself
  const offlineShown = useConnection((s) => s.offlineShown);
  const server = useSession((s) => s.pairing?.server ?? "");
  const waiting = rows.length === 0 && (q.isPending || q.isError);
  const [waitedLong, setWaitedLong] = useState(false);
  useEffect(() => {
    setWaitedLong(false);
    if (!waiting) return;
    const t = setTimeout(() => setWaitedLong(true), WAIT_SAID_MS);
    return () => clearTimeout(t);
  }, [waiting, shown.list]);

  const emptyMessage = () => {
    const wait = listWaiting({ pending: q.isPending, error: q.error, offlineShown, waitedLong, server });
    if (wait?.kind === "waiting")
      return (
        <View style={styles.center} accessible accessibilityLabel={wait.line ?? "Loading mail"}>
          <ActivityIndicator />
          {wait.line ? <Text style={styles.waitLine}>{wait.line}</Text> : null}
        </View>
      );
    if (wait) return <Empty icon={wait.kind === "unreachable" ? "wifi.exclamationmark" : "exclamationmark.triangle"} title={wait.title} line={wait.line} />;
    // a Tern with no account yet, or only accounts on their first sync: no mailbox's own words would be true
    const first = noMailYet(owned);
    if (first) return <Empty {...first} />;
    // the last search had nothing, and this one's results aren't in yet: not "No Results" for words not looked for
    if (query && q.isPlaceholderData)
      return (
        <View style={styles.center} accessible accessibilityLabel="Searching">
          <ActivityIndicator />
        </View>
      );
    if (query) return <Empty icon="magnifyingglass" title="No Results" line={`Nothing in ${mailboxTitle(searchScope(view))} matches “${query}”.`} />;
    if (view === "inbox" && unreadOnly) {
      const zero = zeroUnread({ accounts: owned, account, offline: offlineShown, listedAt: q.dataUpdatedAt });
      if (zero.kind === "checking") return null;
      return zero.kind === "caught-up" ? <ZeroUnread /> : <Empty icon="envelope.open" title={zero.title} line={zero.line} />;
    }
    if (view === "inbox") return <Empty icon="tray" title="Inbox Zero" line="Nothing left in your inbox." />;
    return <Empty {...emptyCopy(view)} />;
  };

  return (
    <View style={styles.fill}>
      <GestureDetector gesture={gestures.gesture}>
      {/* the detector's own view is display: contents, which takes the rows out of the accessibility tree (VoiceOver
          reaches no mail); a real view between keeps them in it */}
      <View style={styles.fill} collapsable={false}>
      <FlatList
        ref={gestures.listRef}
        data={rows}
        // picking (two fingers dragging down the rows) and pinching hold the list still under the fingers
        scrollEnabled={gestures.scrollEnabled}
        requireToFail={gestures.pick}
        onScroll={gestures.onScroll}
        // a row's swipe buttons go once the list moves, as in Mail
        onScrollBeginDrag={() => { gestures.releaseAnchor(); swiped.closeOpen(); }}
        onContentSizeChange={gestures.onContentSizeChange}
        // the gestures' jumps are bounded by the list's real ends, under the bars (see useListGestures)
        scrollToOverflowEnabled
        scrollEventThrottle={16}
        CellRendererComponent={gestures.Cell}
        keyExtractor={threadKey}
        renderItem={renderItem}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps={writing ? "handled" : "never"}
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={rows.length > 0}
        onEndReachedThreshold={0.6}
        // a page that failed waits for Try Again, rather than asking again each time the end comes into view
        onEndReached={() => q.hasNextPage && !q.isFetchingNextPage && !q.isFetchNextPageError && void q.fetchNextPage()}
        // what the list is: the account it's scoped to, and while you search, where the results are from. Folded,
        // iOS hides the title bar while the search field is up, so this is the only place that still says it
        ListHeaderComponent={
          scoped || (query && rows.length) ? (
            <View style={styles.scopeRow}>
              <Text style={styles.scope} numberOfLines={1} accessibilityRole="header">
                {query && rows.length ? `Results in ${mailboxTitle(searchScope(view))}${scoped ? " · " : ""}` : null}
                {scoped ? (
                  <>
                    <Text style={{ color: scoped.color }}>● </Text>
                    {scoped.email}
                  </>
                ) : null}
              </Text>
              {/* the rows are the last search's until this one's come: a small spinner says the list is about to change */}
              {query && q.isPlaceholderData ? <ActivityIndicator size="small" style={styles.scopeBusy} accessibilityLabel="Searching" /> : null}
            </View>
          ) : undefined
        }
        ListFooterComponent={
          foot.foot === "loading" ? (
            <ActivityIndicator style={styles.more} />
          ) : foot.foot !== "none" && rows.length ? (
            // the next page didn't come: say so where you're looking, with a way to ask again; asking again (or Tern
            // answering again) shows the spinner in the row's place, so nothing above it moves
            <View style={styles.more} accessibilityRole={foot.foot === "failed" ? "alert" : undefined}>
              <View style={[styles.moreBody, foot.foot === "held" && styles.gone]} importantForAccessibility={foot.foot === "held" ? "no-hide-descendants" : "auto"} accessibilityElementsHidden={foot.foot === "held"}>
                <Text style={styles.moreText}>Couldn't load more mail.</Text>
                <Pressable onPress={tryAgain} disabled={foot.foot === "held"} hitSlop={12} accessibilityRole="button" style={({ pressed }) => pressed && { opacity: 0.4 }}>
                  <Text style={styles.retry}>Try Again</Text>
                </Pressable>
              </View>
              {foot.foot === "held" ? <ActivityIndicator style={StyleSheet.absoluteFill} accessibilityLabel="Loading more mail" /> : null}
            </View>
          ) : undefined
        }
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
        initialNumToRender={12}
        maxToRenderPerBatch={8}
        updateCellsBatchingPeriod={30}
        windowSize={7}
        style={{ backgroundColor: C.bg, marginBottom: insets.bottom }}
      />
      </View>
      </GestureDetector>
      {/* a search's keyboard covers the bottom, with the search field just above it (about as tall as the bars): the list
          runs to the screen's foot, so the keyboard's whole height on top of the bottom inset */}
      <Animated.View style={[styles.over, { top: insets.top, bottom: insets.bottom }, !aboveKeyboard && keyboardRoom]}>
        {rows.length === 0 ? emptyMessage() : null}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  // touches go through to the list, so a pull still refreshes
  over: { position: "absolute", left: 0, right: 0, pointerEvents: "none" },
  center: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 32, gap: 12 },
  waitLine: { fontSize: 15, color: C.secondary, textAlign: "center" },
  scopeRow: { flexDirection: "row", alignItems: "center", paddingHorizontal: 28, paddingTop: 2, paddingBottom: 6 },
  scope: { flexShrink: 1, fontSize: 13, color: C.secondary },
  scopeBusy: { marginLeft: 8, transform: [{ scale: 0.75 }] },
  more: { alignItems: "center", paddingVertical: 20, paddingHorizontal: 28 },
  moreBody: { alignItems: "center", gap: 6 },
  gone: { opacity: 0 },
  moreText: { fontSize: 15, color: C.secondary, textAlign: "center" },
  retry: { fontSize: 15, fontWeight: "600", color: C.tint },
});
