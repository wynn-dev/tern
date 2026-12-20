import { router, useIsFocused } from "expo-router";
import { useHeaderHeight } from "expo-router/build/react-navigation/elements/Header/useHeaderHeight";
import { SymbolView } from "expo-symbols";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import Animated, { Easing, FadeIn, ReduceMotion, SlideInDown, SlideInUp, useAnimatedStyle, useReducedMotion } from "react-native-reanimated";
import { ActionSheetIOS, ActivityIndicator, LayoutAnimation, Pressable, ScrollView, StyleSheet, Text, useColorScheme, useWindowDimensions, View, type ScrollViewInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Composer, type InlineReply } from "@/app/compose";
import { useKeyboardHeight } from "@/lib/keyboard";
import { carriedReply, dockedReply, useMinimised } from "@/lib/minimised";
import { openPreview, useUi, type Selected } from "@/lib/ui";
import { ApiError } from "@/lib/api";
import { act, listedRow, useAccounts, useThread } from "@/lib/client";
import { listWaiting, useConnection } from "@/lib/connection";
import { heldDraftsIn, useGoingInto, useOutbox } from "@/lib/outbox";
import { useSession } from "@/lib/session";
import { answerTitle, displayName, fullDate, linkify, listDate, messageDate, offersReplyAll, recipientsLine, replyTarget, subjectOf, textBlocks, textDirection, withoutQuote } from "@/lib/format";
import { BODY_LINE, referenceEdge, detailLabelWidth, foldRange, isDraft, messageControls, newest, pendingDrafts, readerPlace, replyAnchor, withoutHeldReply } from "@/lib/reader";
import { arrivedBy } from "@/lib/useNeighbours";
import { useToday } from "@/lib/useToday";
import type { Address, Message, Thread } from "@/lib/types";
import { shapeOf } from "@/lib/accountMark";
import { PaneArrows } from "./PaneArrows";
import { UndoPill } from "./UndoPill";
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

function Details({ m, fontScale }: { m: Message; fontScale: number }) {
  const rows: [string, React.ReactNode][] = [
    ["From", <Who key="f" a={{ name: m.from_name, email: m.from_email }} />],
    ...(m.to.length ? ([["To", m.to.map((a) => <Who key={a.email} a={a} />)]] as [string, React.ReactNode][]) : []),
    ...(m.cc.length ? ([["Cc", m.cc.map((a) => <Who key={a.email} a={a} />)]] as [string, React.ReactNode][]) : []),
    ["Date", <Text key="d" style={styles.detailValue} selectable>{fullDate(m.internal_date)}</Text>],
  ];
  // beside their values, as wide as the text needs; over them at the accessibility sizes
  const width = detailLabelWidth(fontScale);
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
 * Answers one message of the thread, not only the newest: its message menu, as a sheet of choices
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
const MessageView = memo(function MessageView({ m, open, onToggle, last, mine, measure, measureBody, showActions, fontScale, windowWidth, todayDate }: {
  showActions: boolean;
  measure?: (box: { y: number; height: number }) => void;
  measureBody?: (top: number) => void;
  m: Message; open: boolean; onToggle: (id: string) => void; last: boolean; mine: string[];
  fontScale: number; windowWidth: number; todayDate: Date;
}) {
  const recipients = useMemo(() => recipientsLine(m, mine), [m, mine]);
  const plain = useMemo(() => (m.html ? null : withoutQuote(m.text)), [m.html, m.text]);
  const [showQuote, setShowQuote] = useState(false);
  const [details, setDetails] = useState(false);
  const from = displayName({ name: m.from_name, email: m.from_email });
  // at the accessibility text sizes the name gets its own line, the date under it
  const stacked = fontScale >= 1.6;
  const date = messageDate(m.internal_date, todayDate);
  const shortDate = listDate(m.internal_date, todayDate);
  // the newest message is always open, so its header isn't a button (and VoiceOver doesn't call it dimmed)
  const toggle = last ? undefined : () => onToggle(m.id);
  return (
    <View style={styles.message} onLayout={measure ? (e) => measure(e.nativeEvent.layout) : undefined}>
      <View style={styles.head}>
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
                {mine.some((a) => a.toLowerCase() === m.from_email.toLowerCase()) ? "Me" : from}
              </Text>
              <Text style={stacked ? styles.dateStacked : styles.date} numberOfLines={1}>
                {shortDate}
              </Text>
            </View>
            {open ? null : (
              <Text style={styles.snippet} numberOfLines={stacked ? 2 : 1}>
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
        {open && showActions ? (
          <Pressable
            onPress={() => answer(m, mine)}
            style={({ pressed }) => [styles.answer, pressed && { opacity: 0.4 }]}
            accessibilityRole="button"
            accessibilityLabel={mine.some((e) => e.toLowerCase() === m.from_email.toLowerCase()) ? "Reply to your message" : `Reply to ${from}`}
            accessibilityHint={offersReplyAll(m, mine) ? "Reply, reply all or forward this message" : "Reply to or forward this message"}
          >
            <SymbolView name="ellipsis" size={18} weight="medium" tintColor={C.secondary} />
          </Pressable>
        ) : null}
      </View>
      {open ? (
        <View style={styles.content} onLayout={measureBody ? (e) => measureBody(e.nativeEvent.layout.y) : undefined}>
          {details ? <Details m={m} fontScale={fontScale} /> : null}
          {m.html ? (
            <MailBody id={`${m.account_id}:${m.id}`} html={m.html} text={m.text} title={from} fontScale={fontScale} windowWidth={windowWidth} />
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
function DraftRow({ m, onEdit }: { m: Message; onEdit: () => void }) {
  const to = m.to.map((a) => displayName(a)).join(", ");
  const date = messageDate(m.internal_date, new Date(useToday()));
  return (
    <Pressable
      onPress={onEdit}
      style={({ pressed }) => [styles.message, pressed && { opacity: 0.55 }]}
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

type ReaderProps = Selected & { split?: boolean; standalone?: boolean; onWriting?: (writing: boolean) => void };

/** Only the mail changes with selection. The same editor, insertion point and picker stay alive while a
 * different letter is in view. Across a fold the single parked draft hands them to the other posture. */
export function Reader({ account, thread, split, standalone, onWriting }: ReaderProps) {
  const [reply, setReply] = useState<InlineReply | null>(null);
  const [activeId, setActiveId] = useState<string>();
  const insets = useSafeAreaInsets();
  const focused = useIsFocused();
  const keyboard = useKeyboardHeight();
  const search = useUi((s) => !!s.query);
  const preview = useUi((s) => !standalone && !!s.selected?.preview);
  const minimised = useMinimised();
  const [carried] = useState(() => readerPlace(account, thread).carried());
  const foot = insets.bottom + (split && search ? 64 : 8);
  const padding = useAnimatedStyle(() => ({ paddingBottom: Math.max(foot, focused ? keyboard.value : 0) }));
  const original = reply && reply.account === account && reply.thread === thread;
  useLayoutEffect(() => onWriting?.(!!reply), [onWriting, reply]);
  useEffect(() => {
    if (standalone || (!carried && !minimised.inline?.resume) || !focused || reply) return;
    const transfer = minimised.takeEmpty(account, thread) ?? carriedReply(minimised, account, thread);
    if (transfer) setReply(transfer);
  }, [standalone, carried, focused, reply, minimised, account, thread]);
  const id = `${account}:${thread}`;
  return (
    <>
      <Arriving key={id} id={id}>
        <ThreadReader account={account} thread={thread} preview={preview || undefined} writing={!!reply} standalone={!!standalone}
          activeId={original ? activeId : undefined} answering={original ? reply.message : undefined} onBegin={setReply} />
      </Arriving>
      {reply ? (
        <Animated.View style={padding}>
          <Composer inline={{ ...reply, split: standalone ? undefined : !!split, reference: { account, thread }, onId: setActiveId, close: () => setReply(null),
            returnToMessage: original ? undefined : () => useUi.getState().select({ account: reply.account, thread: reply.thread }) }} />
        </Animated.View>
      ) : standalone ? null : (
        <PaneArrows sel={{ account, thread, preview: preview || undefined }} bottom={foot}
          parked={!!(!split && minimised.draft && !dockedReply(minimised, account, thread))} />
      )}
      {standalone ? <UndoPill hideDraft /> : null}
    </>
  );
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
    <Animated.View style={{ flexShrink: 1 }} entering={still ? FadeIn.duration(200).reduceMotion(ReduceMotion.Never) : (way === "down" ? SlideInDown : SlideInUp).duration(260).easing(Easing.out(Easing.cubic))}>
      {children}
    </Animated.View>
  );
}

function ThreadReader({ account, thread, preview, writing, standalone, activeId, answering, onBegin }: Selected & {
  writing: boolean; standalone: boolean; activeId?: string; answering?: string; onBegin: (reply: InlineReply) => void;
}) {
  const q = useThread(account, thread);
  // replies of yours on their way here, held for Undo: Tern keeps them in Drafts till they go, but they're no drafts to show
  const heldKey = useGoingInto((s) => heldDraftsIn(s, account, thread).join("\n"));
  // Tern out of reach: said calmly, as the list says it (it opens by itself once Tern answers), not as a failure
  const offlineShown = useConnection((s) => s.offlineShown);
  const server = useSession((s) => s.pairing?.server ?? "");
  const queued = useOutbox((state) => state.queued);
  const held = useMemo(() => pendingDrafts(heldKey ? heldKey.split("\n") : [], queued, server, account, thread),
    [heldKey, queued, account, thread, server]);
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
  const extent = useRef(0);
  const moreBelowRef = useRef(false);
  const [moreBelow, setMoreBelow] = useState(false);
  const { fontScale, width: windowWidth } = useWindowDimensions();
  const today = useToday();
  const todayDate = useMemo(() => new Date(today), [today]);
  const [trim, setTrim] = useState<number | null>(null);
  const dark = useColorScheme() === "dark";
  const checkEdge = () => {
    const next = place.y + viewport.current + 1 < extent.current;
    if (next !== moreBelowRef.current) {
      moreBelowRef.current = next;
      setMoreBelow(next);
    }
  };

  const header = useHeaderHeight();
  const waiting = dockedReply(useMinimised(), account, thread);
  const revealReply = useRef(writing);
  const [last, measureLast] = useState({ y: 0, height: 0 });
  const [bodyTop, measureBody] = useState(0);
  const alignTurn = useCallback(() => {
    if (!revealReply.current || !last.height || !viewport.current) return;
    const y = replyAnchor(last, bodyTop, viewport.current);
    const atBody = bodyTop > 4 && y >= last.y + bodyTop - 4;
    const extra = viewport.current - (last.y + last.height - y);
    setTrim(atBody && extra > 0 ? extra : atBody && fontScale > 1.4 ? referenceEdge(viewport.current, fontScale) : null);
    scroll.current?.scrollTo({ y, animated: false });
  }, [last, bodyTop, fontScale]);
  useLayoutEffect(() => {
    revealReply.current = writing && place.followReply(carried);
    if (revealReply.current) restoring.current = null;
  }, [writing, place, carried]);
  useLayoutEffect(alignTurn, [alignTurn, writing]);
  const begin = (message: string, times: boolean) => {
    place.manualReply = false;
    restoring.current = null;
    revealReply.current = true;
    openPreview(account, thread);
    onBegin({ ...(waiting ?? { message }), account, thread, times });
  };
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
    if (!t || marked.current || preview) return;
    marked.current = true;
    if (t.unread) void act(account, thread, "read", { quiet: true });
  }, [q.data, account, thread, preview]);

  if (!q.data) {
    const row = listedRow(account, thread);
    const gone = q.error instanceof ApiError && q.error.status === 404;
    const why = q.isError && !gone ? listWaiting({ pending: false, error: q.error, offlineShown, waitedLong: false, server }) : null;
    return (
      <ScrollView style={{ backgroundColor: C.bg }} contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.page}>
        {row ? (
          <Text style={[styles.subject, textDirection(row.subject) === "rtl" && styles.rtl]} maxFontSizeMultiplier={TITLE_MAX}>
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
  const { thread: t } = q.data;
  const messages = withoutHeldReply(q.data.messages, held).filter((m) => !m.draft_id || m.draft_id !== (activeId ?? waiting?.draft.id));
  place.see(messages);
  // a thread carries Gmail's label ids; only the user's own labels have names to show
  const top = newest(messages);
  const target = replyTarget(messages, mine);
  const earlier = target && target.id !== messages[top]?.id;
  const answerIndex = answering ? messages.findIndex((m) => m.id === answering && !isDraft(m)) : -1;
  const focus = answerIndex >= 0 ? answerIndex : top;
  const isOpen = (i: number) => !isDraft(messages[i]) && (i === top || i === focus || place.opened.has(messages[i].id));
  const fold = foldRange(messages.findIndex((_, i) => isOpen(i)), place.unfolded);
  const labels = t.labels.flatMap((id) => {
    const name = accounts.data?.labels.find((l) => l.account_id === t.account_id && l.id === id)?.name;
    return name ? [name] : [];
  });

  const replyId = waiting?.message ?? (acc ? target?.id : undefined);
  const label = earlier ? `Reply to ${displayName({ name: target.from_name, email: target.from_email })}` : "Reply";
  return (
    <View style={[{ flexShrink: 1, backgroundColor: C.bg },
        // Fit the turn being answered, even when a newer note from me follows it.
        // The entire conversation is still there: drag down to look back through it.
        writing && last.height > 0 && { marginTop: header, maxHeight: last.height + 8 }]}>
    <ScrollView
      ref={scroll}
      style={{ flexGrow: 0, flexShrink: 1 }}
      contentInsetAdjustmentBehavior="never"
      contentContainerStyle={[styles.page, { paddingTop: header + PAGE_TOP }, (writing || replyId) && { paddingBottom: 8 }]}
      onTouchStart={preview ? () => openPreview(account, thread) : undefined}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      scrollEventThrottle={32}
      onLayout={(e) => {
        viewport.current = e.nativeEvent.layout.height;
        checkEdge();
        alignTurn();
      }}
      onScroll={(e) => {
        if (restoring.current === null) place.y = e.nativeEvent.contentOffset.y;
        checkEdge();
      }}
      onContentSizeChange={(_, h) => {
        extent.current = h;
        checkEdge();
        if (revealReply.current) return alignTurn();
        // back where you were before folding or unfolding, once the mail above it has its height
        const y = restoring.current;
        if (y === null) return;
        scroll.current?.scrollTo({ y: Math.min(y, Math.max(0, h - viewport.current)), animated: false });
        if (h - viewport.current >= y) restoring.current = null;
      }}
      onScrollBeginDrag={() => { place.manualReply = writing; restoring.current = null; revealReply.current = false; setTrim(null); }}
    >
      {/* an Arabic or Hebrew subject reads from the right, as its body does */}
      <Text style={[styles.subject, textDirection(t.subject) === "rtl" && styles.rtl]} maxFontSizeMultiplier={TITLE_MAX} selectable accessibilityRole="header">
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
          <DraftRow key={m.id} m={m} onEdit={() => editDraft(m)} />
        ) : (
          <MessageView
            key={m.id}
            m={m}
            mine={mine}
            fontScale={fontScale}
            windowWidth={windowWidth}
            todayDate={todayDate}
            {...messageControls(i === top || i === answerIndex, i === top && !!earlier, standalone)}
            measure={i === focus ? measureLast : undefined}
            measureBody={i === focus ? measureBody : undefined}
            open={isOpen(i)}
            onToggle={toggle}
          />
        ),
      )}
    {!writing && replyId ? (
      <View style={styles.replyRow}>
        <Pressable accessibilityRole="button" accessibilityLabel={waiting ? "Resume reply" : earlier ? label : "Write a reply"} style={({ pressed }) => [styles.reply, pressed && { opacity: 0.6 }]} onPress={() => begin(replyId, false)}>
          <SymbolView name="arrowshape.turn.up.left" size={17} tintColor={C.label} />
          <Text style={styles.replyText} maxFontSizeMultiplier={1.6} numberOfLines={1}>{waiting ? `Draft · ${waiting.draft.body.trim()}` : label}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Find time" accessibilityHint="Check your calendars to suggest a time in a reply" onPress={() => begin(replyId, true)} style={({ pressed }) => [styles.find, pressed && { opacity: 0.6 }]}>
          <SymbolView name="calendar" size={18} tintColor={C.label} />
          <Text style={styles.findText} maxFontSizeMultiplier={1.5}>Find time</Text>
        </Pressable>
      </View>
    ) : null}
    </ScrollView>
    {/* Soft edge only while there is more to read. Don't cut the last line of a fitted turn under the draft. */}
    {writing && trim !== null && !messages[focus]?.html ? (
      <View pointerEvents="none" style={[styles.edge, { backgroundColor: C.bg, height: trim }]} />
    ) : moreBelow && (!writing || last.height > viewport.current) ? (
      <View pointerEvents="none" style={[styles.edge, { backgroundImage: dark
        ? "linear-gradient(to bottom, rgba(0,0,0,0), #000000)"
        : "linear-gradient(to bottom, rgba(255,255,255,0), #ffffff)" }]} />
    ) : null}
    </View>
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
  subject: { fontSize: 26, lineHeight: 31, fontWeight: "700", color: C.label, letterSpacing: -0.5 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 10, marginBottom: 6 },
  chip: { flexDirection: "row", alignItems: "center", maxWidth: "100%", gap: 5, paddingRight: 6, paddingVertical: 2 },
  chipText: { flexShrink: 1, fontSize: 13, color: C.secondary },
  summary: { flexDirection: "row", gap: 8, padding: 12, marginTop: 8, borderRadius: 14, backgroundColor: C.fill },
  summaryText: { flex: 1, fontSize: 15, lineHeight: 20, color: C.label },
  message: { paddingTop: 11, paddingBottom: 11 },
  draftIcon: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: C.fill },
  head: { flexDirection: "row", gap: 12, alignItems: "center" },
  // the date goes under the name when both don't fit (a narrow pane beside the list), rather than cutting the name
  headTop: { flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", columnGap: 8, rowGap: 2 },
  from: { flexGrow: 1, flexShrink: 1, fontSize: 17, fontWeight: "600", color: C.label, letterSpacing: -0.4 },
  date: { flexShrink: 1, fontSize: 13, color: C.secondary },
  dateStacked: { fontSize: 13, color: C.secondary, marginTop: 2 },
  snippet: { fontSize: 15, lineHeight: 20, color: C.secondary, marginTop: 2 },
  toRow: { flexDirection: "row", gap: 8, marginTop: 2 },
  to: { flexShrink: 1, fontSize: 14, color: C.secondary },
  more: { flexShrink: 0, color: C.secondary, fontWeight: "500" },
  details: { gap: 6, marginBottom: 14, padding: 12, borderRadius: 12, backgroundColor: C.fill },
  detailRow: { flexDirection: "row", gap: 10 },
  detailRowStacked: { gap: 1 },
  detailLabel: { fontSize: 14, lineHeight: 19, color: C.secondary },
  detailValue: { fontSize: 14, lineHeight: 19, color: C.secondary },
  fold: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingVertical: 8 },
  foldCount: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: C.fill },
  foldCountText: { fontSize: 15, fontWeight: "600", color: C.secondary, fontVariant: ["tabular-nums"] },
  foldText: { fontSize: 15, fontWeight: "500", color: C.tint },
  // a full 44 pt target, its icon in line with the date above the edge
  answer: { width: 44, height: 44, marginRight: -12, alignItems: "center", justifyContent: "center" },
  edge: { position: "absolute", bottom: 0, left: 0, right: 0, height: 32 },
  replyRow: { flexDirection: "row", alignItems: "center", gap: 24, backgroundColor: C.bg },
  reply: { flexShrink: 1, minHeight: 44, flexDirection: "row", alignItems: "center", gap: 7 },
  replyText: { color: C.label, flexShrink: 1, fontWeight: "600", fontSize: 15 },
  find: { flexDirection: "row", minHeight: 44, alignItems: "center", gap: 7 },
  findText: { color: C.label, fontWeight: "600", fontSize: 15 },
  content: { marginTop: 14 },
  text: { fontSize: 17, lineHeight: BODY_LINE, color: C.label },
  rtl: { writingDirection: "rtl", textAlign: "right" },
});
