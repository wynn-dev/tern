import { SymbolView } from "expo-symbols";
import * as Haptics from "expo-haptics";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, FlatList, LayoutAnimation, RefreshControl, StyleSheet, Text, View } from "react-native";
import { api, useAccounts, useThreads } from "@/lib/client";
import { mailboxTitle } from "@/lib/mailboxes";
import { threadKey, type Thread } from "@/lib/types";
import { useUi } from "@/lib/ui";
import { ThreadRow } from "./ThreadRow";
import { C } from "./theme";

const collapse = () => LayoutAnimation.configureNext(LayoutAnimation.create(200, "easeInEaseOut", "opacity"));

/**
 * The unified list: every account's threads in one, newest first, with each account's colour when they're mixed.
 * In Unread, the thread you opened stays listed while it's open and collapses out once you move on.
 */
export function ThreadList({ onOpen }: { onOpen: (t: Thread) => void }) {
  const q = useThreads();
  const accounts = useAccounts();
  const { selected, account, view, unreadOnly, query } = useUi();
  const [refreshing, setRefreshing] = useState(false);

  // the open thread, held so the Unread view keeps showing it after it's read
  const held = useRef<Thread | null>(null);
  const rows = useMemo(() => {
    const all = q.data?.pages.flatMap((p) => p.threads) ?? [];
    const seen = new Set<string>();
    const list = all.filter((t) => (seen.has(threadKey(t)) ? false : (seen.add(threadKey(t)), true)));
    const sel = selected && `${selected.account}:${selected.thread}`;
    const found = sel ? list.find((t) => threadKey(t) === sel) : undefined;
    if (found) held.current = found;
    else if (held.current && sel === threadKey(held.current)) {
      const i = list.findIndex((t) => t.last_date < held.current!.last_date);
      list.splice(i < 0 ? list.length : i, 0, { ...held.current, unread: 0 });
    } else held.current = null;
    return list;
  }, [q.data, selected]);

  const prevCount = useRef(rows.length);
  useEffect(() => {
    if (rows.length !== prevCount.current) collapse();
    prevCount.current = rows.length;
  }, [rows.length]);

  const colors = useMemo(() => {
    const list = accounts.data?.accounts ?? [];
    return list.length > 1 && !account ? new Map(list.map((a) => [a.id, a.color])) : null;
  }, [accounts.data, account]);
  const me = useMemo(() => (accounts.data?.accounts.length === 1 ? accounts.data.accounts[0].email : undefined), [accounts.data]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    void Haptics.selectionAsync();
    await api.syncAll().catch(() => {});
    await Promise.all([q.refetch(), accounts.refetch()]);
    setRefreshing(false);
  }, [q, accounts]);

  const selKey = selected ? `${selected.account}:${selected.thread}` : null;
  const renderItem = useCallback(
    ({ item }: { item: Thread }) => (
      <ThreadRow thread={item} selected={threadKey(item) === selKey} accountColor={colors?.get(item.account_id) ?? null} me={me} onPress={onOpen} />
    ),
    [selKey, colors, me, onOpen],
  );

  const empty = () => {
    if (q.isPending) return <View style={styles.center}><ActivityIndicator /></View>;
    if (q.isError) return <Empty icon="wifi.exclamationmark" title="Can't load mail" line={q.error.message} />;
    if (query) return <Empty icon="magnifyingglass" title="No Results" line={`Nothing matches “${query}”.`} />;
    if (view === "inbox" && unreadOnly) return <Empty icon="checkmark.circle" title="Zero unread" line="You've read everything in your inbox." tint={C.label} />;
    if (view === "inbox") return <Empty icon="tray" title="Inbox zero" line="Nothing left in your inbox." />;
    return <Empty icon="tray" title={`No mail in ${mailboxTitle(view)}`} />;
  };

  return (
    <FlatList
      data={rows}
      keyExtractor={threadKey}
      renderItem={renderItem}
      contentInsetAdjustmentBehavior="automatic"
      keyboardDismissMode="on-drag"
      ItemSeparatorComponent={Separator}
      ListEmptyComponent={empty}
      contentContainerStyle={rows.length ? undefined : { flexGrow: 1 }}
      onEndReachedThreshold={0.6}
      onEndReached={() => q.hasNextPage && !q.isFetchingNextPage && void q.fetchNextPage()}
      ListFooterComponent={q.isFetchingNextPage ? <ActivityIndicator style={{ margin: 16 }} /> : undefined}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      initialNumToRender={14}
      windowSize={11}
      style={{ backgroundColor: C.bg }}
    />
  );
}

const Separator = () => <View style={styles.sep} />;

function Empty({ icon, title, line, tint }: { icon: Parameters<typeof SymbolView>[0]["name"]; title: string; line?: string; tint?: typeof C.label }) {
  return (
    <View style={styles.center}>
      <SymbolView name={icon} size={44} tintColor={tint ?? C.tertiary} weight="light" />
      <Text style={styles.emptyTitle}>{title}</Text>
      {line ? <Text style={styles.emptyLine}>{line}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  sep: { height: StyleSheet.hairlineWidth, backgroundColor: C.separator, marginLeft: 28 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 32, gap: 8, minHeight: 320 },
  emptyTitle: { fontSize: 20, fontWeight: "600", color: C.label, marginTop: 6 },
  emptyLine: { fontSize: 15, color: C.secondary, textAlign: "center" },
});
