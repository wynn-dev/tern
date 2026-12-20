import { router } from "expo-router";
// Expo Router's own context menu, the one its Link previews use: UIKit's, with a preview we draw and actions we run,
// and no navigation of its own (a row opens a thread in the reader pane unfolded, not by pushing a route)
import { NativeLinkPreview, NativeLinkPreviewAction, NativeLinkPreviewContent } from "expo-router/build/link/preview/native";
import { memo, useEffect, useState, type ReactElement } from "react";
import { ActivityIndicator, Dimensions, ScrollView, StyleSheet, Text, View } from "react-native";
import { act, useThread } from "@/lib/client";
import { deleteDraftRows } from "@/lib/draftRows";
import { avatarColor, displayName, initials, messageDate, offersReplyAll, recipientsLine, subjectOf, withoutQuote } from "@/lib/format";
import { menuFor, previewSize, type RowMenuItem } from "@/lib/rowMenu";
import { isDraft, newest } from "@/lib/reader";
import { DELETE_DRAFT } from "@/lib/row";
import { threadKey, type Thread } from "@/lib/types";
import { useUi } from "@/lib/ui";
import { animatePicking } from "./listGestures";
import { MailBody } from "./MailBody";
import { C } from "./theme";

/** Does what a row's menu item says, from its long-press menu or VoiceOver's actions rotor. */
export function runRowItem(t: Thread, item: RowMenuItem) {
  if (item.action) return void act(t.account_id, t.thread_id, item.action);
  if (item.id === DELETE_DRAFT.id) return deleteDraftRows([t]);
  if (item.compose) return router.push({ pathname: "/compose", params: { mode: item.compose, account: t.account_id, thread: t.thread_id } });
  // Select: picking starts with this row picked, as a long press in Photos or Files does
  if (item.id !== "select") return;
  animatePicking();
  useUi.getState().startPicking([threadKey(t)]);
}

/**
 * A list row's long press, as Mail's: the row lifts, the thread's newest message shows above it as it will read
 * (nothing is marked read), and the actions sit under it, so a mail can be checked and dealt with without opening it.
 * Tapping the preview opens the thread.
 */
export const RowMenu = memo(function RowMenu({
  thread: t,
  mine,
  mineSet,
  size,
  onOpen,
  children,
}: {
  thread: Thread;
  mine: string[];
  mineSet?: ReadonlySet<string>;
  size?: { width: number; height: number };
  onOpen: (t: Thread) => void;
  children: ReactElement;
}) {
  const [open, setOpen] = useState(false);
  const [replyAll, setReplyAll] = useState<boolean | undefined>(undefined);
  const cardSize = size ?? previewSize(Dimensions.get("window").width, Dimensions.get("window").height);
  const run = (item: RowMenuItem) => runRowItem(t, item);
  // Only compute menu items (and mount the thread query observer inside Preview) once this row's menu actually opens:
  // avoids a QueryObserver, useWindowDimensions subscription, Set allocation, and menuFor() on every scrolled row.
  const groups = open ? menuFor(t, { replyAll }) : [];
  return (
    <NativeLinkPreview
      previewActivationPath={undefined}
      onWillPreviewOpen={() => setOpen(true)}
      onPreviewDidClose={() => {
        setOpen(false);
        setReplyAll(undefined);
      }}
      onPreviewTapped={() => onOpen(t)}
      style={styles.contents}
      disableForceFlatten
    >
      {children}
      <NativeLinkPreviewContent preferredContentSize={cardSize}>
        {open ? <Preview t={t} mine={mine} mineSet={mineSet} onReplyAll={setReplyAll} /> : null}
      </NativeLinkPreviewContent>
      {/* the actions mount as the menu opens, not with every row: a row's dozen native menu items cost a frame now
          and then as the list scrolls. The router's view (patched) has UIKit wait the moment for them. */}
      {(open ? groups : []).map((g, gi) => (
        <NativeLinkPreviewAction key={gi} identifier={`${threadKey(t)}:g${gi}`} title="" displayInline onSelected={() => {}}>
          {g.map((item) => (
            <NativeLinkPreviewAction
              key={item.id}
              identifier={`${threadKey(t)}:${item.id}`}
              title={item.title}
              icon={item.icon}
              destructive={item.destructive}
              onSelected={() => run(item)}
            />
          ))}
        </NativeLinkPreviewAction>
      ))}
    </NativeLinkPreview>
  );
});

/** The thread as the reader will show it, its newest message first and cut off at the preview's foot. */
function Preview({
  t,
  mine,
  mineSet,
  onReplyAll,
}: {
  t: Thread;
  mine: string[];
  mineSet?: ReadonlySet<string>;
  onReplyAll: (value: boolean | undefined) => void;
}) {
  // the thread loads as the preview opens (not before: a list of rows would ask for every thread), and Reply All
  // goes once its newest message turns out to reach only one person
  const q = useThread(t.account_id, t.thread_id);
  const messages = q.data?.messages ?? [];
  useEffect(() => {
    const sent = messages.filter((msg) => !isDraft(msg));
    const own = mineSet ?? new Set(mine.map((e) => e.toLowerCase()));
    const answered = sent.findLast((msg) => !own.has(msg.from_email.toLowerCase())) ?? sent.at(-1);
    onReplyAll(answered ? offersReplyAll(answered, mine) : undefined);
  }, [messages, mine, mineSet, onReplyAll]);
  const m = messages.length ? messages[newest(messages)] : undefined;
  const from = m ? displayName({ name: m.from_name, email: m.from_email }) : null;
  const plain = m && !m.html ? withoutQuote(m.text).body : null;
  return (
    // the preview is a picture to tap, not a page to use: its touches go to the menu, which opens the thread. It fills
    // the card UIKit sizes from preferredContentSize (sized to the card once it shows, not to the window)
    <View style={styles.preview} pointerEvents="none">
      <ScrollView scrollEnabled={false} contentContainerStyle={styles.page}>
        <Text style={styles.subject} numberOfLines={3} maxFontSizeMultiplier={1.6}>
          {subjectOf(t.subject)}
        </Text>
        {m ? (
          <>
            <View style={styles.head}>
              <View style={[styles.avatar, { backgroundColor: avatarColor(m.from_email) }]}>
                <Text style={styles.avatarText} allowFontScaling={false}>
                  {initials({ name: m.from_name, email: m.from_email })}
                </Text>
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <View style={styles.headTop}>
                  <Text style={styles.from} numberOfLines={1}>
                    {from}
                  </Text>
                  <Text style={styles.date} numberOfLines={1}>
                    {messageDate(m.internal_date)}
                  </Text>
                </View>
                <Text style={styles.to} numberOfLines={1}>
                  {recipientsLine(m, mine)}
                </Text>
              </View>
            </View>
            <View style={styles.body}>
              {m.html ? <MailBody id={`${m.account_id}:${m.id}`} html={m.html} text={m.text} title={from ?? undefined} chrome={false} /> : <Text style={styles.text}>{plain}</Text>}
            </View>
          </>
        ) : q.isError ? (
          <Text style={styles.note}>{t.snippet}</Text>
        ) : (
          <ActivityIndicator style={{ marginTop: 32 }} />
        )}
      </ScrollView>
      {/* how many more there are, when the newest isn't the only message */}
      {messages.filter((x) => !isDraft(x)).length > 1 ? (
        <View style={styles.count}>
          <Text style={styles.countText}>{`${messages.filter((x) => !isDraft(x)).length} messages`}</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  contents: { display: "contents" },
  preview: { flex: 1, backgroundColor: C.bg, overflow: "hidden" },
  page: { paddingHorizontal: 18, paddingTop: 16, paddingBottom: 24 },
  subject: { fontSize: 20, lineHeight: 25, fontWeight: "700", color: C.label, letterSpacing: -0.4 },
  head: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 14 },
  avatar: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  avatarText: { color: "white", fontWeight: "600", fontSize: 14 },
  headTop: { flexDirection: "row", alignItems: "baseline", gap: 8 },
  from: { flex: 1, fontSize: 16, fontWeight: "600", color: C.label },
  date: { fontSize: 13, color: C.secondary },
  to: { fontSize: 13, color: C.secondary, marginTop: 1 },
  body: { marginTop: 14 },
  text: { fontSize: 16, lineHeight: 23, color: C.label },
  note: { fontSize: 15, lineHeight: 20, color: C.secondary, marginTop: 12 },
  count: { position: "absolute", right: 12, bottom: 12, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, backgroundColor: C.fill },
  countText: { fontSize: 13, fontWeight: "500", color: C.secondary },
});
