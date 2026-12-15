import { useQuery } from "@tanstack/react-query";
import { router, Stack, useLocalSearchParams, useNavigation, usePreventRemove } from "expo-router";
import { GlassView, isLiquidGlassAvailable } from "expo-glass-effect";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import { SymbolView, type SFSymbol } from "expo-symbols";
import { haptic } from "@/lib/haptics";
import { createContext, forwardRef, use, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ActionSheetIOS, ActivityIndicator, Alert, Dimensions, Image, Keyboard, LayoutAnimation, Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View, type LayoutChangeEvent, type ScrollViewInstance, type TextInputInstance, type ViewInstance } from "react-native";
import Animated, { FadeIn, FadeOut, LinearTransition, useReducedMotion, useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { useSheetInsets } from "@/lib/useSheetInsets";
import { copyAddress } from "@/components/address";
import { C } from "@/components/theme";
import { AccountDot } from "@/components/AccountDot";
import { shapeOf } from "@/lib/accountMark";
import { TimePicker } from "@/components/TimePicker";
import { time } from "@/lib/calendar";
import { editAroundTime, insertTime, suggestedDay } from "@/lib/availability";
import { NoCamera, pickFiles, pickPhotos, takePhoto, upload, type Picked } from "@/lib/attach";
import { api, beforeSignOut, useAccounts, useThread, useToast } from "@/lib/client";
import { keepWriting } from "@/lib/widget-links";
import {
  adding, answered, breakable, signedWith, signFrom, chipLine, dropLine, isAddress, moveEntry, otherLines, resting, continueList, nextPhoto, firstField, fitting, fromMailto, invalid, isDraft, leftNote, listAt, listOf, moved, newDraftId, noRecipients, oneLine, opening, parseAddress, pick, recipientsOf, resolve, withoutDropped, savedForm, scrollToShow, settle, shownAs, suggest, toggleList, typed, without,
  type ComposeDraft, type Contact, type Fields, type DraftFile, type ListKind, type Mode, type Recipients, type Selection,
} from "@/lib/compose";
import { discardDraft, isKept, isWaiting, openAgain, openDraft, SAVE_MS, saveDraft, takeDraft } from "@/lib/drafts";
import { chipSheet } from "@/lib/address";
import { attachmentKind, displayName, draftEdited, fileSize, originalHeading, replyTarget, withoutQuote } from "@/lib/format";
import { REPLY_LINE, replyBodyHeight, sizeClass } from "@/lib/layout";
import { useKeyboardHeight } from "@/lib/keyboard";
import { keepOpenDraft } from "@/lib/kept";
import { send as sendHeld } from "@/lib/outbox";
import { useSession } from "@/lib/session";
import type { Account, Message } from "@/lib/types";
import { useUi } from "@/lib/ui";
import { minimisesOnClose, useMinimised, type InlinePlace } from "@/lib/minimised";

type Which = "to" | "cc" | "bcc";

/**
 * At the accessibility text sizes the fields' labels sit over what's in them, which then has the row's width and
 * wraps rather than being cut off; and the fields grow no further than twice their size, so with the keyboard up
 * the folded screen still shows what you're writing under them. The message itself grows as far as it's asked.
 */
const Big = createContext(false);
export const HEAD_SCALE = 2;
export const stacksFields = (fontScale: number) => fontScale >= 1.6;

function Field({
  label,
  children,
  onPress,
  onLayout,
  a11y,
  ref,
  lit,
}: {
  label: string;
  children: React.ReactNode;
  onPress?: () => void;
  onLayout?: (e: LayoutChangeEvent) => void;
  a11y?: { label: string; hint?: string };
  ref?: React.Ref<ViewInstance>;
  /** A recipient dragged over it lands here. */
  lit?: boolean;
}) {
  const big = use(Big);
  return (
    <Pressable
      ref={ref}
      style={[styles.field, big && styles.fieldBig, lit && styles.fieldLit]}
      onPress={onPress}
      onLayout={onLayout}
      disabled={!onPress}
      // a row holding a text field mustn't be one VoiceOver element, or the field inside can't be reached
      accessible={!!a11y}
      accessibilityRole={a11y ? "button" : undefined}
      accessibilityLabel={a11y?.label}
      accessibilityHint={a11y?.hint}
    >
      <Text style={[styles.label, big && styles.labelBig]} maxFontSizeMultiplier={HEAD_SCALE} importantForAccessibility="no" accessibilityElementsHidden>
        {label}
      </Text>
      <View style={[styles.fieldBody, big && styles.fieldBodyBig]}>{children}</View>
    </Pressable>
  );
}

const LINE_LABEL = { to: "To", cc: "Cc", bcc: "Bcc" } as const;

/**
 * Holding a recipient lifts it (a drag to another line moves it there, as in Mail; let go where it was, and its menu
 * opens). The composer draws the lifted copy over everything, so it can cross from one field to another.
 */
type ChipDrag = {
  lift: (i: number, at: { x: number; y: number; absX: number; absY: number }) => void;
  move: (absX: number, absY: number) => void;
  drop: (moved: boolean) => void;
  end: () => void;
};

/** A recipient done: its name in the tint colour (red when it isn't an address), a tap to select it. */
function Chip({ i, label, name, address, bad, on, lifted, moves, onPress, onRemove, onMoveTo, drag }: {
  i: number; label: string; name: string; address: string; bad: boolean; on: boolean; lifted: boolean; moves: readonly Which[];
  onPress: () => void; onRemove: () => void; onMoveTo: (to: Which) => void; drag: ChipDrag;
}) {
  // the gesture keeps the callbacks it was made with: it reaches the latest through this
  const live = useRef(drag);
  live.current = drag;
  const start = useRef({ x: 0, y: 0 });
  const pan = usePanGesture({
    runOnJS: true,
    activateAfterLongPress: 350,
    maxPointers: 1,
    onActivate: (e) => {
      start.current = { x: e.absoluteX, y: e.absoluteY };
      live.current.lift(i, { x: e.x, y: e.y, absX: e.absoluteX, absY: e.absoluteY });
    },
    onUpdate: (e) => live.current.move(e.absoluteX, e.absoluteY),
    onDeactivate: (e) => {
      if (!e.canceled) live.current.drop(Math.hypot(e.absoluteX - start.current.x, e.absoluteY - start.current.y) > 8);
    },
    onFinalize: () => live.current.end(),
  });
  return (
    <GestureDetector gesture={pan}>
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={`${label} ${name}${bad ? ", not an email address" : ""}`}
        accessibilityValue={name !== address ? { text: address } : undefined}
        accessibilityHint="Double tap to select, then delete to remove"
        accessibilityActions={[{ name: "delete", label: "Remove" }, ...moves.map((w) => ({ name: w, label: `Move to ${LINE_LABEL[w]}` })), ...(bad ? [] : [{ name: "copy", label: "Copy Address" }])]}
        onAccessibilityAction={({ nativeEvent }) => {
          const a = nativeEvent.actionName;
          if (a === "delete") onRemove();
          else if (a === "copy") copyAddress(address);
          else if (moves.includes(a as Which)) onMoveTo(a as Which);
        }}
        style={[styles.chip, on && styles.chipOn, lifted && styles.chipLifted]}
        hitSlop={{ top: 6, bottom: 6 }}
      >
        <Text style={[styles.chipText, bad && styles.chipBad, on && styles.chipTextOn]} numberOfLines={2} maxFontSizeMultiplier={HEAD_SCALE}>
          {breakable(name)}
          {on ? "" : ","}
        </Text>
      </Pressable>
    </GestureDetector>
  );
}

/**
 * To, Cc or Bcc as Mail has them: the addresses done are names in the tint colour (red when they aren't an address),
 * and the cursor sits after them. Backspace at the start selects the last one, and again removes it. Every line of
 * names is as tall as the field's first (the label's), the line being typed on too, and what's typed starts where the
 * names' text does.
 */
const RecipientField = forwardRef<TextInputInstance, {
  which: Which;
  label: string;
  value: Recipients;
  onChange: (r: Recipients) => void;
  onMoveTo: (i: number, to: Which) => void;
  names: Map<string, string>;
  onFocus: () => void;
  onBlur: () => void;
  onSubmit: () => void;
  autoFocus?: boolean;
  /** The cursor is in it. */
  active: boolean;
  /** Its row, for where a dragged recipient lands. */
  rowRef: React.Ref<ViewInstance>;
  /** A recipient dragged from another line would land here. */
  lit: boolean;
  /** Which of its recipients is being dragged. */
  lifted: number | null;
  drag: ChipDrag;
}>(function RecipientField({ which, label, value, onChange, onMoveTo, names, onFocus, onBlur, onSubmit, autoFocus, active, rowRef, lit, lifted, drag }, ref) {
  const [chosen, setChosen] = useState<number | null>(null);
  const big = use(Big);
  const { fontScale } = useWindowDimensions();
  const input = useRef<TextInputInstance>(null);
  const focus = () => input.current?.focus();
  const moves = otherLines(which);
  return (
    <Field label={`${label}:`} onPress={focus} ref={rowRef} lit={lit}>
      <View style={[styles.recipients, big && styles.recipientsBig]}>
        {value.entries.map((e, i) => {
          const on = chosen === i;
          return (
            <Chip
              key={`${i}:${e}`}
              i={i}
              label={label}
              name={shownAs(e, names)}
              address={parseAddress(e).email || e}
              bad={invalid({ entries: [e], typing: "" }).length > 0}
              on={on}
              lifted={lifted === i}
              moves={moves}
              onPress={() => {
                setChosen(on ? null : i);
                focus();
              }}
              onRemove={() => {
                setChosen(null);
                onChange(without(value, i));
              }}
              onMoveTo={(to) => {
                setChosen(null);
                onMoveTo(i, to);
              }}
              drag={drag}
            />
          );
        })}
        <TextInput
          ref={(r) => {
            input.current = r;
            if (typeof ref === "function") ref(r);
            else if (ref) ref.current = r;
          }}
          accessibilityLabel={label}
          // left, it steps out of the lines of names (a tap on the field brings it back), so an address that fills
          // the last line leaves no empty line under it: a zero basis still wrapped, the name's line a hair too full
          style={[styles.input, styles.recipientInput, { minHeight: chipLine(fontScale) }, resting(active, value) && styles.recipientResting]}
          maxFontSizeMultiplier={HEAD_SCALE}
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
  // as the message will carry it: "On Wed, 2 Dec 2026 at 04:10, Mom wrote:", not "On Today at …"
  const { heading, meta } = originalHeading(m, mode);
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
      {meta ? <Text style={styles.originalMeta}>{meta}</Text> : null}
      <View style={styles.quote}>
        <Text style={styles.originalText} numberOfLines={open ? undefined : 4}>
          {text}
        </Text>
      </View>
    </Pressable>
  );
}

/** Send from: every account, the one it goes from ticked, opened under the From field as Mail's picker is. */
function FromChoice({ list, from, onPick }: { list: Account[]; from: string | null; onPick: (id: string) => void }) {
  return (
    <View>
      {list.map((a) => {
        const on = a.id === from;
        return (
          <Pressable
            key={a.id}
            onPress={() => onPick(a.id)}
            style={({ pressed }) => [styles.choice, pressed && { backgroundColor: C.selected }]}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            accessibilityLabel={a.name ? `${a.name}, ${a.email}` : a.email}
          >
            <View style={[styles.dot, { backgroundColor: a.color }]} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={[styles.choiceEmail, on && { color: C.tint }]} numberOfLines={1}>
                {a.email}
              </Text>
              {a.name ? (
                <Text style={styles.suggestionEmail} numberOfLines={1}>
                  {a.name}
                </Text>
              ) : null}
            </View>
            {on ? <SymbolView name="checkmark" size={16} weight="semibold" tintColor={C.tint} /> : null}
          </Pressable>
        );
      })}
      <View style={styles.suggestionsEnd} />
    </View>
  );
}

const ICON: Record<ReturnType<typeof attachmentKind>, SFSymbol> = {
  image: "photo", pdf: "doc.richtext", spreadsheet: "tablecells", presentation: "rectangle.on.rectangle", document: "doc.text",
  archive: "doc.zipper", calendar: "calendar", audio: "waveform", video: "film", file: "doc",
};

/** An attached file, or one on its way to Tern: a photo's own picture, else its kind's icon; its size, or how far it's got. */
function FileRow({ name, size, mimeType, preview, progress, error, onRemove, onRetry }: {
  name: string; size: number; mimeType: string; preview?: string; progress?: number; error?: string; onRemove: () => void; onRetry?: () => void;
}) {
  const busy = progress !== undefined && !error;
  const status = error ? "Couldn't attach. Tap to try again." : busy ? `Attaching… ${Math.round(progress * 100)}%` : fileSize(size);
  return (
    <View style={styles.fileRow}>
      <Pressable
        style={styles.fileMain}
        onPress={error ? onRetry : undefined}
        disabled={!error}
        accessibilityRole={error ? "button" : undefined}
        accessibilityLabel={`${name}, ${error ? "couldn't attach" : busy ? `attaching, ${Math.round(progress * 100)} percent` : fileSize(size)}`}
        accessibilityHint={error ? error : undefined}
      >
        <View style={styles.fileIcon}>
          {preview ? <Image source={{ uri: preview }} style={styles.thumb} /> : <SymbolView name={ICON[attachmentKind({ filename: name, mimeType })]} size={20} tintColor={C.tint} />}
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.fileName} numberOfLines={1} ellipsizeMode="middle">
            {name}
          </Text>
          <Text style={[styles.fileMeta, error && { color: C.red }]} numberOfLines={2}>
            {status}
          </Text>
          {busy ? (
            <View style={styles.track}>
              <View style={[styles.bar, { width: `${Math.max(4, progress * 100)}%` }]} />
            </View>
          ) : null}
        </View>
      </Pressable>
      <Pressable onPress={onRemove} hitSlop={8} style={styles.remove} accessibilityRole="button" accessibilityLabel={`Remove ${name}`}>
        <SymbolView name="xmark.circle.fill" size={20} tintColor={C.tertiary} />
      </Pressable>
    </View>
  );
}

function BarButton({ icon, label, on, onPress }: { icon: SFSymbol; label: string; on?: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.barButton, on && styles.barButtonOn, pressed && { opacity: 0.5 }]}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={on === undefined ? undefined : { selected: on }}
    >
      <SymbolView name={icon} size={20} tintColor={on ? C.tint : C.label} />
    </Pressable>
  );
}

/**
 * The bar over the keyboard as you write the message, as Mail's: attach a photo (or take one) or a file, the one kind of formatting
 * plain text carries well (a bulleted or numbered list), and put the keyboard away. It's the sheet's, not the
 * keyboard's (an input accessory): a keyboard that much taller leaves the Duo's rail too little room, and it folds
 * Cancel and Send away into More.
 */
function ComposeBar({ list, inset, onPhotos, onCamera, onFiles, onList }: {
  list: ListKind | null; inset: { left: number; right: number }; onPhotos: () => void; onCamera: () => void; onFiles: () => void; onList: (k: ListKind) => void;
}) {
  const glass = isLiquidGlassAvailable();
  const Body = glass ? GlassView : View;
  return (
    <View style={[styles.barWrap, { paddingLeft: 8 + inset.left, paddingRight: 8 + inset.right }]}>
      <Body style={[styles.barPill, !glass && styles.barFallback]} {...(glass ? { glassEffectStyle: "regular" as const, isInteractive: true } : {})}>
        <BarButton icon="photo.on.rectangle" label="Attach Photos" onPress={onPhotos} />
        <BarButton icon="camera" label="Take Photo" onPress={onCamera} />
        <BarButton icon="paperclip" label="Attach a File" onPress={onFiles} />
        <View style={styles.barRule} />
        <BarButton icon="list.bullet" label="Bulleted List" on={list === "bullet"} onPress={() => onList("bullet")} />
        <BarButton icon="list.number" label="Numbered List" on={list === "number"} onPress={() => onList("number")} />
        <View style={{ flex: 1 }} />
        <BarButton icon="keyboard.chevron.compact.down" label="Hide Keyboard" onPress={() => Keyboard.dismiss()} />
      </Body>
    </View>
  );
}

/**
 * Room for the keyboard under the sheet's content, as it moves (dragged away too). The sheet reaches the screen's
 * bottom on the Duo, folded or unfolded, so that's the keyboard's whole height; measuring the sheet to check isn't
 * possible, as React Native's measures leave out how far the sheet sits from the top.
 */
function useKeyboardRoom() {
  const keyboard = useKeyboardHeight();
  return useAnimatedStyle(() => ({ height: keyboard.value }));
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

export type InlineReply = Partial<InlinePlace> & { account: string; thread: string; message: string; times: boolean; draft?: ComposeDraft };
type Inline = InlineReply & { split?: boolean; close: () => void; onId: (id: string) => void; returnToMessage?: () => void };

/** A second presentation of this composer, not a second draft. All editing, saving, sending and recovery below
 * run exactly as they do in the sheet. Inline always answers the one message on which it was started. */
export function Composer({ inline }: { inline?: Inline }) {
  const { left, right } = useSheetInsets();
  const { fontScale } = useWindowDimensions();
  const big = stacksFields(fontScale);
  type Params = { mode?: Mode; account?: string; thread?: string; message?: string; restore?: string; mailto?: string };
  const params = useLocalSearchParams<Params>();
  const p: Params = inline ? { ...inline, mode: "reply" } : params;
  const [times, setTimes] = useState(inline?.times ?? false);
  const [day, setDay] = useState<number | null>(inline?.day ?? null);
  const [inserted, setInserted] = useState<ReturnType<typeof insertTime> | null>(inline?.inserted ?? null);
  // a draft opened again (from Drafts, after Undo, or a send Gmail refused) is as it was, reply or not
  // so is a mailto: link tapped in a message, as a new one addressed from it
  const [restored] = useState<ComposeDraft | undefined>(() => inline?.draft ?? takeDraft(p.restore) ?? (p.mailto ? { id: newDraftId(), mode: "new", from: null, ...fromMailto(p.mailto) } : undefined));
  // its id in Drafts, and what it carries beyond the fields (the message it answers, its files, Gmail's own body)
  const id = useRef(restored?.id ?? newDraftId());
  const [pinned] = useState(() => ({ quote: restored?.quote, forward: restored?.forward, original: restored?.original }));
  // the files it carries: a forward's (once what it forwards has loaded), a draft's, and the ones attached here
  const [files, setFiles] = useState<DraftFile[] | undefined>(restored?.files);
  // carried from another Tern without its files: said over where they'd be, till closed or sent
  const [stayed, setStayed] = useState(restored?.left);
  // files picked here on their way to Tern, with how far each has got, or why it didn't
  const [uploads, setUploads] = useState<{ p: Picked; progress: number; error?: string; stop: AbortController }[]>([]);
  // a photo attached here shows its own picture, by its upload
  const previews = useRef(new Map<string, string>());
  // a file attached here keeps its row as it lands: the row it had on its way, not a new one fading in for it
  const rowKeys = useRef(new Map<string, string>());
  const mode: Mode = restored?.mode ?? p.mode ?? "new";
  const srcAccount = restored ? restored.account : p.account;
  const srcThread = restored ? restored.thread : p.thread;
  const accounts = useAccounts();
  const list = accounts.data?.accounts ?? [];
  const source = useThread(mode === "new" ? undefined : srcAccount, mode === "new" ? undefined : srcThread);
  // a reopened draft answers the message it did, even if the thread has moved on since; a reply begun on one message
  // of the thread (the reader's Reply on it) answers that one rather than the newest
  const at = pinned.quote ?? pinned.forward ?? (restored ? restored.pending?.at : p.message);
  // Freeze the source when filling the addresses: a live arrival must not silently change the quote.
  const [addressed, setAddressed] = useState<Message>();
  const original = useMemo(() => {
    if (addressed) return addressed;
    const ms = source.data?.messages;
    if (!ms || mode === "new") return undefined;
    if (at) return ms.find((m) => m.id === at && !isDraft(m));
    return mode === "forward" ? answered(ms) : list.length ? replyTarget(ms, list.map((a) => a.email)) : undefined;
  }, [addressed, source.data, at, list, mode]);
  const contacts = useQuery({ queryKey: ["contacts"], enabled: !inline, queryFn: () => api.contacts(), staleTime: 5 * 60_000 });

  // a new message goes from the account the list is showing, if it's showing one
  const [from, setFrom] = useState<string | null>(() => restored?.from ?? srcAccount ?? useUi.getState().account ?? null);
  // To, Cc and Bcc as one, so someone added to one line can leave the others (moved)
  const [people, setPeople] = useState<Fields>(() => ({
    to: restored ? recipientsOf(restored.to) : noRecipients,
    cc: restored ? recipientsOf(restored.cc) : noRecipients,
    bcc: restored ? recipientsOf(restored.bcc) : noRecipients,
  }));
  const { to, cc, bcc } = people;
  const setter = (which: Which) => (u: Recipients | ((r: Recipients) => Recipients)) =>
    setPeople((f) => moved(f, which, typeof u === "function" ? u(f[which]) : u));
  const [setTo, setCc, setBcc] = [setter("to"), setter("cc"), setter("bcc")];
  const [showCc, setShowCc] = useState(!!(restored?.cc || restored?.bcc));
  const [subject, setSubject] = useState(restored?.subject ?? "");
  const [body, setBody] = useState(restored?.body ?? "");
  const [sending, setSending] = useState(false);
  const [focused, setFocused] = useState<Which | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [inBody, setInBody] = useState(false);
  const room = useKeyboardRoom();
  // the sheet's scrolling: what of it shows (it ends at the keyboard), and where the files are in it
  const scroller = useRef<ScrollViewInstance>(null);
  const view = useRef({ offset: 0, height: 0 });
  const filesAt = useRef({ y: 0, height: 0 });
  const bodyAt = useRef({ y: 0, height: 0 });
  const subjectAt = useRef({ y: 0, height: 0 });
  // the cursor's in Subject: kept across the field changing kind as the text size crosses into the large sizes
  const inSubject = useRef(false);
  const reveal = useRef(0);
  // where the cursor is in the body, and a place to put it after the body's changed for it (a list carried on)
  const cursor = useRef<Selection>(inline?.selection ?? { start: 0, end: 0 });
  // set once the new text is on screen: a controlled `selection` races it, and iOS's own cursor stays put
  const place = useRef<Selection | null>(inline?.selection ?? null);
  const [listHere, setListHere] = useState<ListKind | null>(null);
  const navigation = useNavigation();
  const writing = useRef(false);
  useEffect(() => navigation.addListener("focus", () => {
    if (!writing.current || !bodyRef.current) return;
    const { start, end } = cursor.current;
    bodyRef.current.focus();
    bodyRef.current.setSelection(start, end);
  }), [navigation]);
  // set when the sheet may close (deleted or sent): what to do once the draft no longer holds it open
  const [leaving, setLeaving] = useState<null | (() => void)>(null);
  // a reopened draft is as it was saved, unless it was put away before what it answers had loaded
  const filled = useRef(!!restored && !restored.pending);
  // the draft as it opened (a reply's address and subject): what it holds beyond that is what's been written
  const start = useRef({ to: "", cc: "", bcc: "", subject: "", body: "" });
  const bodyRef = useRef<TextInputInstance>(null);
  const refs = { to: useRef<TextInputInstance>(null), cc: useRef<TextInputInstance>(null), bcc: useRef<TextInputInstance>(null) };
  const subjectRef = useRef<TextInputInstance>(null);
  // the cursor starts where writing starts (lib/compose firstField)
  const [first] = useState(() => firstField(mode, restored));

  // a new message goes from the account the list shows, else the first; a reply or forward from the thread's own
  const scoped = useMemo(() => list.find((a) => a.id === from)?.id ?? (mode === "new" ? list[0]?.id : from) ?? null, [from, list, mode]);
  useEffect(() => {
    if (scoped && scoped !== from) setFrom(scoped);
  }, [scoped, from]);

  // a reply starts addressed and titled; what it answers shows under the body. Anyone added, or a subject typed,
  // before it loaded stays.
  useEffect(() => {
    if (filled.current || mode === "new" || !source.data || !list.length) return;
    filled.current = true;
    const o = opening(mode, source.data.thread.subject, source.data.messages, list.map((a) => a.email), at);
    setAddressed(o.original);
    // the signature may already be in the body, as it was put there: still not written by you
    if (!restored) start.current = { to: o.to, cc: o.cc, bcc: "", subject: o.subject, body: start.current.body };
    setTo((r) => ({ ...r, entries: adding(recipientsOf(o.to).entries, r.entries) }));
    setCc((r) => ({ ...r, entries: adding(recipientsOf(o.cc).entries, r.entries) }));
    if (o.cc) setShowCc(true);
    setSubject((s) => (s.trim() ? s : o.subject));
  }, [mode, source.data, list, at]); // eslint-disable-line react-hooks/exhaustive-deps

  const account = list.find((a) => a.id === from);
  // the signature of the account it goes from, at the end of the body under a blank line to write on, as in Mail: put
  // there as it opens (and the cursor above it), and swapped for another's when it goes from another account. A draft
  // reopened keeps its body: it's only swapped if it still ends with the one it was written with. null: leave it.
  const signedAs = useRef<string | null | undefined>(restored && !p.mailto ? undefined : "");
  useEffect(() => {
    if (!account) return;
    const next = account.signature ?? "";
    if (signedAs.current === undefined) {
      signedAs.current = signedWith(body, next) ? next : null;
      return;
    }
    if (signedAs.current === null || signedAs.current === next) return;
    const { body: out, signedAs: now } = signFrom(body, signedAs.current, next);
    signedAs.current = now;
    if (out === body) return;
    // nothing written yet: still nothing written, and the cursor goes where writing starts
    if (body === start.current.body) {
      start.current = { ...start.current, body: out };
      if (!body.trim()) place.current = { start: 0, end: 0 };
    }
    setBody(out);
  }, [account?.id, account?.signature]); // eslint-disable-line react-hooks/exhaustive-deps
  // into the body from Subject (Next) with only the signature in it: the cursor goes above the signature, not after it
  const intoBody = () => {
    bodyRef.current?.focus();
    if (body === start.current.body && signedAs.current && body.startsWith("\n")) {
      cursor.current = { start: 0, end: 0 };
      bodyRef.current?.setSelection(0, 0);
    }
  };
  // a reply or forward goes from the thread's account: the message it quotes or carries, and its thread, are only there
  const fromLocked = mode !== "new";
  // a forward's own files taken off it: until what it forwards is pinned (saved), they'd come back with it
  const dropped = useRef(new Set<string>());
  const draft = (): ComposeDraft =>
    withoutDropped(resolve({ id: id.current, mode, from, account: srcAccount, thread: srcThread, to: listOf(to), cc: listOf(cc), bcc: listOf(bcc), subject, body, files, ...pinned, pending: restored?.pending }, original, !!restored, at), dropped.current);
  // a file attached counts as much as a word written: the draft is kept, and closing it asks first
  const dirty = draftEdited({ to: listOf(to), cc: listOf(cc), bcc: listOf(bcc), subject, body }, start.current) || uploads.length > 0 || (files !== restored?.files && !!files?.some((f) => f.kind === "upload"));
  const anyone = !!(listOf(to) || listOf(cc) || listOf(bcc));
  // a reply or forward can't go before what it answers has loaded (a draft's own forward, from the web, has no thread)
  const ready = mode === "new" || !srcAccount || !srcThread || !!source.data || source.isError;
  const canSend = !!account && anyone && ready && !sending;
  const attaching = uploads.some((u) => !u.error);
  const title = subject.trim() || ({ new: "New Message", reply: "Reply", replyAll: "Reply All", forward: "Forward" } as const)[mode];

  const names = useMemo(() => new Map((contacts.data?.contacts ?? []).filter((c) => c.name).map((c) => [c.email, c.name])), [contacts.data]);
  const field = { to: [to, setTo], cc: [cc, setCc], bcc: [bcc, setBcc] } as const;
  const suggestions = useMemo(() => {
    if (!focused) return [];
    const r = field[focused][0];
    const taken = new Set([to, cc, bcc].flatMap((f) => f.entries.map((e) => parseAddress(e).email)));
    return suggest(contacts.data?.contacts ?? [], r.typing, taken);
  }, [focused, to, cc, bcc, contacts.data]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- recipients moved between To, Cc and Bcc ----------
  const moveTo = (which: Which, i: number, to: Which) => {
    haptic.select();
    if (to !== "to") setShowCc(true);
    setPeople((f) => moveEntry(f, which, i, to));
  };
  // held: the recipient lifts and follows the finger over the fields, the line under it lit; let go on another line and
  // it moves there (onto "Cc/Bcc, From:" too, which opens Cc), or where it started and its menu opens
  const box = useRef<ViewInstance>(null);
  const rows = { to: useRef<ViewInstance>(null), cc: useRef<ViewInstance>(null), bcc: useRef<ViewInstance>(null), more: useRef<ViewInstance>(null) };
  const [lift, setLift] = useState<{ which: Which; i: number; name: string; bad: boolean } | null>(null);
  const [over, setOver] = useState<Which | null>(null);
  const lifting = useRef<{ which: Which; i: number; over: Which | null; lines: { which: Which; y: number; height: number }[]; origin: { x: number; y: number }; grab: { x: number; y: number } } | null>(null);
  const ghost = useSharedValue({ x: 0, y: 0 });
  const ghostStyle = useAnimatedStyle(() => ({ transform: [{ translateX: ghost.value.x }, { translateY: ghost.value.y }, { scale: 1.08 }] }));
  const dragFor = (which: Which): ChipDrag => ({
    lift: (i, at) => {
      const entry = field[which][0].entries[i];
      if (entry === undefined) return;
      const l = { which, i, over: which as Which | null, lines: [] as { which: Which; y: number; height: number }[], origin: { x: 0, y: 0 }, grab: { x: at.x, y: at.y } };
      lifting.current = l;
      // where the copy is drawn from, and where each line is, measured once as it lifts (nothing scrolls under it)
      box.current?.measureInWindow((x, y) => {
        l.origin = { x, y };
        ghost.value = { x: at.absX - x - at.x - GHOST_PAD.h, y: at.absY - y - at.y - GHOST_PAD.v };
      });
      const measure = (w: Which, ref: React.RefObject<ViewInstance | null>) =>
        ref.current?.measureInWindow((_x, y, _w, height) => void l.lines.push({ which: w, y, height }));
      if (showCc) (["to", "cc", "bcc"] as const).forEach((w) => measure(w, rows[w]));
      else {
        measure("to", rows.to);
        measure("cc", rows.more);
      }
      haptic.lifted();
      setLift({ which, i, name: shownAs(entry, names), bad: invalid({ entries: [entry], typing: "" }).length > 0 });
      setOver(which);
    },
    move: (absX, absY) => {
      const l = lifting.current;
      if (!l) return;
      ghost.value = { x: absX - l.origin.x - l.grab.x - GHOST_PAD.h, y: absY - l.origin.y - l.grab.y - GHOST_PAD.v };
      const now = dropLine(l.lines, absY);
      if (now === l.over) return;
      l.over = now;
      setOver(now);
      if (now && now !== l.which) haptic.select();
    },
    drop: (dragged) => {
      const l = lifting.current;
      if (!l) return;
      if (!dragged) return chipMenu(l.which, l.i);
      if (l.over && l.over !== l.which) moveTo(l.which, l.i, l.over);
    },
    end: () => {
      lifting.current = null;
      setLift(null);
      setOver(null);
    },
  });
  // held and let go without dragging: what can be done with it, as Mail's menu on a name
  const chipMenu = (which: Which, i: number) => {
    const entry = field[which][0].entries[i];
    if (entry === undefined) return;
    const name = shownAs(entry, names);
    const sheet = chipSheet({ name, email: isAddress(entry) ? parseAddress(entry).email : null, moves: otherLines(which) });
    ActionSheetIOS.showActionSheetWithOptions(
      { title: sheet.title, message: sheet.message, options: sheet.options.map((o) => o.label), destructiveButtonIndex: sheet.destructive, cancelButtonIndex: sheet.cancel },
      (k) => {
        const id = sheet.options[k]?.id;
        if (id === "copy") return copyAddress(parseAddress(entry).email);
        if (id === "to" || id === "cc" || id === "bcc") return moveTo(which, i, id);
        if (id !== "remove") return;
        haptic.select();
        field[which][1]((r) => without(r, i));
      },
    );
  };

  // Cc, Bcc and From opening out of their one line, and the accounts under From, slide the fields under them down
  // rather than jumping (with Reduce Motion they're simply there)
  const still = useReducedMotion();
  const unfold = () => !still && LayoutAnimation.configureNext(LayoutAnimation.create(220, LayoutAnimation.Types.easeInEaseOut, LayoutAnimation.Properties.opacity));
  const pickFrom = () => {
    if (list.length < 2 || fromLocked) return;
    Keyboard.dismiss();
    unfold();
    setChoosing((c) => !c);
  };
  const chooseFrom = (accountId: string) => {
    haptic.select();
    unfold();
    setFrom(accountId);
    setChoosing(false);
  };

  // ---------- attachments ----------
  // a file just attached comes into view, with how far it's got, even with the cursor further up and the keyboard up
  const showFiles = () => {
    if (Date.now() - reveal.current > 1_200) return;
    const { y, height } = filesAt.current;
    const v = view.current;
    if (!height || !v.height) return;
    const end = y + height + 16;
    if (end > v.offset + v.height) scroller.current?.scrollTo({ y: Math.max(0, Math.min(y - 8, end - v.height)), animated: true });
    else if (y < v.offset) scroller.current?.scrollTo({ y: Math.max(0, y - 8), animated: true });
  };
  // at the largest sizes the subject wraps and the keyboard covers half the sheet: the line being typed is kept above
  // it as the keyboard comes up, as the subject grows a line and as the text size changes
  const showSubject = () => {
    if (!subjectRef.current?.isFocused()) return;
    const y = scrollToShow(subjectAt.current, view.current, 12, "end");
    if (y !== null) scroller.current?.scrollTo({ y, animated: true });
  };
  const startUpload = (p: Picked) => {
    const stop = new AbortController();
    reveal.current = Date.now();
    setUploads((u) => [...u.filter((x) => x.p.key !== p.key), { p, progress: 0, stop }]);
    let shown = 0;
    upload(
      p,
      (f) => {
        // a re-render per percent at most
        if (f - shown < 0.01 && f < 1) return;
        shown = f;
        setUploads((u) => u.map((x) => (x.p.key === p.key ? { ...x, progress: f } : x)));
      },
      stop.signal,
    ).then(
      (f) => {
        if (stop.signal.aborted) return;
        if (p.image) previews.current.set(f.key, p.uri);
        rowKeys.current.set(f.key, p.key);
        setUploads((u) => u.filter((x) => x.p.key !== p.key));
        setFiles((fs) => [...(fs ?? latest.current.files ?? []), f]);
      },
      (e) => {
        if (stop.signal.aborted) return;
        haptic.error();
        setUploads((u) => u.map((x) => (x.p.key === p.key ? { ...x, error: e instanceof Error ? e.message : String(e) } : x)));
      },
    );
  };
  const attach = async (pick: () => Promise<Picked[]>) => {
    let picked: Picked[];
    try {
      picked = await pick();
    } catch (e) {
      if (e instanceof NoCamera)
        return Alert.alert("Tern Can't Use the Camera", "Allow it in Settings › Apps › Tern › Camera.", [
          { text: "Cancel", style: "cancel" },
          { text: "Open Settings", isPreferred: true, onPress: () => void Linking.openSettings() },
        ]);
      Alert.alert("Couldn't Open That", e instanceof Error ? e.message : String(e));
      return;
    }
    if (!picked.length) return;
    // Gmail takes 25 MB a message, every file together
    const have = (latest.current.files ?? []).reduce((n, f) => n + f.size, 0) + uploads.reduce((n, u) => n + (u.error ? 0 : u.p.size), 0);
    const { fit, over } = fitting(have, picked);
    if (over.length) {
      haptic.warning();
      Alert.alert(
        over.length > 1 ? "Too Large to Attach" : `“${over[0].filename}” is too large`,
        `${over.length > 1 ? `${over.map((f) => `“${f.filename}”`).join(", ")} would` : "It would"} take this message over 25 MB, the most Gmail sends.`,
      );
    }
    fit.forEach(startUpload);
  };
  const removeFile = (key: string) => {
    haptic.select();
    dropped.current.add(key);
    setFiles((fs) => (fs ?? latest.current.files ?? []).filter((f) => f.key !== key));
  };
  const cancelUpload = (key: string) => {
    haptic.select();
    setUploads((u) => {
      u.find((x) => x.p.key === key)?.stop.abort();
      return u.filter((x) => x.p.key !== key);
    });
  };
  // a file still on its way when the sheet closes isn't wanted any more
  const live = useRef(uploads);
  live.current = uploads;
  useEffect(() => () => live.current.forEach((u) => u.stop.abort()), []);

  // ---------- lists in the body ----------
  const onBody = (t: string) => {
    const carried = continueList(body, t, cursor.current.start);
    if (!carried) return setBody(t);
    setBody(carried.text);
    place.current = carried.selection;
  };
  const onList = (kind: ListKind) => {
    haptic.select();
    const r = toggleList(body, cursor.current, kind);
    setBody(r.text);
    place.current = r.selection;
    setListHere(listAt(r.text, r.selection.start));
    if (r.text === body) putCursor();
  };
  // the cursor goes where the list needs it once its new text is on screen
  const putCursor = () => {
    const at = place.current;
    if (!at) return;
    place.current = null;
    cursor.current = at;
    bodyRef.current?.setSelection(at.start, at.end);
  };
  useEffect(putCursor, [body]); // eslint-disable-line react-hooks/exhaustive-deps
  // the text size changed while writing (Control Centre's slider): everything above the cursor grew or shrank, and
  // the body doesn't scroll itself (the sheet does), so once the new sizes are laid out the sheet brings the cursor's
  // line back into view: where it is in the text says how far down the body it is
  const scale = useRef(fontScale);
  useEffect(() => {
    if (scale.current === fontScale) return;
    scale.current = fontScale;
    if (!bodyRef.current?.isFocused()) return;
    const t = setTimeout(() => {
      const v = view.current;
      const b = bodyAt.current;
      const at = b.y + 12 + (b.height - 24) * (body.length ? cursor.current.end / body.length : 0);
      if (at < v.offset + 40 || at > v.offset + v.height - 40) scroller.current?.scrollTo({ y: Math.max(0, at - v.height * 0.6), animated: true });
    }, 300);
    return () => clearTimeout(t);
  }, [fontScale]); // eslint-disable-line react-hooks/exhaustive-deps
  // crossing into the large sizes, Subject becomes a field that wraps. React Native swaps its UIKit field in place,
  // which drops the cursor (put back before anything else runs, so writing goes on where it was) and leaves the return
  // key behind: the new field has a plain ⏎ for Next. It's only set again when the prop changes, so the field gets
  // the default key for a frame and then Next again, which sets it on the new field and the keyboard with it. (A new
  // key doesn't help: Fabric hands the same native field back from its recycling pool, old props and all.)
  const wasBig = useRef(big);
  const [rekey, setRekey] = useState(false);
  useLayoutEffect(() => {
    if (wasBig.current === big) return;
    wasBig.current = big;
    setRekey(true);
    if (inSubject.current && !subjectRef.current?.isFocused()) subjectRef.current?.focus();
  }, [big]);
  useEffect(() => {
    if (!rekey) return;
    const t = setTimeout(() => setRekey(false), 50);
    return () => clearTimeout(t);
  }, [rekey]);

  // Drafts: what's written is saved a moment after each change (to Gmail's Drafts too), so nothing is lost to a
  // crash, a dead battery or closing the app, and it's there on the computer. One opened and left as it was isn't saved.
  const latest = useRef<ComposeDraft>(null!);
  latest.current = draft();
  const form = savedForm(latest.current);
  useEffect(() => inline?.onId(id.current), [inline?.onId, latest.current.id]);
  const saved = useRef<string | null>(restored && isKept(restored.id) ? savedForm(restored) : null);
  // in Drafts: a draft written and then cleared still asks before it goes, so it doesn't sit there empty
  const [inDrafts, setInDrafts] = useState(saved.current !== null);
  // sent or deleted: nothing more is saved, and a save refused for it doesn't start a new draft
  const done = useRef(false);
  // the pairing ending (unpaired, or Tern forgot this phone) takes the screens away: what's written is kept on the
  // phone and comes back in the composer once it's paired again
  const holds = useRef(false);
  holds.current = dirty || inDrafts;
  useEffect(keepWriting, []);
  useEffect(() => {
    const keep = () => {
      const server = useSession.getState().pairing?.server;
      if (done.current || !holds.current || !server) return;
      done.current = true;
      keepOpenDraft(server, latest.current);
      setLeaving(() => () => {});
    };
    beforeSignOut.add(keep);
    return () => void beforeSignOut.delete(keep);
  }, []);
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

  // Cancel asks what to do with a draft that has something in it, as in Mail; a swipe down puts it away instead (below)
  const closedOnPurpose = useRef(false);
  const close = (exit: () => void) => {
    closedOnPurpose.current = true;
    setLeaving(() => exit);
  };
  const askToClose = (exit: () => void) => {
    const discard = () => {
      done.current = true;
      discardDraft(latest.current);
      close(exit);
    };
    ActionSheetIOS.showActionSheetWithOptions({ options: ["Delete Draft", "Save Draft", "Cancel"], destructiveButtonIndex: 0, cancelButtonIndex: 2 }, async (i) => {
      if (i === 0) return discard();
      if (i !== 1) return;
      // put away: on to Gmail at once, not when its turn comes
      const why = await save(true);
      if (!why) {
        // Tern out of reach: it's kept on this iPhone, and reaches Drafts by itself once Tern answers
        useToast.getState().show(isWaiting(latest.current.id) ? "Saved. It goes to Drafts once Tern answers." : "Saved to Drafts");
        return close(exit);
      }
      haptic.error();
      Alert.alert("Couldn't Save the Draft", why, [
        { text: "Keep Editing", style: "cancel", isPreferred: true },
        { text: "Delete Draft", style: "destructive", onPress: discard },
      ]);
    });
  };
  // files still on their way would be lost with the sheet: a swipe down asks first while they are
  usePreventRemove(attaching && !leaving, ({ data }) => askToClose(() => navigation.dispatch(data.action)));
  useEffect(() => leaving?.(), [leaving]);

  // Folding swaps readers. Keep the caret and chosen day with the single minimised draft, never in the wire format.
  const inlinePlace = useRef({ times, day, inserted, reference: inline?.reference, carry: true });
  inlinePlace.current = { ...inlinePlace.current, times, day, inserted, reference: inline?.reference };
  // swiped down with something written: the sheet goes and the draft waits in a bar over the toolbar (as Mail's
  // does), saved to Drafts at once; a tap on the bar opens it again as it was
  useEffect(() => {
    const d = latest.current;
    useMinimised.getState().take(d.id);
    return () => {
      const current = inlinePlace.current;
      if (inline && inline.split !== undefined && current.reference && !holds.current && !done.current && !closedOnPurpose.current && current.carry &&
        inline.split !== (sizeClass(Dimensions.get("window").width) === "regular")) {
        useMinimised.setState({ empty: { account: inline.account, thread: inline.thread, message: inline.message,
          reference: current.reference, day: current.day, times: current.times } });
      }
      if (done.current || !minimisesOnClose({ closedOnPurpose: closedOnPurpose.current, holds: holds.current })) return;
      const now = latest.current;
      // every screen's bar shows it; the one you're back on takes VoiceOver to it (UndoPill)
      useMinimised.getState().put(now, inline ? { ...inlinePlace.current, selection: cursor.current } : undefined);
      if (now.from) void saveDraft(now, true).catch(() => {});
    };
  }, []);

  const cancel = () => (dirty || inDrafts ? askToClose(() => router.back()) : router.back());

  const go = async () => {
    if (!account || !canSend) return;
    const d = draft();
    setSending(true);
    done.current = true;
    try {
      await sendHeld(d);
      setLeaving(() => inline?.close ?? (() => router.back()));
    } catch (e) {
      done.current = false;
      setSending(false);
      haptic.error();
      Alert.alert("Couldn't Send", e instanceof Error ? e.message : String(e));
    }
  };

  const trySend = () => {
    if (!canSend) return;
    if (uploads.length) {
      const failed = uploads.filter((u) => u.error);
      haptic.warning();
      if (attaching) return Alert.alert("Still Attaching", "This message can go once its files have reached Tern.");
      return Alert.alert(failed.length > 1 ? "Some files weren't attached" : `“${failed[0].p.filename}” wasn't attached`, "Try it again, or remove it to send without it.");
    }
    // the address being typed counts: settle every field so what's sent is what's shown
    setTo(settle(to));
    setCc(settle(cc));
    setBcc(settle(bcc));
    const bad = invalid(to, cc, bcc);
    if (bad.length) {
      haptic.warning();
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
          which={which}
          label={label}
          value={value}
          onChange={set}
          onMoveTo={(i, to) => moveTo(which, i, to)}
          rowRef={rows[which]}
          lit={!!lift && over === which && lift.which !== which}
          lifted={lift?.which === which ? lift.i : null}
          drag={dragFor(which)}
          names={names}
          onFocus={() => setFocused(which)}
          onBlur={() => {
            setFocused((f) => (f === which ? null : f));
            set((r) => settle(r));
          }}
          onSubmit={nextField}
          autoFocus={autoFocus}
          active={focused === which}
        />
        {focused === which && suggestions.length ? (
          <Suggestions
            list={suggestions}
            onPick={(c) => {
              haptic.select();
              set((r) => pick(r, c));
            }}
          />
        ) : null}
      </>
    );
  };

  if (inline) {
    const putAway = () => {
      if (sending) return;
      inlinePlace.current.carry = false;
      inline.close();
    };
    const showKeyboard = () => {
      setTimes(false);
      bodyRef.current?.focus();
    };
    const showTimes = () => {
      writing.current = false;
      bodyRef.current?.blur();
      setTimes(true);
    };
    const undoTime = () => {
      if (!inserted || inserted.text !== latest.current.body) return;
      place.current = inserted.before.selection;
      setBody(inserted.before.text);
      setInserted(null);
      showKeyboard();
    };
    const expand = () => {
      if (sending) return;
      // A handoff, not a dismissal. Flush typing newer than the last autosave before the sheet adopts the id.
      closedOnPurpose.current = true;
      if (dirty || inDrafts) {
        const d = latest.current;
        if (form !== saved.current) void saveDraft(d, true).catch(() => {});
        openAgain(d);
      } else router.push({ pathname: "/compose", params: { mode: "reply", account: inline.account, thread: inline.thread, message: inline.message } });
      inline.close();
    };
    const toName = to.entries.length > 1 ? `${to.entries.length} recipients` : to.entries.length ? shownAs(to.entries[0], names) : "";
    const sendable = canSend && dirty && !times && !!body.trim() && !!original && original.id === inline.message;
    return (
      <View style={dock.root} onAccessibilityEscape={putAway}>
        <View style={dock.line}>
          <Pressable onPress={inline.returnToMessage ?? expand} disabled={sending} style={dock.address} accessibilityRole="button"
            accessibilityLabel={`To ${listOf(to)} from ${account?.email}. ${inline.returnToMessage ? "Show original conversation" : "Expand reply"}`}>
            {inline.returnToMessage ? <SymbolView name="arrow.uturn.left" size={17} tintColor={C.label} /> : null}
            {list.length > 1 && account ? <AccountDot color={account.color} shape={shapeOf(list, account.id)} size={8} /> : null}
            <View style={{ flex: 1 }}>
              <Text style={dock.to} numberOfLines={1} maxFontSizeMultiplier={1.6}>{toName ? `To ${toName}` : "Add recipient"}</Text>
              {inline.returnToMessage ? <Text style={dock.from} numberOfLines={1} maxFontSizeMultiplier={1.4}>{subject}</Text> : null}
              {list.length > 1 ? <Text style={dock.from} numberOfLines={1} ellipsizeMode="middle" maxFontSizeMultiplier={1.4}>From {account?.email}</Text> : null}
            </View>
          </Pressable>
          <BarButton icon="arrow.up.left.and.arrow.down.right" label="Expand reply" onPress={expand} />
          <BarButton icon="chevron.down" label="Put reply away" onPress={putAway} />
        </View>
        <TextInput ref={bodyRef} accessibilityLabel="Reply" style={[dock.field, { maxHeight: replyBodyHeight(fontScale) }, big && dock.largeField]} editable={!sending} value={body} placeholder="Write a reply…" placeholderTextColor={C.secondary}
          onChangeText={(text) => { setInserted((previous) => previous && editAroundTime(previous, text)); onBody(text); }}
          onSelectionChange={({ nativeEvent }) => { if (writing.current) cursor.current = nativeEvent.selection; }}
          multiline autoFocus={!inline.times} onFocus={() => { writing.current = true; setTimes(false); }}
          onBlur={() => { if (navigation.isFocused()) writing.current = false; }} />
        <View style={dock.line}>
          <Pressable onPress={times ? showKeyboard : showTimes} disabled={sending} style={dock.time} accessibilityRole="button" accessibilityLabel={times ? "Keyboard" : "Find time"} accessibilityHint={times ? "Returns to your reply" : "Check your calendars and insert an available time"}>
            <SymbolView name={times ? "keyboard" : "calendar"} size={18} tintColor={C.label} />
            <Text style={dock.link} maxFontSizeMultiplier={1.5}>{times ? "Keyboard" : "Find time"}</Text>
          </Pressable>
          {inserted?.text === body && !times && !sending ? (
            <Pressable onPress={undoTime} style={dock.undo} accessibilityRole="button" accessibilityLabel="Undo time insertion" accessibilityValue={{ text: time(inserted.slot) }}>
              <SymbolView name="arrow.uturn.backward" size={16} tintColor={C.secondary} />
              <Text style={dock.undoText} maxFontSizeMultiplier={1.5} numberOfLines={1}>{big ? "Undo" : `Undo ${time(inserted.slot)}`}</Text>
            </Pressable>
          ) : null}
          <View style={{ flex: 1 }} />
          {times ? null : sending ? <ActivityIndicator /> : (
            <Pressable disabled={!sendable} accessibilityState={{ disabled: !sendable }} accessibilityRole="button" accessibilityLabel="Send reply" onPress={trySend} style={dock.send}>
              <SymbolView name="arrow.up.circle.fill" size={34} tintColor={sendable ? C.label : C.tertiary} />
            </Pressable>
          )}
        </View>
        {times ? <TimePicker key={inline.account} sender={inline.account} day={day ?? suggestedDay(`${subject} ${withoutQuote(original?.text ?? "").body}`, Date.now())} onDay={setDay} onPick={(t) => {
          const next = insertTime(latest.current.body, cursor.current, t);
          place.current = next.selection;
          setInserted(next);
          setBody(next.text);
          showKeyboard();
        }} /> : null}
      </View>
    );
  }

  const fromLabel = account?.email ?? "";
  // a forward's own files are in the list with any attached here, each with its ✕, as Mail's are: one not wanted
  // (a big one, or one not for this person) can stay behind
  const shownFiles = draft().files ?? [];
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
      {/* the content ends above the keyboard (and the bar), so the caret is scrolled into view as you write */}
      {/* VoiceOver's scrub does what Cancel does: closes it, asking first if there's something to keep */}
      <View ref={box} style={{ flex: 1, backgroundColor: C.bg }} onAccessibilityEscape={cancel}>
        <ScrollView
          ref={scroller}
          style={{ flex: 1 }}
          // a recipient being dragged holds the sheet still
          scrollEnabled={!lift}
          onLayout={({ nativeEvent }) => {
            view.current.height = nativeEvent.layout.height;
            showFiles();
            showSubject();
          }}
          onScroll={({ nativeEvent }) => void (view.current.offset = nativeEvent.contentOffset.y)}
          scrollEventThrottle={32}
          contentContainerStyle={{ flexGrow: 1, paddingLeft: left, paddingRight: right }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
        >
          <Big value={big}>
          {/* as in Mail, tapping a field's label puts the cursor in it, and return moves to the next field */}
          {recipient("to", "To", () => (showCc ? refs.cc : subjectRef).current?.focus(), first === "to")}
          {showCc ? (
            <>
              {recipient("cc", "Cc", () => refs.bcc.current?.focus())}
              {recipient("bcc", "Bcc", () => subjectRef.current?.focus())}
              <Field
                label="From:"
                onPress={!fromLocked && list.length > 1 ? pickFrom : undefined}
                a11y={{
                  label: `From ${fromLabel}`,
                  hint: !fromLocked && list.length > 1 ? (choosing ? "Double tap to close the list of accounts" : "Double tap to send from another account") : undefined,
                }}
              >
                <View style={styles.fromRow}>
                  {account ? <View style={[styles.dot, { backgroundColor: account.color }]} /> : null}
                  <Text style={[styles.value, { flexShrink: 1 }, big && styles.valueBig]} numberOfLines={big ? 2 : 1} maxFontSizeMultiplier={HEAD_SCALE}>
                    {fromLabel}
                  </Text>
                  {!fromLocked && list.length > 1 ? <SymbolView name={choosing ? "chevron.up" : "chevron.down"} size={12} weight="semibold" tintColor={C.tertiary} /> : null}
                </View>
              </Field>
              {choosing ? <FromChoice list={list} from={from} onPick={chooseFrom} /> : null}
            </>
          ) : (
            <Field
              label="Cc/Bcc, From:"
              ref={rows.more}
              lit={!!lift && over === "cc"}
              onPress={() => {
                unfold();
                setShowCc(true);
                setTimeout(() => refs.cc.current?.focus(), 0);
              }}
              a11y={{ label: `Cc, Bcc, From ${fromLabel}`, hint: "Double tap to add Cc or Bcc" }}
            >
              <Text style={[styles.value, big && styles.valueBig]} numberOfLines={big ? 2 : 1} maxFontSizeMultiplier={HEAD_SCALE}>
                {fromLabel}
              </Text>
            </Field>
          )}
          <Field
            label="Subject:"
            onPress={() => subjectRef.current?.focus()}
            onLayout={({ nativeEvent }) => {
              subjectAt.current = { y: nativeEvent.layout.y, height: nativeEvent.layout.height };
              showSubject();
            }}
          >
            <TextInput
              ref={subjectRef}
              accessibilityLabel="Subject"
              // Next, but for a frame as it starts or stops wrapping (see rekey)
              returnKeyType={rekey ? "default" : "next"}
              submitBehavior="submit"
              onSubmitEditing={intoBody}
              style={[styles.input, big && styles.inputBig]}
              maxFontSizeMultiplier={HEAD_SCALE}
              // a long subject wraps at the large sizes, rather than scrolling out of sight; return still moves on
              multiline={big}
              scrollEnabled={false}
              value={subject}
              onChangeText={(t) => setSubject(oneLine(t))}
              onFocus={() => {
                inSubject.current = true;
                setChoosing(false);
                setTimeout(showSubject, 0);
              }}
              onBlur={() => void (inSubject.current = false)}
              autoFocus={first === "subject"}
            />
          </Field>
          </Big>
          <TextInput
            ref={bodyRef}
            onLayout={({ nativeEvent }) => void (bodyAt.current = { y: nativeEvent.layout.y, height: nativeEvent.layout.height })}
            accessibilityLabel="Message"
            style={styles.body}
            value={body}
            onChangeText={onBody}
            onSelectionChange={({ nativeEvent }) => {
              cursor.current = nativeEvent.selection;
              const k = listAt(body, nativeEvent.selection.start);
              if (k !== listHere) setListHere(k);
            }}
            onFocus={() => {
              setInBody(true);
              setChoosing(false);
            }}
            onBlur={() => setInBody(false)}
            multiline
            autoFocus={first === "body"}
            scrollEnabled={false}
            textAlignVertical="top"
          />
          {stayed?.length ? (
            <View style={styles.left}>
              <SymbolView name="paperclip" size={17} tintColor={C.secondary} />
              <Text style={styles.leftText} accessibilityRole="text">
                {leftNote(stayed)}
              </Text>
              <Pressable onPress={() => setStayed(undefined)} style={styles.remove} accessibilityRole="button" accessibilityLabel="Close" hitSlop={4}>
                <SymbolView name="xmark.circle.fill" size={20} tintColor={C.tertiary} />
              </Pressable>
            </View>
          ) : null}
          {/* its files: attached here, a forward's, or a draft's from Gmail or the web */}
          {shownFiles.length || uploads.length ? (
            <Animated.View
              entering={FadeIn.duration(200)}
              exiting={FadeOut.duration(160)}
              layout={LinearTransition.duration(220)}
              style={styles.attached}
              accessibilityRole="list"
              accessibilityLabel="Attachments"
              onLayout={({ nativeEvent }) => {
                filesAt.current = { y: nativeEvent.layout.y, height: nativeEvent.layout.height };
                showFiles();
              }}
            >
              {/* one list, so a file that lands keeps its row (rowKeys), its bar giving way to its size */}
              {[
                ...shownFiles.map((f) => ({
                  key: rowKeys.current.get(f.key) ?? f.key,
                  row: <FileRow name={f.filename} size={f.size} mimeType={f.mimeType} preview={previews.current.get(f.key)} onRemove={() => removeFile(f.key)} />,
                })),
                ...uploads.map((u) => ({
                  key: u.p.key,
                  row: (
                    <FileRow
                      name={u.p.filename}
                      size={u.p.size}
                      mimeType={u.p.mimeType}
                      preview={u.p.image ? u.p.uri : undefined}
                      progress={u.progress}
                      error={u.error}
                      onRetry={() => startUpload(u.p)}
                      onRemove={() => cancelUpload(u.p.key)}
                    />
                  ),
                })),
              ].map(({ key, row }) => (
                // a file attached fades in and one removed fades out, the rows under it closing up, as Mail's do
                <Animated.View key={key} entering={FadeIn.duration(200)} exiting={FadeOut.duration(160)} layout={LinearTransition.duration(220)}>
                  {row}
                </Animated.View>
              ))}
            </Animated.View>
          ) : null}
          {/* a draft opened again shows only what it quotes or carries; one quoted in its own body (from Gmail) shows none */}
          {original && mode !== "new" && (!restored || pinned.quote || pinned.forward || restored.pending) ? (
            <Original m={original} mode={mode} />
          ) : !ready ? (
            // Send waits for it: say so, rather than a grey Send with no why
            <View style={styles.waiting} accessible accessibilityLabel={mode === "forward" ? "Loading the message to forward" : "Loading the message you're replying to"}>
              <ActivityIndicator size="small" />
              <Text style={styles.originalHead}>{mode === "forward" ? "Loading the message to forward…" : "Loading the message you're replying to…"}</Text>
            </View>
          ) : null}
        </ScrollView>
        {inBody ? <ComposeBar list={listHere} inset={{ left, right }} onPhotos={() => void attach(pickPhotos)} onCamera={() => void attach(() => takePhoto(nextPhoto([...shownFiles.map((f) => f.filename), ...uploads.map((u) => u.p.filename)])))} onFiles={() => void attach(pickFiles)} onList={onList} /> : null}
        <Animated.View style={room} />
        {lift ? (
          <Animated.View pointerEvents="none" style={[styles.ghost, ghostStyle]}>
            <Text style={[styles.chipText, lift.bad && styles.chipBad]} numberOfLines={1} maxFontSizeMultiplier={HEAD_SCALE}>
              {lift.name}
            </Text>
          </Animated.View>
        ) : null}
      </View>
    </>
  );
}

/** How far the lifted copy of a recipient reaches past its name. */
const GHOST_PAD = { h: 5, v: 4 };

const styles = StyleSheet.create({
  field: { flexDirection: "row", alignItems: "flex-start", minHeight: 44, marginLeft: 16, paddingRight: 16, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.separator },
  fieldBody: { flex: 1, minHeight: 44, justifyContent: "center" },
  // a dragged recipient's landing line: lit, its edges inset from the sheet's, what's in it where it was
  fieldLit: { backgroundColor: C.selected, borderRadius: 10, marginLeft: 8, paddingLeft: 8, marginRight: 8, paddingRight: 8 },
  fieldBig: { flexDirection: "column", alignItems: "stretch" },
  fieldBodyBig: { flex: 0, minHeight: 0 },
  labelBig: { paddingTop: 8, paddingBottom: 0 },
  inputBig: { paddingTop: 2, paddingBottom: 8 },
  valueBig: { paddingTop: 2, paddingBottom: 8 },
  label: { fontSize: 16, lineHeight: 22, color: C.secondary, marginRight: 6, paddingVertical: 11 },
  // no lineHeight: on a one-line field iOS keeps it as Dynamic Type grows the font, and cuts the text's top off
  input: { fontSize: 16, color: C.label, paddingVertical: 11 },
  // each line chipLine tall (a name's 22 pt and 5 pt either side), 6 pt more over the first and under the last: one
  // line is the label's 44 pt row, its text on the label's line
  recipients: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", paddingVertical: 6 },
  recipientsBig: { paddingTop: 0, paddingBottom: 4 },
  recipientInput: { flexGrow: 1, minWidth: 80, paddingVertical: 0 },
  recipientResting: { position: "absolute", right: 0, bottom: 0, width: 1, minWidth: 0, height: 1, paddingVertical: 0 },
  // the name's text starts where typed text does (its selected fill reaches 3 pt either side of it)
  chip: { borderRadius: 6, paddingHorizontal: 3, marginLeft: -3, marginRight: 3, marginVertical: 5 },
  chipLifted: { opacity: 0.3 },
  ghost: {
    position: "absolute", left: 0, top: 0, paddingHorizontal: 3 + GHOST_PAD.h, paddingVertical: GHOST_PAD.v, borderRadius: 10, backgroundColor: C.cell,
    shadowColor: "#000", shadowOpacity: 0.18, shadowRadius: 12, shadowOffset: { width: 0, height: 4 },
  },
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
  attached: { marginHorizontal: 16, marginBottom: 16, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: C.separator, overflow: "hidden" },
  fileRow: { flexDirection: "row", alignItems: "center", minHeight: 56, paddingRight: 4 },
  fileMain: { flex: 1, flexDirection: "row", alignItems: "center", gap: 12, paddingLeft: 10, paddingVertical: 8 },
  fileIcon: { width: 40, height: 40, borderRadius: 8, backgroundColor: C.fill, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  thumb: { width: 40, height: 40 },
  fileName: { fontSize: 15, lineHeight: 20, color: C.label },
  fileMeta: { fontSize: 13, lineHeight: 18, color: C.secondary },
  track: { height: 3, borderRadius: 1.5, backgroundColor: C.fill, marginTop: 4, overflow: "hidden" },
  bar: { height: 3, borderRadius: 1.5, backgroundColor: C.tint },
  remove: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  choice: { flexDirection: "row", alignItems: "center", gap: 10, paddingLeft: 16, paddingRight: 16, paddingVertical: 9, minHeight: 52 },
  choiceEmail: { fontSize: 16, lineHeight: 21, color: C.label },
  barWrap: { paddingHorizontal: 8, paddingBottom: 6, paddingTop: 2 },
  barPill: { flexDirection: "row", alignItems: "center", height: 48, borderRadius: 24, paddingHorizontal: 4 },
  barFallback: { backgroundColor: C.cell, shadowColor: "#000", shadowOpacity: 0.12, shadowRadius: 10, shadowOffset: { width: 0, height: 2 } },
  barButton: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  barButtonOn: { backgroundColor: C.fill },
  barRule: { width: StyleSheet.hairlineWidth, height: 24, backgroundColor: C.separator, marginHorizontal: 4 },
  original: { marginHorizontal: 16, paddingTop: 4, paddingBottom: 40 },
  left: { flexDirection: "row", alignItems: "center", gap: 10, marginHorizontal: 16, marginBottom: 16, paddingLeft: 12, borderRadius: 12, backgroundColor: C.fill },
  leftText: { flex: 1, fontSize: 14, lineHeight: 19, color: C.secondary, paddingVertical: 10 },
  waiting: { flexDirection: "row", alignItems: "center", gap: 8, marginHorizontal: 16, paddingTop: 4, paddingBottom: 40 },
  originalHead: { fontSize: 14, lineHeight: 19, color: C.secondary, marginBottom: 6 },
  originalMeta: { fontSize: 14, lineHeight: 19, color: C.secondary, marginBottom: 8 },
  quote: { borderLeftWidth: 2, borderLeftColor: C.separator, paddingLeft: 10 },
  originalText: { fontSize: 15, lineHeight: 21, color: C.secondary },
});

const dock = StyleSheet.create({
  root: { backgroundColor: C.bg },
  line: { flexDirection: "row", alignItems: "center", paddingLeft: 18, paddingRight: 8 },
  address: { flex: 1, flexDirection: "row", alignItems: "center", gap: 7, minHeight: 44 },
  to: { fontSize: 15, color: C.label, fontWeight: "600" },
  from: { fontSize: 12, color: C.secondary },
  field: { color: C.label, fontSize: 17, lineHeight: REPLY_LINE, minHeight: 44, paddingHorizontal: 18, paddingVertical: 0, marginVertical: 6 },
  largeField: { marginTop: 16 },
  time: { flexDirection: "row", gap: 7, alignItems: "center", minHeight: 44 },
  undo: { flexDirection: "row", flexShrink: 1, alignItems: "center", minHeight: 44, marginLeft: 18, gap: 5 },
  undoText: { flexShrink: 1, fontSize: 15, color: C.secondary, fontWeight: "500" },
  link: { fontSize: 15, color: C.label, fontWeight: "600" },
  send: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
});
