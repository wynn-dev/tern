import { useQuery } from "@tanstack/react-query";
import { router, Stack, useLocalSearchParams, useNavigation, usePreventRemove } from "expo-router";
import * as Haptics from "expo-haptics";
import { forwardRef, useEffect, useMemo, useRef, useState } from "react";
import { ActionSheetIOS, ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type TextInputInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { C } from "@/components/theme";
import { api, useAccounts, useThread, useToast } from "@/lib/client";
import {
  answered, fromMailto, invalid, isDraft, listOf, newDraftId, noRecipients, opening, parseAddress, pick, recipientsOf, resolve, savedForm, settle, shownAs, suggest, typed, without,
  type ComposeDraft, type Contact, type Mode, type Recipients,
} from "@/lib/compose";
import { discardDraft, isKept, openDraft, SAVE_MS, saveDraft, takeDraft } from "@/lib/drafts";
import { displayName, draftEdited, fileSize, messageDate, withoutQuote } from "@/lib/format";
import { send as sendHeld } from "@/lib/outbox";
import type { Message } from "@/lib/types";
import { useUi } from "@/lib/ui";

type Which = "to" | "cc" | "bcc";

function Field({ label, children, onPress, a11y }: { label: string; children: React.ReactNode; onPress?: () => void; a11y?: { label: string; hint?: string } }) {
  return (
    <Pressable
      style={styles.field}
      onPress={onPress}
      disabled={!onPress}
      // a row holding a text field mustn't be one VoiceOver element, or the field inside can't be reached
      accessible={!!a11y}
      accessibilityRole={a11y ? "button" : undefined}
      accessibilityLabel={a11y?.label}
      accessibilityHint={a11y?.hint}
    >
      <Text style={styles.label} importantForAccessibility="no" accessibilityElementsHidden>
        {label}
      </Text>
      <View style={styles.fieldBody}>{children}</View>
    </Pressable>
  );
}

/**
 * To, Cc or Bcc as Mail has them: the addresses done are names in the tint colour (red when they aren't an address),
 * and the cursor sits after them. Backspace at the start selects the last one, and again removes it.
 */
const RecipientField = forwardRef<TextInputInstance, {
  label: string;
  value: Recipients;
  onChange: (r: Recipients) => void;
  names: Map<string, string>;
  onFocus: () => void;
  onBlur: () => void;
  onSubmit: () => void;
  autoFocus?: boolean;
}>(function RecipientField({ label, value, onChange, names, onFocus, onBlur, onSubmit, autoFocus }, ref) {
  const [chosen, setChosen] = useState<number | null>(null);
  const input = useRef<TextInputInstance>(null);
  const focus = () => input.current?.focus();
  return (
    <Field label={`${label}:`} onPress={focus}>
      <View style={styles.recipients}>
        {value.entries.map((e, i) => {
          const name = shownAs(e, names);
          const bad = invalid({ entries: [e], typing: "" }).length > 0;
          const on = chosen === i;
          return (
            <Pressable
              key={`${i}:${e}`}
              onPress={() => {
                setChosen(on ? null : i);
                focus();
              }}
              accessibilityRole="button"
              accessibilityLabel={`${label} ${name}${bad ? ", not an email address" : ""}`}
              accessibilityHint="Double tap to select, then delete to remove"
              accessibilityActions={[{ name: "delete", label: "Remove" }]}
              onAccessibilityAction={() => onChange(without(value, i))}
              style={[styles.chip, on && styles.chipOn]}
              hitSlop={{ top: 6, bottom: 6 }}
            >
              <Text style={[styles.chipText, bad && styles.chipBad, on && styles.chipTextOn]} numberOfLines={1}>
                {name}
                {on ? "" : ","}
              </Text>
            </Pressable>
          );
        })}
        <TextInput
          ref={(r) => {
            input.current = r;
            if (typeof ref === "function") ref(r);
            else if (ref) ref.current = r;
          }}
          accessibilityLabel={label}
          style={[styles.input, styles.recipientInput]}
          value={value.typing}
          onChangeText={(t) => {
            setChosen(null);
            onChange(typed(value, t));
          }}
          onKeyPress={({ nativeEvent }) => {
            if (nativeEvent.key !== "Backspace" || value.typing) return;
            if (chosen !== null) {
              onChange(without(value, chosen));
              setChosen(null);
            } else if (value.entries.length) setChosen(value.entries.length - 1);
          }}
          onFocus={onFocus}
          onBlur={() => {
            setChosen(null);
            onBlur();
          }}
          // return finishes the address being typed; on an empty one it moves on, as in Mail
          submitBehavior="submit"
          returnKeyType="next"
          onSubmitEditing={() => (value.typing.trim() ? onChange(settle(value)) : onSubmit())}
          autoFocus={autoFocus}
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          textContentType="emailAddress"
          caretHidden={chosen !== null}
        />
      </View>
    </Field>
  );
});

/** The people your mail knows matching what's typed: a tap puts one in the field. */
function Suggestions({ list, onPick }: { list: Contact[]; onPick: (c: Contact) => void }) {
  return (
    <View accessibilityRole="list">
      {list.map((c) => (
        <Pressable key={c.email} onPress={() => onPick(c)} style={({ pressed }) => [styles.suggestion, pressed && { backgroundColor: C.selected }]} accessibilityRole="button" accessibilityLabel={c.name ? `${c.name}, ${c.email}` : c.email}>
          <Text style={styles.suggestionName} numberOfLines={1}>
            {c.name || c.email}
          </Text>
          {c.name ? (
            <Text style={styles.suggestionEmail} numberOfLines={1}>
              {c.email}
            </Text>
          ) : null}
        </Pressable>
      ))}
      {/* inset as the fields' are; a pressed row still lights edge to edge */}
      <View style={styles.suggestionsEnd} />
    </View>
  );
}

/**
 * What the reply quotes or the forward carries, under what you write: the server puts it in the message as Gmail
 * would (the original's own HTML kept), so here it's shown, quiet, and opened in full with a tap.
 */
function Original({ m, mode }: { m: Message; mode: Mode }) {
  const [open, setOpen] = useState(false);
  const text = (mode === "forward" ? m.text : withoutQuote(m.text).body).trim() || m.snippet;
  const who = m.from_name ? `${m.from_name} <${m.from_email}>` : m.from_email;
  const heading = mode === "forward" ? "Forwarded message" : `On ${messageDate(m.internal_date)}, ${displayName({ name: m.from_name, email: m.from_email })} wrote:`;
  return (
    <Pressable
      onPress={() => setOpen((o) => !o)}
      style={styles.original}
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      accessibilityLabel={mode === "forward" ? `Forwarded message from ${who}` : `Quoted message from ${displayName({ name: m.from_name, email: m.from_email })}`}
      accessibilityHint={open ? "Double tap to show less" : "Double tap to show all of it"}
    >
      <Text style={styles.originalHead}>{heading}</Text>
      {mode === "forward" ? (
        <Text style={styles.originalMeta}>
          {`From: ${who}\n${messageDate(m.internal_date)}\nSubject: ${m.subject}`}
        </Text>
      ) : null}
      <View style={styles.quote}>
        <Text style={styles.originalText} numberOfLines={open ? undefined : 4}>
          {text}
        </Text>
      </View>
      {mode === "forward" && m.attachments.length ? (
        <View style={styles.files}>
          {m.attachments.map((a) => (
            <Text key={a.id} style={styles.file} numberOfLines={1}>
              {`${a.filename}  ·  ${fileSize(a.size)}`}
            </Text>
          ))}
        </View>
      ) : null}
    </Pressable>
  );
}

/**
 * New mail, reply, reply all and forward, from any account: a sheet like Mail's. A draft in Drafts opens by its message
 * (`draft`) or its thread (`draftThread`) with `account`, as a list or a thread links to it.
 */
export default function Compose() {
  const p = useLocalSearchParams<{ draft?: string; draftThread?: string; account?: string }>();
  if (p.account && (p.draft || p.draftThread)) return <OpenDraft account={p.account} which={p.draft ? { messageId: p.draft } : { threadId: p.draftThread! }} />;
  return <Composer />;
}

/** A draft on its way from Tern: the sheet opens at once and becomes the composer as it comes. */
function OpenDraft({ account, which }: { account: string; which: { messageId: string } | { threadId: string } }) {
  useEffect(() => {
    void openDraft(account, which, true).then((ok) => !ok && router.back());
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <View style={{ flex: 1, backgroundColor: C.bg, alignItems: "center", justifyContent: "center" }}>
      <Stack.Screen options={{ title: "Draft", headerLargeTitle: false }} />
      <ActivityIndicator accessibilityLabel="Opening the draft" />
    </View>
  );
}

function Composer() {
  const { left, right } = useSafeAreaInsets();
  const p = useLocalSearchParams<{ mode?: Mode; account?: string; thread?: string; message?: string; restore?: string; mailto?: string }>();
  // a draft opened again (from Drafts, after Undo, or a send Gmail refused) is as it was, reply or not
  // so is a mailto: link tapped in a message, as a new one addressed from it
  const [restored] = useState<ComposeDraft | undefined>(() => takeDraft(p.restore) ?? (p.mailto ? { id: newDraftId(), mode: "new", from: null, ...fromMailto(p.mailto) } : undefined));
  // its id in Drafts, and what it carries beyond the fields (the message it answers, its files, Gmail's own body)
  const id = useRef(restored?.id ?? newDraftId());
  const [pinned] = useState(() => ({ quote: restored?.quote, forward: restored?.forward, files: restored?.files, original: restored?.original }));
  const mode: Mode = restored?.mode ?? p.mode ?? "new";
  const srcAccount = restored ? restored.account : p.account;
  const srcThread = restored ? restored.thread : p.thread;
  const accounts = useAccounts();
  const list = accounts.data?.accounts ?? [];
  const source = useThread(mode === "new" ? undefined : srcAccount, mode === "new" ? undefined : srcThread);
  // a reopened draft answers the message it did, even if the thread has moved on since; a reply begun on one message
  // of the thread (the reader's Reply on it) answers that one rather than the newest
  const at = pinned.quote ?? pinned.forward ?? (restored ? undefined : p.message);
  const original = useMemo(() => {
    const ms = source.data?.messages;
    return ms && ((at && ms.find((m) => m.id === at && !isDraft(m))) || answered(ms));
  }, [source.data, at]);
  const contacts = useQuery({ queryKey: ["contacts"], queryFn: () => api.contacts(), staleTime: 5 * 60_000 });

  // a new message goes from the account the list is showing, if it's showing one
  const [from, setFrom] = useState<string | null>(() => restored?.from ?? srcAccount ?? useUi.getState().account ?? null);
  const [to, setTo] = useState<Recipients>(restored ? recipientsOf(restored.to) : noRecipients);
  const [cc, setCc] = useState<Recipients>(restored ? recipientsOf(restored.cc) : noRecipients);
  const [bcc, setBcc] = useState<Recipients>(restored ? recipientsOf(restored.bcc) : noRecipients);
  const [showCc, setShowCc] = useState(!!(restored?.cc || restored?.bcc));
  const [subject, setSubject] = useState(restored?.subject ?? "");
  const [body, setBody] = useState(restored?.body ?? "");
  const [sending, setSending] = useState(false);
  const [focused, setFocused] = useState<Which | null>(null);
  const navigation = useNavigation();
  // set when the sheet may close (deleted or sent): what to do once the draft no longer holds it open
  const [leaving, setLeaving] = useState<null | (() => void)>(null);
  const filled = useRef(!!restored);
  // the draft as it opened (a reply's address and subject): what it holds beyond that is what's been written
  const start = useRef({ to: "", cc: "", bcc: "", subject: "", body: "" });
  const bodyRef = useRef<TextInputInstance>(null);
  const refs = { to: useRef<TextInputInstance>(null), cc: useRef<TextInputInstance>(null), bcc: useRef<TextInputInstance>(null) };
  const subjectRef = useRef<TextInputInstance>(null);
  // the cursor starts where writing starts: the first field that's still empty, the body of a reply
  const [first] = useState(() => (restored ? (!restored.to ? "to" : !restored.subject ? "subject" : "body") : mode === "reply" || mode === "replyAll" ? "body" : "to"));

  // a new message goes from the account the list shows, else the first; a reply or forward from the thread's own
  const scoped = useMemo(() => list.find((a) => a.id === from)?.id ?? list[0]?.id ?? null, [from, list]);
  useEffect(() => {
    if (scoped && scoped !== from) setFrom(scoped);
  }, [scoped, from]);

  // a reply starts addressed and titled; what it answers shows under the body
  useEffect(() => {
    if (filled.current || mode === "new" || !source.data || !list.length) return;
    filled.current = true;
    const o = opening(mode, source.data.thread.subject, source.data.messages, list.map((a) => a.email), at);
    start.current = { to: o.to, cc: o.cc, bcc: "", subject: o.subject, body: "" };
    setTo(recipientsOf(o.to));
    setCc(recipientsOf(o.cc));
    if (o.cc) setShowCc(true);
    setSubject(o.subject);
  }, [mode, source.data, list, at]);

  const account = list.find((a) => a.id === from);
  // a reply or forward goes from the thread's account: the message it quotes or carries, and its thread, are only there
  const fromLocked = mode !== "new";
  const draft = (): ComposeDraft =>
    resolve({ id: id.current, mode, from, account: srcAccount, thread: srcThread, to: listOf(to), cc: listOf(cc), bcc: listOf(bcc), subject, body, ...pinned }, original, !!restored);
  const dirty = draftEdited({ to: listOf(to), cc: listOf(cc), bcc: listOf(bcc), subject, body }, start.current);
  const anyone = !!(listOf(to) || listOf(cc) || listOf(bcc));
  // a reply or forward can't go before what it answers has loaded (a draft's own forward, from the web, has no thread)
  const ready = mode === "new" || !srcAccount || !srcThread || !!source.data || source.isError;
  const canSend = !!account && anyone && ready && !sending;
  const title = subject.trim() || ({ new: "New Message", reply: "Reply", replyAll: "Reply All", forward: "Forward" } as const)[mode];

  const names = useMemo(() => new Map((contacts.data?.contacts ?? []).filter((c) => c.name).map((c) => [c.email, c.name])), [contacts.data]);
  const field = { to: [to, setTo], cc: [cc, setCc], bcc: [bcc, setBcc] } as const;
  const suggestions = useMemo(() => {
    if (!focused) return [];
    const r = field[focused][0];
    const taken = new Set([to, cc, bcc].flatMap((f) => f.entries.map((e) => parseAddress(e).email)));
    return suggest(contacts.data?.contacts ?? [], r.typing, taken);
  }, [focused, to, cc, bcc, contacts.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const pickFrom = () => {
    if (list.length < 2 || fromLocked) return;
    ActionSheetIOS.showActionSheetWithOptions({ title: "Send from", options: [...list.map((a) => a.email), "Cancel"], cancelButtonIndex: list.length }, (i) => {
      if (i < list.length) {
        void Haptics.selectionAsync();
        setFrom(list[i].id);
      }
    });
  };

  // Drafts: what's written is saved a moment after each change (to Gmail's Drafts too), so nothing is lost to a
  // crash, a dead battery or closing the app, and it's there on the computer. One opened and left as it was isn't saved.
  const latest = useRef<ComposeDraft>(null!);
  latest.current = draft();
  const form = savedForm(latest.current);
  const saved = useRef<string | null>(restored && isKept(restored.id) ? savedForm(restored) : null);
  // in Drafts: a draft written and then cleared still asks before it goes, so it doesn't sit there empty
  const [inDrafts, setInDrafts] = useState(saved.current !== null);
  // sent or deleted: nothing more is saved, and a save refused for it doesn't start a new draft
  const done = useRef(false);
  const save = async (now = false, again = false): Promise<string | null> => {
    const d = latest.current;
    // accounts still loading: there's nowhere to keep it yet
    if (!d.from) return "Tern hasn't said which accounts you have yet.";
    try {
      if (await saveDraft(d, now)) {
        saved.current = savedForm(d);
        setInDrafts(true);
        return null;
      }
      if (done.current || again) return null;
      // sent or deleted elsewhere while it was open here: what it holds carries on as a new draft
      id.current = newDraftId();
      latest.current = { ...d, id: id.current };
      return await save(now, true);
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  };
  useEffect(() => {
    if (sending || done.current || !from || form === saved.current || (saved.current === null && !dirty)) return;
    const t = setTimeout(() => void save(), SAVE_MS);
    return () => clearTimeout(t);
  }, [form, sending]); // eslint-disable-line react-hooks/exhaustive-deps

  // A draft with something in it holds the sheet open: Cancel and a swipe down both ask first, as in Mail
  usePreventRemove((dirty || inDrafts) && !leaving, ({ data }) => {
    const leave = () => setLeaving(() => () => navigation.dispatch(data.action));
    const discard = () => {
      done.current = true;
      discardDraft(latest.current);
      leave();
    };
    ActionSheetIOS.showActionSheetWithOptions({ options: ["Delete Draft", "Save Draft", "Cancel"], destructiveButtonIndex: 0, cancelButtonIndex: 2 }, async (i) => {
      if (i === 0) return discard();
      if (i !== 1) return;
      // put away: on to Gmail at once, not when its turn comes
      const why = await save(true);
      if (!why) {
        useToast.getState().show("Saved to Drafts");
        return leave();
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      Alert.alert("Couldn't save the draft", why, [
        { text: "Keep Editing", style: "cancel", isPreferred: true },
        { text: "Delete Draft", style: "destructive", onPress: discard },
      ]);
    });
  });
  useEffect(() => leaving?.(), [leaving]);

  const cancel = () => router.back();

  const go = async () => {
    if (!account || !canSend) return;
    const d = draft();
    setSending(true);
    done.current = true;
    try {
      await sendHeld(d);
      setLeaving(() => () => router.back());
    } catch (e) {
      done.current = false;
      setSending(false);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      Alert.alert("Couldn't send", e instanceof Error ? e.message : String(e));
    }
  };

  const trySend = () => {
    if (!canSend) return;
    // the address being typed counts: settle every field so what's sent is what's shown
    setTo(settle(to));
    setCc(settle(cc));
    setBcc(settle(bcc));
    const bad = invalid(to, cc, bcc);
    if (bad.length) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      Alert.alert(bad.length > 1 ? "Some addresses aren't right" : "An address isn't right", `${bad.map((b) => `“${b}”`).join(", ")} ${bad.length > 1 ? "aren't email addresses" : "isn't an email address"}.`);
      return;
    }
    if (!subject.trim())
      return Alert.alert("No Subject", "This message has no subject. Send it anyway?", [
        { text: "Cancel", style: "cancel" },
        { text: "Send", isPreferred: true, onPress: () => void go() },
      ]);
    void go();
  };

  const recipient = (which: Which, label: string, nextField: () => void, autoFocus?: boolean) => {
    const [value, set] = field[which];
    return (
      <>
        <RecipientField
          ref={refs[which]}
          label={label}
          value={value}
          onChange={set}
          names={names}
          onFocus={() => setFocused(which)}
          onBlur={() => {
            setFocused((f) => (f === which ? null : f));
            set((r) => settle(r));
          }}
          onSubmit={nextField}
          autoFocus={autoFocus}
        />
        {focused === which && suggestions.length ? (
          <Suggestions
            list={suggestions}
            onPick={(c) => {
              void Haptics.selectionAsync();
              set((r) => pick(r, c));
            }}
          />
        ) : null}
      </>
    );
  };

  const fromLabel = account?.email ?? "";
  return (
    <>
      <Stack.Screen options={{ title, headerLargeTitle: false }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button icon="xmark" onPress={cancel} accessibilityLabel="Cancel" />
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        {sending ? (
          <Stack.Toolbar.View>
            <ActivityIndicator accessibilityLabel="Sending" />
          </Stack.Toolbar.View>
        ) : (
          <Stack.Toolbar.Button icon="arrow.up" variant="prominent" disabled={!canSend} onPress={trySend} accessibilityLabel="Send" />
        )}
      </Stack.Toolbar>
      <ScrollView
        style={{ flex: 1, backgroundColor: C.bg }}
        contentContainerStyle={{ flexGrow: 1, paddingLeft: left, paddingRight: right }}
        keyboardShouldPersistTaps="handled"
        // the sheet's content ends above the keyboard, and the caret is scrolled into view as you write
        automaticallyAdjustKeyboardInsets
        keyboardDismissMode="interactive"
      >
        {/* as in Mail, tapping a field's label puts the cursor in it, and return moves to the next field */}
        {recipient("to", "To", () => (showCc ? refs.cc : subjectRef).current?.focus(), first === "to")}
        {showCc ? (
          <>
            {recipient("cc", "Cc", () => refs.bcc.current?.focus())}
            {recipient("bcc", "Bcc", () => subjectRef.current?.focus())}
            <Field
              label="From:"
              onPress={!fromLocked && list.length > 1 ? pickFrom : undefined}
              a11y={{ label: `From ${fromLabel}`, hint: !fromLocked && list.length > 1 ? "Double tap to send from another account" : undefined }}
            >
              <View style={styles.fromRow}>
                {account ? <View style={[styles.dot, { backgroundColor: account.color }]} /> : null}
                <Text style={styles.value} numberOfLines={1}>
                  {fromLabel}
                </Text>
              </View>
            </Field>
          </>
        ) : (
          <Field
            label="Cc/Bcc, From:"
            onPress={() => {
              setShowCc(true);
              setTimeout(() => refs.cc.current?.focus(), 0);
            }}
            a11y={{ label: `Cc, Bcc, From ${fromLabel}`, hint: "Double tap to add Cc or Bcc" }}
          >
            <Text style={styles.value} numberOfLines={1}>
              {fromLabel}
            </Text>
          </Field>
        )}
        <Field label="Subject:" onPress={() => subjectRef.current?.focus()}>
          <TextInput ref={subjectRef} accessibilityLabel="Subject" returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => bodyRef.current?.focus()} style={styles.input} value={subject} onChangeText={setSubject} autoFocus={first === "subject"} />
        </Field>
        <TextInput
          ref={bodyRef}
          accessibilityLabel="Message"
          style={styles.body}
          value={body}
          onChangeText={setBody}
          multiline
          autoFocus={first === "body"}
          scrollEnabled={false}
          textAlignVertical="top"
        />
        {/* a draft opened again shows only what it quotes or carries; one quoted in its own body (from Gmail) shows none */}
        {original && mode !== "new" && (!restored || pinned.quote || pinned.forward) ? <Original m={original} mode={mode} /> : null}
        {/* a draft from Gmail or the web brings its files: they go with it */}
        {mode !== "forward" && pinned.files?.length ? (
          <View style={[styles.files, styles.draftFiles]} accessibilityLabel={`Attached: ${pinned.files.map((f) => f.filename).join(", ")}`}>
            {pinned.files.map((f) => (
              <Text key={f.key} style={styles.file} numberOfLines={1}>
                {`${f.filename}  ·  ${fileSize(f.size)}`}
              </Text>
            ))}
          </View>
        ) : null}
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  field: { flexDirection: "row", alignItems: "flex-start", minHeight: 44, marginLeft: 16, paddingRight: 16, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.separator },
  fieldBody: { flex: 1, minHeight: 44, justifyContent: "center" },
  label: { fontSize: 16, lineHeight: 22, color: C.secondary, marginRight: 6, paddingVertical: 11 },
  // no lineHeight: on a one-line field iOS keeps it as Dynamic Type grows the font, and cuts the text's top off
  input: { fontSize: 16, color: C.label, paddingVertical: 11 },
  recipients: { flexDirection: "row", flexWrap: "wrap", alignItems: "center" },
  recipientInput: { flexGrow: 1, minWidth: 80 },
  chip: { borderRadius: 6, paddingHorizontal: 3, marginRight: 1, marginVertical: 8 },
  chipOn: { backgroundColor: C.tint },
  chipText: { fontSize: 16, lineHeight: 22, color: C.tint },
  chipTextOn: { color: "white" },
  chipBad: { color: C.red },
  value: { fontSize: 16, lineHeight: 22, color: C.secondary, paddingVertical: 11 },
  fromRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  suggestionsEnd: { marginLeft: 16, height: StyleSheet.hairlineWidth, backgroundColor: C.separator },
  suggestion: { paddingLeft: 16, paddingRight: 16, paddingVertical: 9, minHeight: 52, justifyContent: "center" },
  suggestionName: { fontSize: 16, lineHeight: 21, color: C.label, fontWeight: "500" },
  suggestionEmail: { fontSize: 14, lineHeight: 19, color: C.secondary },
  body: { minHeight: 200, fontSize: 16, lineHeight: 22, color: C.label, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 12 },
  draftFiles: { marginHorizontal: 16, paddingBottom: 40 },
  original: { marginHorizontal: 16, paddingTop: 4, paddingBottom: 40 },
  originalHead: { fontSize: 14, lineHeight: 19, color: C.secondary, marginBottom: 6 },
  originalMeta: { fontSize: 14, lineHeight: 19, color: C.secondary, marginBottom: 8 },
  quote: { borderLeftWidth: 2, borderLeftColor: C.separator, paddingLeft: 10 },
  originalText: { fontSize: 15, lineHeight: 21, color: C.secondary },
  files: { marginTop: 10, gap: 4 },
  file: { fontSize: 14, lineHeight: 19, color: C.secondary },
});
