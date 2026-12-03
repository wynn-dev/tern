import { router, Stack, useLocalSearchParams, useNavigation, usePreventRemove } from "expo-router";
import * as Haptics from "expo-haptics";
import { useEffect, useMemo, useRef, useState } from "react";
import { ActionSheetIOS, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type TextInputInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { C } from "@/components/theme";
import { api, queryClient, useAccounts, useThread, useToast } from "@/lib/client";
import { draftEdited, forwardSubject, quoted, replyRecipients, replySubject, type Draft } from "@/lib/format";
import { useUi } from "@/lib/ui";

type Mode = "new" | "reply" | "replyAll" | "forward";

function Field({ label, children, onPress }: { label: string; children: React.ReactNode; onPress?: () => void }) {
  return (
    <Pressable style={styles.field} onPress={onPress} disabled={!onPress}>
      <Text style={styles.label}>{label}</Text>
      <View style={{ flex: 1 }}>{children}</View>
    </Pressable>
  );
}

/** New mail, reply, reply all and forward, from any account: a sheet like Mail's. */
export default function Compose() {
  const { left, right } = useSafeAreaInsets();
  const p = useLocalSearchParams<{ mode?: Mode; account?: string; thread?: string }>();
  const mode: Mode = p.mode ?? "new";
  const accounts = useAccounts();
  const list = accounts.data?.accounts ?? [];
  const source = useThread(mode === "new" ? undefined : p.account, mode === "new" ? undefined : p.thread);
  const scoped = useUi((s) => s.account);

  const [from, setFrom] = useState<string | null>(p.account ?? scoped ?? null);
  const [to, setTo] = useState("");
  const [cc, setCc] = useState("");
  const [bcc, setBcc] = useState("");
  const [showCc, setShowCc] = useState(false);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const navigation = useNavigation();
  // set when the sheet may close (deleted or sent): what to do once the draft no longer holds it open
  const [leaving, setLeaving] = useState<null | (() => void)>(null);
  const filled = useRef(false);
  // the draft as it opened (a reply's address, subject and quote): what it holds beyond that is what's been written
  const start = useRef<Draft>({ to: "", cc: "", bcc: "", subject: "", body: "" });
  const bodyRef = useRef<TextInputInstance>(null);
  const toRef = useRef<TextInputInstance>(null);
  const ccRef = useRef<TextInputInstance>(null);
  const bccRef = useRef<TextInputInstance>(null);
  const subjectRef = useRef<TextInputInstance>(null);

  useEffect(() => {
    if (!from && list.length) setFrom(list[0].id);
  }, [from, list]);

  // a reply starts addressed, with the subject and the quoted original
  useEffect(() => {
    if (filled.current || mode === "new" || !source.data || !list.length) return;
    filled.current = true;
    const { thread: t, messages } = source.data;
    const last = messages.at(-1);
    const r = mode === "forward" ? { to: "", cc: "" } : replyRecipients(messages, list.map((a) => a.email), mode === "replyAll");
    start.current = { ...r, bcc: "", subject: mode === "forward" ? forwardSubject(t.subject) : replySubject(t.subject), body: last ? quoted(last, mode) : "" };
    if (mode !== "forward") {
      setTo(r.to);
      setCc(r.cc);
      if (r.cc) setShowCc(true);
    }
    setSubject(start.current.subject);
    setBody(start.current.body);
    setTimeout(() => bodyRef.current?.setSelection?.(0, 0), 50);
  }, [mode, source.data, list]);

  const account = list.find((a) => a.id === from);
  const dirty = draftEdited({ to, cc, bcc, subject, body }, start.current);
  const canSend = !!account && !!to.trim() && !sending;
  const title = useMemo(() => subject.trim() || ({ new: "New Message", reply: "Reply", replyAll: "Reply All", forward: "Forward" } as const)[mode], [subject, mode]);

  const pickFrom = () => {
    if (list.length < 2) return;
    ActionSheetIOS.showActionSheetWithOptions({ title: "Send from", options: [...list.map((a) => a.email), "Cancel"], cancelButtonIndex: list.length }, (i) => {
      if (i < list.length) setFrom(list[i].id);
    });
  };

  // A draft with something in it holds the sheet open: Cancel and a swipe down both ask first, as in Mail
  usePreventRemove(dirty && !leaving, ({ data }) => {
    ActionSheetIOS.showActionSheetWithOptions({ options: ["Delete Draft", "Keep Editing"], destructiveButtonIndex: 0, cancelButtonIndex: 1 }, (i) => {
      if (i === 0) setLeaving(() => () => navigation.dispatch(data.action));
    });
  });
  useEffect(() => leaving?.(), [leaving]);

  const cancel = () => router.back();

  const send = async () => {
    if (!account || !canSend) return;
    setSending(true);
    try {
      await api.send({
        accountId: account.id,
        to: to.trim(),
        cc: cc.trim() || undefined,
        bcc: bcc.trim() || undefined,
        subject: subject.trim(),
        text: body,
        // a reply stays in its conversation, if it's in the account it's sent from
        threadId: mode !== "new" && mode !== "forward" && p.account === account.id ? p.thread : undefined,
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      useToast.getState().show("Sent");
      void queryClient.invalidateQueries({ queryKey: ["threads"] });
      if (p.account && p.thread) void queryClient.invalidateQueries({ queryKey: ["thread", p.account, p.thread] });
      setLeaving(() => () => router.back());
    } catch (e) {
      setSending(false);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      ActionSheetIOS.showActionSheetWithOptions({ title: "Couldn't send", message: e instanceof Error ? e.message : String(e), options: ["OK"] }, () => {});
    }
  };

  return (
    <>
      <Stack.Screen options={{ title, headerLargeTitle: false }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button icon="xmark" onPress={cancel} accessibilityLabel="Cancel" />
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button icon="arrow.up" variant="prominent" disabled={!canSend} onPress={send} accessibilityLabel="Send" />
      </Stack.Toolbar>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: C.bg, paddingLeft: left, paddingRight: right }} keyboardVerticalOffset={56}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1 }}>
          {/* as in Mail, tapping a field's label puts the cursor in it, and return moves to the next field */}
          <Field label="To:" onPress={() => toRef.current?.focus()}>
            <TextInput ref={toRef} returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => subjectRef.current?.focus()} style={styles.input} value={to} onChangeText={setTo} autoFocus={mode === "new" || mode === "forward"} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} textContentType="emailAddress" />
          </Field>
          {showCc ? (
            <>
              <Field label="Cc:" onPress={() => ccRef.current?.focus()}>
                <TextInput ref={ccRef} returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => bccRef.current?.focus()} style={styles.input} value={cc} onChangeText={setCc} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} />
              </Field>
              <Field label="Bcc:" onPress={() => bccRef.current?.focus()}>
                <TextInput ref={bccRef} returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => subjectRef.current?.focus()} style={styles.input} value={bcc} onChangeText={setBcc} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} />
              </Field>
            </>
          ) : (
            <Field label="Cc/Bcc, From:" onPress={() => setShowCc(true)}>
              <Text style={styles.value} numberOfLines={1}>
                {account?.email ?? ""}
              </Text>
            </Field>
          )}
          {showCc ? (
            <Field label="From:" onPress={list.length > 1 ? pickFrom : undefined}>
              <View style={styles.fromRow}>
                {account ? <View style={[styles.dot, { backgroundColor: account.color }]} /> : null}
                <Text style={styles.value} numberOfLines={1}>
                  {account?.email ?? ""}
                </Text>
              </View>
            </Field>
          ) : null}
          <Field label="Subject:" onPress={() => subjectRef.current?.focus()}>
            <TextInput ref={subjectRef} returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => bodyRef.current?.focus()} style={styles.input} value={subject} onChangeText={setSubject} />
          </Field>
          <TextInput
            ref={bodyRef}
            style={styles.body}
            value={body}
            onChangeText={setBody}
            multiline
            autoFocus={mode === "reply" || mode === "replyAll"}
            scrollEnabled={false}
            textAlignVertical="top"
            placeholder=""
          />
        </ScrollView>
      </KeyboardAvoidingView>
    </>
  );
}

const styles = StyleSheet.create({
  field: { flexDirection: "row", alignItems: "center", minHeight: 44, marginLeft: 16, paddingRight: 16, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.separator },
  label: { fontSize: 16, color: C.secondary, marginRight: 6 },
  input: { fontSize: 16, color: C.label, paddingVertical: 11 },
  value: { fontSize: 16, color: C.secondary },
  fromRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  body: { flex: 1, minHeight: 240, fontSize: 16, lineHeight: 22, color: C.label, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 40 },
});
