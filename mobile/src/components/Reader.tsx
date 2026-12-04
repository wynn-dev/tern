import type { InfiniteData } from "@tanstack/react-query";
import { router } from "expo-router";
import { SymbolView } from "expo-symbols";
import { memo, useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import Animated, { Easing, FadeIn, ReduceMotion, SlideInDown, SlideInUp, useReducedMotion } from "react-native-reanimated";
import { ActionSheetIOS, ActivityIndicator, LayoutAnimation, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View, type ScrollViewInstance } from "react-native";
import { ApiError } from "@/lib/api";
import { act, queryClient, useAccounts, useThread } from "@/lib/client";
import { listWaiting, useConnection } from "@/lib/connection";
import { useSession } from "@/lib/session";
import { answerTitle, avatarColor, displayName, fullDate, initials, linkify, messageDate, offersReplyAll, recipientsLine, subjectOf, textBlocks, textDirection, withoutQuote } from "@/lib/format";
import { subjectClear } from "@/lib/layout";
import { rowIn, type Page } from "@/lib/lists";
import { detailLabelWidth, foldRange, isDraft, newest, readerPlace } from "@/lib/reader";
import { arrivedBy } from "@/lib/useNeighbours";
import { useToday } from "@/lib/useToday";
import type { Address, Message, Thread } from "@/lib/types";
import { shapeOf } from "@/lib/accountMark";
import { AccountDot } from "./AccountDot";
import { addressMenu } from "./address";
import { Attachments } from "./Attachments";
import { InviteCards } from "./InviteCards";
import { MailBody, openLink, QuoteToggle } from "./MailBody";
import { C } from "./theme";

const EXPAND = LayoutAnimation.create(220, LayoutAnimation.Types.easeInEaseOut, LayoutAnimation.Properties.opacity);
/**
 * The subject and its chips grow with Dynamic Type up to twice their size, as Mail's titles do: past that, one long
 * word (a subject's, an account's address) is wider than the folded Duo and breaks mid-word.
 */
const TITLE_MAX = 2;

/** A plain-text body, its links live: a long one (a log, a digest) in blocks, as one Text that tall draws blank. */
function Linked({ text }: { text: string }) {
  const blocks = useMemo(() => textBlocks(text), [text]);
  if (blocks.length > 1) return <View>{blocks.map((b, i) => <LinkedBlock key={i} text={b} />)}</View>;
  return <LinkedBlock text={text} />;
}

function LinkedBlock({ text }: { text: string }) {
  // Arabic or Hebrew mail reads from the right, as Mail sets it, though the app around it is left to right
  const rtl = textDirection(text) === "rtl";
  return (
    <Text style={[styles.text, rtl && styles.rtl]} selectable>
      {linkify(text).map((p, i) =>
        p.href ? (
          <Text key={i} style={{ color: C.tint }} onPress={() => openLink(p.href!)} accessibilityRole="link">
            {p.text}
          </Text>
        ) : (
          p.text
        ),
      )}
    </Text>
  );
}

function Avatar({ name, email, size = 40 }: { name: string; email: string; size?: number }) {
  return (
    <View
      style={[styles.avatar, { width: size, height: size, borderRadius: size / 2, backgroundColor: avatarColor(email) }]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Text style={[styles.avatarText, { fontSize: size * 0.4 }]} allowFontScaling={false}>
        {initials({ name, email })}
      </Text>
    </View>
  );
}

/**
 * Name and address, as a message's details list them: the name in the tint colour, as Mail's, and a tap on it offers
 * New Message and Copy Address.
 */
function Who({ a }: { a: Address }) {
  return (
    <Pressable
      onPress={() => addressMenu(a)}
      hitSlop={{ top: 4, bottom: 4 }}
      // only the name is the button, not the row's blank to its right
      style={({ pressed }) => [{ alignSelf: "flex-start" }, pressed && { opacity: 0.55 }]}
      accessibilityRole="button"
      accessibilityLabel={a.name ? `${a.name}, ${a.email}` : a.email}
      accessibilityHint="New message or copy the address"
    >
      <Text style={styles.detailValue}>
        {a.name ? <Text style={{ color: C.tint }}>{a.name} </Text> : null}
        <Text style={a.name ? null : { color: C.tint }}>{a.email}</Text>
      </Text>
    </Pressable>
  );
}

function Details({ m }: { m: Message }) {
  const rows: [string, React.ReactNode][] = [
    ["From", <Who key="f" a={{ name: m.from_name, email: m.from_email }} />],
    ...(m.to.length ? ([["To", m.to.map((a) => <Who key={a.email} a={a} />)]] as [string, React.ReactNode][]) : []),
    ...(m.cc.length ? ([["Cc", m.cc.map((a) => <Who key={a.email} a={a} />)]] as [string, React.ReactNode][]) : []),
    ["Date", <Text key="d" style={styles.detailValue} selectable>{fullDate(m.internal_date)}</Text>],
  ];
  // beside their values, as wide as the text needs; over them at the accessibility sizes
  const width = detailLabelWidth(useWindowDimensions().fontScale);
  return (
    <View style={styles.details}>
      {rows.map(([label, value]) => (
        <View key={label} style={width ? styles.detailRow : styles.detailRowStacked}>
          <Text style={[styles.detailLabel, width ? { width } : null]}>{label}</Text>
          <View style={{ flex: 1, gap: 2 }}>{value}</View>
        </View>
      ))}
    </View>
  );
}

/**
 * Answers one message of the thread, not only the newest: Mail's reply button on each message, as a sheet of choices
 * titled with the message it answers.
 */
function answer(m: Message, mine: string[]) {
  const modes: ("reply" | "replyAll" | "forward")[] = ["reply", ...(offersReplyAll(m, mine) ? (["replyAll"] as const) : []), "forward"];
  const labels = { reply: "Reply", replyAll: "Reply All", forward: "Forward" } as const;
  ActionSheetIOS.showActionSheetWithOptions({ ...answerTitle(m, mine), options: [...modes.map((x) => labels[x]), "Cancel"], cancelButtonIndex: modes.length }, (i) => {
    const mode = modes[i];
    if (mode) router.push({ pathname: "/compose", params: { mode, account: m.account_id, thread: m.thread_id, message: m.id } });
  });
}

/**
 * One message of the thread. Memoised, with a toggle that never changes: opening one message in a 60-message thread
 * re-renders that message, not the other 59 (each with its mail page).
 */
const MessageView = memo(function MessageView({ m, open, onToggle, last, sep, mine }: { m: Message; open: boolean; onToggle: (id: string) => void; last: boolean; sep: boolean; mine: string[] }) {
  const recipients = useMemo(() => recipientsLine(m, mine), [m, mine]);
  const plain = useMemo(() => (m.html ? null : withoutQuote(m.text)), [m.html, m.text]);
  const [showQuote, setShowQuote] = useState(false);
  const [details, setDetails] = useState(false);
  const from = displayName({ name: m.from_name, email: m.from_email });
  // at the accessibility text sizes the name gets its own line, the date under it
  const stacked = useWindowDimensions().fontScale >= 1.6;
  // "Today at 9:41" turns into "Yesterday at 9:41" at midnight, with the thread left open
  const today = useToday();
  const date = messageDate(m.internal_date, new Date(today));
  // the newest message is always open, so its header isn't a button (and VoiceOver doesn't call it dimmed)
  const toggle = last ? undefined : () => onToggle(m.id);
  return (
    <View style={[styles.message, sep && styles.messageSep]}>
      <View style={styles.head}>
        <Pressable onPress={toggle} accessible={false}>
          <Avatar name={m.from_name} email={m.from_email} />
        </Pressable>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Pressable
            onPress={toggle}
            hitSlop={{ top: 12, bottom: open ? 0 : 12 }}
            style={({ pressed }) => pressed && !!toggle && { opacity: 0.55 }}
            // each message is a heading, so VoiceOver's Headings rotor steps through a long thread a message at a
            // time; one that opens and closes says which it is, and a double tap still does it
            accessibilityRole="header"
            accessibilityState={toggle ? { expanded: open } : undefined}
            accessibilityLabel={`${from}, ${date}${open ? "" : `, ${m.snippet}`}`}
          >
            <View style={stacked ? null : styles.headTop}>
              <Text style={[styles.from, stacked && { flex: 0 }]} numberOfLines={stacked ? 2 : 1}>
                {from}
              </Text>
              <Text style={stacked ? styles.dateStacked : styles.date} numberOfLines={1}>
                {date}
              </Text>
            </View>
            {open ? null : (
              <Text style={styles.snippet} numberOfLines={2}>
                {m.snippet}
              </Text>
            )}
          </Pressable>
          {open ? (
            <Pressable
              onPress={() => setDetails((v) => !v)}
              // the line is 17 pt: its reach goes up to the name and down into the gap above the mail, a 41 pt target
              hitSlop={{ top: 8, bottom: 16 }}
              style={({ pressed }) => [styles.toRow, pressed && { opacity: 0.55 }]}
              accessibilityRole="button"
              accessibilityState={{ expanded: details }}
              accessibilityLabel={recipients.replace(/^To:/, "To").replace("  Cc:", ", Cc")}
              accessibilityHint={details ? "Hides the addresses" : "Shows the addresses and the full date"}
            >
              {/* the names give way to the link, not the other way round */}
              <Text style={styles.to} numberOfLines={stacked ? 2 : 1}>
                {recipients}
              </Text>
              <Text style={[styles.to, styles.more]}>{details ? "Hide" : "Details"}</Text>
            </Pressable>
          ) : null}
        </View>
        {open ? (
          <Pressable
            onPress={() => answer(m, mine)}
            style={({ pressed }) => [styles.answer, pressed && { opacity: 0.4 }]}
            accessibilityRole="button"
            accessibilityLabel={mine.some((e) => e.toLowerCase() === m.from_email.toLowerCase()) ? "Reply to your message" : `Reply to ${from}`}
            accessibilityHint={offersReplyAll(m, mine) ? "Reply, reply all or forward this message" : "Reply to or forward this message"}
          >
            <SymbolView name="arrowshape.turn.up.left" size={18} weight="medium" tintColor={C.tint} />
          </Pressable>
        ) : null}
      </View>
      {open ? (
        <View style={styles.content}>
          {details ? <Details m={m} /> : null}
          {m.html ? (
            <MailBody id={`${m.account_id}:${m.id}`} html={m.html} text={m.text} title={from} />
          ) : (
            <>
              <Linked text={showQuote ? m.text.trim() : plain!.body} />
              {plain!.quoted ? <QuoteToggle shown={showQuote} onPress={() => setShowQuote((v) => !v)} /> : null}
            </>
          )}
          {m.attachments.length ? <Attachments account={m.account_id} message={m.id} items={m.attachments} /> : null}
        </View>
      ) : null}
    </View>
  );
});

/** Goes on writing a draft in the composer, which loads it from Tern (one begun here, on the web or in Gmail). */
const editDraft = (m: Message) => router.push({ pathname: "/compose", params: { draft: m.id, account: m.account_id } });

/** A draft begun in this conversation, as Mail shows one: a row to tap and go on writing, not a mail to read. */
function DraftRow({ m, sep, onEdit }: { m: Message; sep: boolean; onEdit: () => void }) {
  const to = m.to.map((a) => displayName(a)).join(", ");
  const date = messageDate(m.internal_date, new Date(useToday()));
  return (
    <Pressable
      onPress={onEdit}
      style={({ pressed }) => [styles.message, sep && styles.messageSep, pressed && { opacity: 0.55 }]}
      accessibilityRole="button"
      accessibilityLabel={`Draft${to ? ` to ${to}` : ""}, ${date}${m.snippet ? `, ${m.snippet}` : ""}`}
      accessibilityHint="Opens it to go on writing"
    >
      <View style={styles.head}>
        <View style={styles.draftIcon}>
          <SymbolView name="pencil" size={17} weight="semibold" tintColor={C.red} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={styles.headTop}>
            <Text style={[styles.from, { color: C.red }]} numberOfLines={1}>
              Draft
            </Text>
            <Text style={styles.date} numberOfLines={1}>
              {date}
            </Text>
          </View>
          <Text style={[styles.snippet, !m.snippet && { fontStyle: "italic" }]} numberOfLines={2}>
            {m.snippet || "Nothing written yet"}
          </Text>
        </View>
      </View>
    </Pressable>
  );
}

/** The thread's row in a list already loaded, to show its subject while the messages come. */
function listedRow(account: string, thread: string): Thread | undefined {
  for (const [, data] of queryClient.getQueriesData<InfiniteData<Page>>({ queryKey: ["threads"] })) {
    const row = data && rowIn(data, account, thread);
    if (row) return row;
  }
  return undefined;
}

/** A conversation, as the reader pane beside the list or as its own screen when folded. Opening it marks it read. */
export function Reader({ account, thread, room }: { account: string; thread: string; room?: Room }) {
  // each thread is its own reader: nothing (expanded messages, a WebView's height) carries over to the next.
  // `room`: what floats over the subject in the pane's top corner (its arrows) and the pane's width, to keep clear of
  return <Arriving key={`${account}:${thread}`} id={`${account}:${thread}`}><ThreadReader account={account} thread={thread} room={room} /></Arriving>;
}

/**
 * A thread come to by the up or down chevron slides in from that side, as Mail's do, so you see which way you went;
 * one opened from the list just appears. With Reduce Motion it fades in instead, as iOS swaps its own slides for a
 * dissolve: Reanimated alone would drop the slide and change the page in a blink.
 */
function Arriving({ id, children }: { id: string; children: React.ReactNode }) {
  const [way] = useState(() => arrivedBy(id));
  const still = useReducedMotion();
  if (!way) return children;
  return (
    <Animated.View style={{ flex: 1 }} entering={still ? FadeIn.duration(200).reduceMotion(ReduceMotion.Never) : (way === "down" ? SlideInDown : SlideInUp).duration(260).easing(Easing.out(Easing.cubic))}>
      {children}
    </Animated.View>
  );
}

/** The pane's arrows over the subject: how far they reach from its right edge, and down from under the bar; its width. */
type Room = { right: number; below: number; pane: number };

function ThreadReader({ account, thread, room }: { account: string; thread: string; room?: Room }) {
  const clear = room ? subjectClear(room.right, room.below - PAGE_TOP, room.pane, PAGE_SIDE) : null;
  const q = useThread(account, thread);
  // Tern out of reach: said calmly, as the list says it (it opens by itself once Tern answers), not as a failure
  const offlineShown = useConnection((s) => s.offlineShown);
  const server = useSession((s) => s.pairing?.server ?? "");
  const accounts = useAccounts();
  const acc = accounts.data?.accounts.find((a) => a.id === account);
  const multi = (accounts.data?.accounts.length ?? 0) > 1;
  const mine = useMemo(() => accounts.data?.accounts.map((a) => a.email) ?? [], [accounts.data]);
  const scroll = useRef<ScrollViewInstance>(null);
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const place = useMemo(() => readerPlace(account, thread), [account, thread]);
  // folding or unfolding: the reader that was showing this thread just went, and this one carries on where it was
  const [carried] = useState(() => place.carried());
  const restoring = useRef(carried && place.y > 0 ? place.y : null);
  const viewport = useRef(0);

  useEffect(() => place.enter(), [place]);
  const toggle = useCallback(
    (id: string) => {
      LayoutAnimation.configureNext(EXPAND);
      place.toggle(id);
      rerender();
    },
    [place],
  );

  // read the moment it's open, as on the web
  const marked = useRef(false);
  useEffect(() => {
    const t = q.data?.thread;
    if (!t || marked.current) return;
    marked.current = true;
    if (t.unread) void act(account, thread, "read", { quiet: true });
  }, [q.data, account, thread]);

  if (!q.data) {
    const row = listedRow(account, thread);
    const gone = q.error instanceof ApiError && q.error.status === 404;
    const why = q.isError && !gone ? listWaiting({ pending: false, error: q.error, offlineShown, waitedLong: false, server }) : null;
    return (
      <ScrollView style={{ backgroundColor: C.bg }} contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.page}>
        {row ? (
          <Text style={[styles.subject, clear, textDirection(row.subject) === "rtl" && styles.rtl]} maxFontSizeMultiplier={TITLE_MAX}>
            {subjectOf(row.subject)}
          </Text>
        ) : null}
        <View style={styles.state}>
          {q.isError && why?.kind !== "waiting" ? (
            <>
              <SymbolView name={gone ? "tray" : why?.kind === "unreachable" ? "wifi.exclamationmark" : "exclamationmark.triangle"} size={44} tintColor={C.tertiary} weight="light" />
              <Text style={styles.stateTitle}>{gone ? "This conversation is gone" : why?.kind === "unreachable" ? why.title : "Couldn't Load This Conversation"}</Text>
              <Text style={styles.stateText}>{gone ? "It was deleted or moved, here or on another device." : why?.kind === "unreachable" ? why.line : q.error.message}</Text>
              {gone ? null : (
                <Pressable onPress={() => void q.refetch()} style={({ pressed }) => [styles.retry, pressed && { opacity: 0.6 }]} accessibilityRole="button">
                  <Text style={styles.retryText}>Try Again</Text>
                </Pressable>
              )}
            </>
          ) : (
            <ActivityIndicator />
          )}
        </View>
      </ScrollView>
    );
  }
  const { thread: t, messages } = q.data;
  place.see(messages);
  // a thread carries Gmail's label ids; only the user's own labels have names to show
  const top = newest(messages);
  const isOpen = (i: number) => !isDraft(messages[i]) && (i === top || place.opened.has(messages[i].id));
  const fold = foldRange(messages.findIndex((_, i) => isOpen(i)), place.unfolded);
  const labels = t.labels.flatMap((id) => {
    const name = accounts.data?.labels.find((l) => l.account_id === t.account_id && l.id === id)?.name;
    return name ? [name] : [];
  });

  return (
    <ScrollView
      ref={scroll}
      style={{ backgroundColor: C.bg }}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.page}
      scrollEventThrottle={100}
      onLayout={(e) => (viewport.current = e.nativeEvent.layout.height)}
      onScroll={(e) => {
        if (restoring.current === null) place.y = e.nativeEvent.contentOffset.y;
      }}
      onContentSizeChange={(_, h) => {
        // back where you were before folding or unfolding, once the mail above it has its height
        const y = restoring.current;
        if (y === null) return;
        scroll.current?.scrollTo({ y: Math.min(y, Math.max(0, h - viewport.current)), animated: false });
        if (h - viewport.current >= y) restoring.current = null;
      }}
      onScrollBeginDrag={() => (restoring.current = null)}
    >
      {/* an Arabic or Hebrew subject reads from the right, as its body does */}
      <Text style={[styles.subject, clear, textDirection(t.subject) === "rtl" && styles.rtl]} maxFontSizeMultiplier={TITLE_MAX} selectable accessibilityRole="header">
        {subjectOf(t.subject)}
      </Text>
      <View style={styles.chips}>
        {multi && acc ? (
          <View style={styles.chip}>
            <AccountDot color={acc.color} shape={shapeOf(accounts.data?.accounts, account)} size={8} />
            <Text style={styles.chipText} maxFontSizeMultiplier={TITLE_MAX} numberOfLines={1} ellipsizeMode="middle">
              {acc.email}
            </Text>
          </View>
        ) : null}
        {t.starred ? (
          <View style={styles.chip}>
            <SymbolView name="star.fill" size={11} tintColor={C.orange} />
            <Text style={styles.chipText} maxFontSizeMultiplier={TITLE_MAX}>
              Starred
            </Text>
          </View>
        ) : null}
        {labels.map((l) => (
          <View key={l} style={styles.chip}>
            <Text style={styles.chipText} maxFontSizeMultiplier={TITLE_MAX} numberOfLines={1}>
              {l}
            </Text>
          </View>
        ))}
      </View>
      {t.summary ? (
        <View style={styles.summary} accessible accessibilityLabel={`Summary: ${t.summary}`}>
          {/* centred on the first line (20 pt), not hung above it */}
          <SymbolView name="sparkles" size={14} tintColor={C.secondary} style={{ marginTop: 3 }} />
          <Text style={styles.summaryText}>{t.summary}</Text>
        </View>
      ) : null}
      <InviteCards account={account} thread={thread} />
      {messages.map((m, i) =>
        fold && i >= fold.from && i < fold.to ? (
          i === fold.from ? (
            <Pressable
              key="fold"
              onPress={() => {
                LayoutAnimation.configureNext(EXPAND);
                place.unfolded = true;
                rerender();
              }}
              style={({ pressed }) => [styles.fold, pressed && { opacity: 0.55 }]}
              accessibilityRole="button"
              accessibilityLabel={`${fold.to - fold.from} earlier messages`}
              accessibilityHint="Shows them"
            >
              <View style={styles.foldCount}>
                <Text style={styles.foldCountText} maxFontSizeMultiplier={1.4}>
                  {fold.to - fold.from}
                </Text>
              </View>
              <Text style={styles.foldText}>Earlier messages</Text>
            </Pressable>
          ) : null
        ) : isDraft(m) ? (
          <DraftRow key={m.id} m={m} sep={i < messages.length - 1} onEdit={() => editDraft(m)} />
        ) : (
          <MessageView
            key={m.id}
            m={m}
            mine={mine}
            last={i === top}
            sep={i < messages.length - 1}
            open={isOpen(i)}
            onToggle={toggle}
          />
        ),
      )}
    </ScrollView>
  );
}

const PAGE_SIDE = 18;
const PAGE_TOP = 8;

const styles = StyleSheet.create({
  page: { paddingHorizontal: PAGE_SIDE, paddingTop: PAGE_TOP, paddingBottom: 120 },
  state: { alignItems: "center", gap: 8, paddingTop: 72, paddingHorizontal: 24 },
  stateTitle: { fontSize: 17, fontWeight: "600", color: C.label, textAlign: "center", marginTop: 4 },
  stateText: { fontSize: 15, lineHeight: 20, color: C.secondary, textAlign: "center" },
  retry: { marginTop: 8, paddingHorizontal: 18, paddingVertical: 10, borderRadius: 999, backgroundColor: C.fill },
  retryText: { fontSize: 15, fontWeight: "600", color: C.tint },
  subject: { fontSize: 24, lineHeight: 29, fontWeight: "700", color: C.label, letterSpacing: -0.5 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 10, marginBottom: 6 },
  chip: { flexDirection: "row", alignItems: "center", maxWidth: "100%", gap: 5, paddingHorizontal: 9, paddingVertical: 4, borderRadius: 999, backgroundColor: C.fill },
  chipText: { flexShrink: 1, fontSize: 13, color: C.secondary },
  summary: { flexDirection: "row", gap: 8, padding: 12, marginTop: 8, borderRadius: 14, backgroundColor: C.fill },
  summaryText: { flex: 1, fontSize: 15, lineHeight: 20, color: C.label },
  message: { paddingTop: 16, paddingBottom: 14 },
  draftIcon: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: C.fill },
  messageSep: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.separator },
  head: { flexDirection: "row", gap: 12, alignItems: "center" },
  // the date goes under the name when both don't fit (a narrow pane beside the list), rather than cutting the name
  headTop: { flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", columnGap: 8, rowGap: 2 },
  from: { flexGrow: 1, flexShrink: 1, fontSize: 17, fontWeight: "600", color: C.label, letterSpacing: -0.4 },
  date: { flexShrink: 1, fontSize: 13, color: C.secondary },
  dateStacked: { fontSize: 13, color: C.secondary, marginTop: 2 },
  snippet: { fontSize: 15, lineHeight: 20, color: C.secondary, marginTop: 2 },
  toRow: { flexDirection: "row", gap: 8, marginTop: 2 },
  to: { flexShrink: 1, fontSize: 14, color: C.secondary },
  more: { flexShrink: 0, color: C.tint },
  details: { gap: 6, marginBottom: 14, padding: 12, borderRadius: 12, backgroundColor: C.fill },
  detailRow: { flexDirection: "row", gap: 10 },
  detailRowStacked: { gap: 1 },
  detailLabel: { fontSize: 14, lineHeight: 19, color: C.secondary },
  detailValue: { fontSize: 14, lineHeight: 19, color: C.secondary },
  fold: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.separator },
  foldCount: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: C.fill },
  foldCountText: { fontSize: 15, fontWeight: "600", color: C.secondary, fontVariant: ["tabular-nums"] },
  foldText: { fontSize: 15, fontWeight: "500", color: C.tint },
  // a full 44 pt target, its icon in line with the date above the edge
  answer: { width: 44, height: 44, marginRight: -12, alignItems: "center", justifyContent: "center" },
  avatar: { alignItems: "center", justifyContent: "center" },
  avatarText: { color: "white", fontWeight: "600" },
  content: { marginTop: 14 },
  text: { fontSize: 16, lineHeight: 23, color: C.label },
  rtl: { writingDirection: "rtl", textAlign: "right" },
});
