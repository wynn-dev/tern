import * as Haptics from "expo-haptics";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, FlatList, KeyboardAvoidingView, LayoutAnimation, RefreshControl, StyleSheet, useWindowDimensions, View } from "react-native";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { api, queryClient, threadsKey, useAccounts, useThreads, useToast } from "@/lib/client";
import { sizeClass } from "@/lib/layout";
import { animatesRowChange, refreshFailure, withOpen, type Shown } from "@/lib/lists";
import { emptyCopy, mailboxTitle, searchScope, stillListed } from "@/lib/mailboxes";
import { threadKey, type Thread } from "@/lib/types";
import { useUi } from "@/lib/ui";
import { Empty } from "./EmptyState";
import { ThreadRow } from "./ThreadRow";
import { C } from "./theme";

/** The open thread as the reader has it, if it belongs in this mailbox read or not (Unread lists it while it's open). */
function openThread(sel: { account: string; thread: string }, view: string): Thread | null {
  const t = queryClient.getQueryData<{ thread: Thread }>(["thread", sel.account, sel.thread])?.thread;
  return t && stillListed(view, t, false) ? t : null;
}

const collapse = () => LayoutAnimation.configureNext(LayoutAnimation.create(200, "easeInEaseOut", "opacity"));

/**
 * The unified list: every account's threads in one, newest first, with each account's colour when they're mixed.
 * In Unread, the thread you opened stays listed while it's open and collapses out once you move on.
 */
export function ThreadList({ onOpen }: { onOpen: (t: Thread) => void }) {
  // the list's own safe area: what of it the header above and the bars below cover, as the list's scroll view sees it
  return (
    <SafeAreaProvider style={styles.fill}>
      <List onOpen={onOpen} />
    </SafeAreaProvider>
  );
}

function List({ onOpen }: { onOpen: (t: Thread) => void }) {
  const q = useThreads();
  const accounts = useAccounts();
  const { selected, account, view, unreadOnly, query } = useUi();
  const [refreshing, setRefreshing] = useState(false);

  // the open thread, held so the Unread view keeps showing it after it's read
  const unreadList = view === "inbox" && unreadOnly && !query;
  const held = useRef<Thread | null>(null);
  const rows = useMemo(() => {
    const all = q.data?.pages.flatMap((p) => p.threads) ?? [];
    const seen = new Set<string>();
    const list = all.filter((t) => (seen.has(threadKey(t)) ? false : (seen.add(threadKey(t)), true)));
    const sel = selected && `${selected.account}:${selected.thread}`;
    const found = sel ? list.find((t) => threadKey(t) === sel) : undefined;
    if (found) {
      held.current = found;
      return list;
    }
    // in Unread, the open thread stays listed: the one you read here, or one opened again (an Undo) that's read
    held.current = held.current && sel === threadKey(held.current) ? held.current : unreadList && selected ? openThread(selected, view) : null;
    return withOpen(list, held.current);
  }, [q.data, selected, unreadList, view]);

  const shown: Shown = { list: threadsKey({ view, account, unreadOnly, query }).join("\u0000"), loaded: !!q.data, count: rows.length };
  const was = useRef(shown);
  useEffect(() => {
    if (animatesRowChange(was.current, shown)) collapse();
    was.current = shown;
  }, [shown.list, shown.loaded, shown.count]); // eslint-disable-line react-hooks/exhaustive-deps

  const colors = useMemo(() => {
    const list = accounts.data?.accounts ?? [];
    return list.length > 1 && !account ? new Map(list.map((a) => [a.id, a])) : null;
  }, [accounts.data, account]);
  const me = useMemo(() => (accounts.data?.accounts.length === 1 ? accounts.data.accounts[0].email : undefined), [accounts.data]);

  // a pull that can't reach Tern says so, rather than spinning and putting back the same list as if it were current
  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    void Haptics.selectionAsync();
    const failed = await refreshFailure(
      () => api.syncAll(),
      async () => {
        const [list] = await Promise.all([q.refetch(), accounts.refetch()]);
        if (list.isError) throw list.error;
      },
    );
    setRefreshing(false);
    if (failed) {
      useToast.getState().show(failed);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    }
  }, [q, accounts]);

  const selKey = selected ? `${selected.account}:${selected.thread}` : null;
  const { width, fontScale } = useWindowDimensions();
  const pushes = sizeClass(width) === "compact";
  const renderItem = useCallback(
    ({ item }: { item: Thread }) => {
      const a = colors?.get(item.account_id);
      return <ThreadRow thread={item} selected={threadKey(item) === selKey} accountColor={a?.color ?? null} accountEmail={a?.email} me={me} pushes={pushes} fontScale={fontScale} onPress={onOpen} />;
    },
    [selKey, colors, me, pushes, fontScale, onOpen],
  );

  // The list scrolls under the see-through header and bars. An empty list's message sits over it, in the part left
  // between them, rather than in it: centred in what you see, and still while you drag. The list under it still
  // pulls to refresh, with nothing in it to move or to show a scroll bar for.
  const insets = useSafeAreaInsets();

  const emptyMessage = () => {
    if (q.isPending) return <View style={styles.center}><ActivityIndicator /></View>;
    if (q.isError) return <Empty icon="wifi.exclamationmark" title="Can't load mail" line={q.error.message} />;
    if (query) return <Empty icon="magnifyingglass" title="No Results" line={`Nothing in ${mailboxTitle(searchScope(view))} matches “${query}”.`} />;
    if (view === "inbox" && unreadOnly) return <Empty icon="checkmark.circle" title="Zero unread" line="You've read everything in your inbox." tint={C.label} />;
    if (view === "inbox") return <Empty icon="tray" title="Inbox zero" line="Nothing left in your inbox." />;
    return <Empty {...emptyCopy(view)} />;
  };

  return (
    <View style={styles.fill}>
      <FlatList
        data={rows}
        keyExtractor={threadKey}
        renderItem={renderItem}
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="on-drag"
        ItemSeparatorComponent={Separator}
        showsVerticalScrollIndicator={rows.length > 0}
        onEndReachedThreshold={0.6}
        onEndReached={() => q.hasNextPage && !q.isFetchingNextPage && void q.fetchNextPage()}
        ListFooterComponent={q.isFetchingNextPage ? <ActivityIndicator style={{ margin: 16 }} /> : undefined}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
        initialNumToRender={14}
        windowSize={11}
        style={{ backgroundColor: C.bg }}
      />
      {/* a search's keyboard covers the bottom, with the search field just above it (about as tall as the bars). Always
          mounted, so it has heard the keyboard come up even when the list only empties after (a search typed to no match). */}
      <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={insets.bottom} style={[styles.over, { top: insets.top, bottom: insets.bottom }]}>
        {rows.length === 0 ? emptyMessage() : null}
      </KeyboardAvoidingView>
    </View>
  );
}

const Separator = () => <View style={styles.sep} />;

const styles = StyleSheet.create({
  sep: { height: StyleSheet.hairlineWidth, backgroundColor: C.separator, marginLeft: 28 },
  fill: { flex: 1 },
  // touches go through to the list, so a pull still refreshes
  over: { position: "absolute", left: 0, right: 0, pointerEvents: "none" },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
});
