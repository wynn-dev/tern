import { SymbolView } from "expo-symbols";
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View, type ScrollViewInstance } from "react-native";
import { act, useAccounts, useThread } from "@/lib/client";
import { avatarColor, displayName, fileSize, initials, messageDate, subjectOf, withoutQuote } from "@/lib/format";
import type { Message } from "@/lib/types";
import { InviteCards } from "./InviteCards";
import { MailBody, openLink } from "./MailBody";
import { C } from "./theme";

const URL_RE = /(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/g;

function Linked({ text }: { text: string }) {
  const parts = text.split(URL_RE);
  return (
    <Text style={styles.text} selectable>
      {parts.map((p, i) =>
        i % 2 ? (
          <Text key={i} style={{ color: C.tint }} onPress={() => openLink(p)}>
            {p}
          </Text>
        ) : (
          p
        ),
      )}
    </Text>
  );
}

function Avatar({ name, email, size = 40 }: { name: string; email: string; size?: number }) {
  return (
    <View style={[styles.avatar, { width: size, height: size, borderRadius: size / 2, backgroundColor: avatarColor(email) }]}>
      <Text style={[styles.avatarText, { fontSize: size * 0.4 }]}>{initials({ name, email })}</Text>
    </View>
  );
}

function MessageView({ m, open, onToggle, last }: { m: Message; open: boolean; onToggle: () => void; last: boolean }) {
  const recipients = [...m.to, ...m.cc].map((a) => displayName(a)).join(", ");
  const plain = useMemo(() => (m.html ? null : withoutQuote(m.text)), [m.html, m.text]);
  const [showQuote, setShowQuote] = useState(false);
  return (
    <View style={[styles.message, !last && styles.messageSep]}>
      <Pressable onPress={onToggle} disabled={last} style={styles.head} accessibilityRole="button" accessibilityState={{ expanded: open }}>
        <Avatar name={m.from_name} email={m.from_email} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={styles.headTop}>
            <Text style={styles.from} numberOfLines={1}>
              {displayName({ name: m.from_name, email: m.from_email })}
            </Text>
            <Text style={styles.date}>{messageDate(m.internal_date)}</Text>
          </View>
          <Text style={styles.to} numberOfLines={1}>
            {open ? `To: ${recipients || "undisclosed recipients"}` : m.snippet}
          </Text>
        </View>
      </Pressable>
      {open ? (
        <View style={styles.content}>
          {m.html ? (
            <MailBody html={m.html} />
          ) : (
            <>
              <Linked text={showQuote ? m.text.trim() : plain!.body} />
              {plain!.quoted ? (
                <Pressable onPress={() => setShowQuote((v) => !v)} style={styles.quoteToggle} accessibilityLabel={showQuote ? "Hide quoted text" : "Show quoted text"}>
                  <SymbolView name="ellipsis" size={14} tintColor={C.secondary} />
                </Pressable>
              ) : null}
            </>
          )}
          {m.attachments.length ? (
            <View style={styles.attachments}>
              {m.attachments.map((a) => (
                <View key={a.id} style={styles.attachment}>
                  <SymbolView name="doc" size={18} tintColor={C.secondary} />
                  <View style={{ flexShrink: 1 }}>
                    <Text style={styles.attName} numberOfLines={1}>
                      {a.filename}
                    </Text>
                    <Text style={styles.attSize}>{fileSize(a.size)}</Text>
                  </View>
                </View>
              ))}
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/** A conversation, as the reader pane beside the list or as its own screen when folded. Opening it marks it read. */
export function Reader({ account, thread }: { account: string; thread: string }) {
  const q = useThread(account, thread);
  const accounts = useAccounts();
  const acc = accounts.data?.accounts.find((a) => a.id === account);
  const multi = (accounts.data?.accounts.length ?? 0) > 1;
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const scroll = useRef<ScrollViewInstance>(null);

  // read the moment it's open, as on the web
  const marked = useRef<string | null>(null);
  useEffect(() => {
    const t = q.data?.thread;
    if (!t || marked.current === `${account}:${thread}`) return;
    marked.current = `${account}:${thread}`;
    if (t.unread) void act(account, thread, "read", { quiet: true });
  }, [q.data, account, thread]);

  // a new thread opens at the top, with its unread messages and the last one expanded
  useEffect(() => {
    setOpened(new Set());
    scroll.current?.scrollTo({ y: 0, animated: false });
  }, [account, thread]);

  if (!q.data) {
    return (
      <View style={styles.center}>
        {q.isError ? <Text style={styles.to}>{q.error.message}</Text> : <ActivityIndicator />}
      </View>
    );
  }
  const { thread: t, messages } = q.data;
  const isOpen = (m: Message, i: number) => i === messages.length - 1 || opened.has(m.id) || m.labels.includes("UNREAD");
  // a thread carries Gmail's label ids; only the user's own labels have names to show
  const labels = t.labels.flatMap((id) => {
    const name = accounts.data?.labels.find((l) => l.account_id === t.account_id && l.id === id)?.name;
    return name ? [name] : [];
  });

  return (
    <ScrollView ref={scroll} style={{ backgroundColor: C.bg }} contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.page}>
      <Text style={styles.subject} selectable>
        {subjectOf(t.subject)}
      </Text>
      <View style={styles.chips}>
        {multi && acc ? (
          <View style={styles.chip}>
            <View style={[styles.chipDot, { backgroundColor: acc.color }]} />
            <Text style={styles.chipText}>{acc.email}</Text>
          </View>
        ) : null}
        {t.starred ? (
          <View style={styles.chip}>
            <SymbolView name="star.fill" size={11} tintColor={C.orange} />
            <Text style={styles.chipText}>Starred</Text>
          </View>
        ) : null}
        {labels.map((l) => (
          <View key={l} style={styles.chip}>
            <Text style={styles.chipText}>{l}</Text>
          </View>
        ))}
      </View>
      {t.summary ? (
        <View style={styles.summary}>
          <SymbolView name="sparkles" size={14} tintColor={C.secondary} />
          <Text style={styles.summaryText}>{t.summary}</Text>
        </View>
      ) : null}
      <InviteCards account={account} thread={thread} />
      {messages.map((m, i) => (
        <MessageView
          key={m.id}
          m={m}
          last={i === messages.length - 1}
          open={isOpen(m, i)}
          onToggle={() =>
            setOpened((s) => {
              const n = new Set(s);
              if (n.has(m.id)) n.delete(m.id);
              else n.add(m.id);
              return n;
            })
          }
        />
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: 18, paddingTop: 8, paddingBottom: 120 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: C.bg },
  subject: { fontSize: 24, lineHeight: 29, fontWeight: "700", color: C.label, letterSpacing: -0.5 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 10, marginBottom: 6 },
  chip: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 9, paddingVertical: 4, borderRadius: 999, backgroundColor: C.fill },
  chipDot: { width: 8, height: 8, borderRadius: 4 },
  chipText: { fontSize: 13, color: C.secondary },
  summary: { flexDirection: "row", gap: 8, padding: 12, marginTop: 8, borderRadius: 14, backgroundColor: C.fill },
  summaryText: { flex: 1, fontSize: 15, lineHeight: 20, color: C.label },
  message: { paddingTop: 16, paddingBottom: 14 },
  messageSep: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.separator },
  head: { flexDirection: "row", gap: 12, alignItems: "center" },
  headTop: { flexDirection: "row", alignItems: "baseline", gap: 8 },
  from: { flex: 1, fontSize: 17, fontWeight: "600", color: C.label, letterSpacing: -0.4 },
  date: { fontSize: 13, color: C.secondary },
  to: { fontSize: 14, color: C.secondary, marginTop: 2 },
  avatar: { alignItems: "center", justifyContent: "center" },
  avatarText: { color: "white", fontWeight: "600" },
  content: { marginTop: 14 },
  text: { fontSize: 16, lineHeight: 23, color: C.label },
  quoteToggle: { alignSelf: "flex-start", marginTop: 10, paddingHorizontal: 12, paddingVertical: 4, borderRadius: 999, backgroundColor: C.fill },
  attachments: { marginTop: 14, gap: 8 },
  attachment: { flexDirection: "row", alignItems: "center", gap: 10, padding: 10, borderRadius: 12, backgroundColor: C.fill },
  attName: { fontSize: 15, color: C.label },
  attSize: { fontSize: 12, color: C.secondary },
});
