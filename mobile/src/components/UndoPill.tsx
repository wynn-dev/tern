import { GlassView, isLiquidGlassAvailable } from "expo-glass-effect";
import { router, useIsFocused } from "expo-router";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AccessibilityInfo, Pressable, StyleSheet, Text, View, type ViewInstance } from "react-native";
import Animated, { FadeInDown, FadeOutDown, useAnimatedStyle } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { SymbolView } from "expo-symbols";
import { useUi } from "@/lib/ui";
import { useToast } from "@/lib/client";
import { openAgain } from "@/lib/drafts";
import { haptic } from "@/lib/haptics";
import { useKeyboardHeight } from "@/lib/keyboard";
import { keyboardLift, pillBottom } from "@/lib/layout";
import { dockedReply, minimisedTitle, useMinimised } from "@/lib/minimised";
import { takeBack, useOutbox } from "@/lib/outbox";
import { useSession } from "@/lib/session";
import { useSheetInsets } from "@/lib/useSheetInsets";
import { draftTitle } from "@/money/drafts";
import { useParkedEdit } from "@/money/MoneyHost";
import { C } from "./theme";

/**
 * "Archived · Undo", floating above the toolbar on Liquid Glass for a few seconds after an action. `column` keeps it
 * to one pane of a split view (the list's, where Undo puts the thread back), off the divider between the panes. Else it
 * keeps to the list's width too: the iPhone Duo's bars are a rail along the right edge, inside the safe area's inset.
 * A draft swiped down waits here too, over the Undo, till it's tapped to open again (lib/minimised.ts). It sits over a
 * bottom toolbar, or low beside the Duo's rail (`pillBottom`), unless the screen says where. With the keyboard up it
 * rises with it, as far as the keyboard reaches over the safe area: over a search field that sits on the keyboard as it
 * sat on the screen's foot, else over the keyboard; on the screen in front only, not one a sheet's keyboard is over.
 */
/** The pills' text grows with Dynamic Type up to twice its size, as compose's header does: past that a word as short as
 * "Archived" no longer fits beside Undo and breaks in the middle. VoiceOver reads the whole of it either way. */
const PILL_SCALE = 2;

export function UndoPill({ bottom: at, column, reader, onDraftHeight, hideDraft, sheet }: {
  bottom?: number;
  column?: { left: number; width: number };
  reader?: { account: string; thread: string } | null;
  onDraftHeight?: (height: number) => void;
  hideDraft?: boolean;
  /** On a modal sheet's page, which only reaches the rail where the sheet fills the screen. */
  sheet?: boolean;
}) {
  const { text, undo, id, hide } = useToast();
  const insets = useSafeAreaInsets();
  const sheetSides = useSheetInsets();
  const sides = sheet ? sheetSides : { left: insets.left, right: insets.right };
  const bottom = at ?? pillBottom(insets);
  useEffect(() => {
    if (!text) return;
    // VoiceOver says what happened, and gives you time to reach Undo before the pill goes
    AccessibilityInfo.announceForAccessibility(text);
    let t: ReturnType<typeof setTimeout> | undefined;
    let gone = false;
    void AccessibilityInfo.isScreenReaderEnabled().then((on) => {
      if (!gone) t = setTimeout(hide, (undo ? 5000 : 3500) * (on ? 3 : 1));
    });
    return () => {
      gone = true;
      clearTimeout(t);
    };
  }, [id, text, undo, hide]);
  const draft = useMinimised((s) => hideDraft || dockedReply(s, reader?.account, reader?.thread) ? null : s.draft);
  // A parked draft shouldn't intercept a tap on a search result underneath. Tell the list the actual height
  // (including Dynamic Type), rather than reserving a fixed amount even when there is no draft.
  const [height, setHeight] = useState(0);
  // a Money entry half edited waits beside it, for as long as Money's access holds
  const parked = useParkedEdit();
  const edit = hideDraft ? undefined : parked;
  const waiting = !!draft || !!edit;
  useLayoutEffect(() => onDraftHeight?.(waiting ? height : 0), [waiting, height, onDraftHeight]);
  // a draft just put away: VoiceOver goes to its bar on the screen you're back on (the sheet that had focus is gone,
  // and iOS would leave it on whatever opened the sheet), once the sheet has gone and iOS has put focus back
  const focused = useIsFocused();
  const keyboard = useKeyboardHeight();
  const overKeyboard = useAnimatedStyle(() => ({ transform: [{ translateY: -keyboardLift(keyboard.value, insets.bottom, focused) }] }));
  const bar = useRef<ViewInstance>(null);
  useEffect(() => {
    if (!draft || !focused || !useMinimised.getState().claim()) return;
    const t = setTimeout(() => bar.current && AccessibilityInfo.sendAccessibilityEvent(bar.current, "focus"), 700);
    return () => clearTimeout(t);
  }, [draft?.id, focused]); // eslint-disable-line react-hooks/exhaustive-deps
  // messages sent while Tern couldn't be reached, waiting for it to answer (lib/outbox.ts): this Tern's only
  const server = useSession((s) => s.pairing?.server);
  const queued = useOutbox((s) => s.queued).filter((q) => q.server === server);
  const outboxTitle = queued.length > 1 ? `${queued.length} messages` : queued.length ? minimisedTitle(queued[0].draft) : "";
  const glass = isLiquidGlassAvailable();
  const Body = glass ? GlassView : View;
  const glassy = glass ? { glassEffectStyle: "regular" as const, isInteractive: true } : {};
  return (
    <Animated.View style={[styles.wrap, column ? { left: column.left, width: column.width } : sides, { bottom: insets.bottom + bottom }, overKeyboard]} pointerEvents="box-none">
      {/* a draft swiped down, as Mail keeps it: over the toolbar, a tap away, under any Undo */}
      {waiting ? (
      <View style={styles.drafts} pointerEvents="box-none" onLayout={onDraftHeight ? (e) => setHeight(e.nativeEvent.layout.height) : undefined}>
      {edit ? (
        <Animated.View key="edit" entering={FadeInDown.duration(200)} exiting={FadeOutDown.duration(160)} style={styles.item}>
          <Pressable
            onPress={() => {
              haptic.select();
              edit.resume();
            }}
            accessibilityRole="button"
            accessibilityLabel={`Unsaved Money edit: ${draftTitle(edit.draft)}`}
            accessibilityHint="Opens the transaction you were editing"
          >
            {({ pressed }) => (
              <Body style={[styles.pill, styles.draft, !glass && styles.fallback, pressed && { opacity: 0.6 }]} {...glassy}>
                <SymbolView name="creditcard" size={17} tintColor={C.tint} />
                <Text style={styles.text} maxFontSizeMultiplier={PILL_SCALE} numberOfLines={1}>
                  {draftTitle(edit.draft)}
                </Text>
                <SymbolView name="chevron.up" size={13} weight="semibold" tintColor={C.tertiary} />
              </Body>
            )}
          </Pressable>
        </Animated.View>
      ) : null}
      {draft ? (
        <Animated.View key={draft.id} entering={FadeInDown.duration(200)} exiting={FadeOutDown.duration(160)} style={styles.item}>
          <Pressable
            ref={bar}
            onPress={() => {
              const ui = useUi.getState();
              const target = reader !== undefined && !ui.picked && ui.view !== "drafts" && useMinimised.getState().resume(draft.id);
              if (target) {
                haptic.select();
                ui.select(target);
                if (!column && !ui.threadPushed) {
                  ui.setThreadPushed(true);
                  router.push({ pathname: "/thread/[account]/[thread]", params: { account: target.account, thread: target.thread } });
                }
                return;
              }
              const d = useMinimised.getState().take(draft.id);
              if (!d) return;
              haptic.select();
              openAgain(d);
            }}
            accessibilityRole="button"
            accessibilityLabel={`Draft kept: ${minimisedTitle(draft)}`}
            accessibilityHint="Opens the message you were writing"
          >
            {({ pressed }) => (
              <Body style={[styles.pill, styles.draft, !glass && styles.fallback, pressed && { opacity: 0.6 }]} {...glassy}>
                <SymbolView name="square.and.pencil" size={17} tintColor={C.tint} />
                <Text style={styles.text} maxFontSizeMultiplier={PILL_SCALE} numberOfLines={1}>
                  {minimisedTitle(draft)}
                </Text>
                <SymbolView name="chevron.up" size={13} weight="semibold" tintColor={C.tertiary} />
              </Body>
            )}
          </Pressable>
        </Animated.View>
      ) : null}
      </View>
      ) : null}
      {/* the Outbox, as Mail's: what waits for Tern to answer before it can go; a tap takes the newest back to change */}
      {queued.length ? (
        <Animated.View key="outbox" entering={FadeInDown.duration(200)} exiting={FadeOutDown.duration(160)} style={styles.item}>
          <Pressable
            onPress={() => void takeBack()}
            accessibilityRole="button"
            accessibilityLabel={`Outbox: ${outboxTitle}, waiting for Tern to answer`}
            accessibilityHint={queued.length > 1 ? "Opens the newest one to change. It won't send until you send it again" : "Opens it to change. It won't send until you send it again"}
          >
            {({ pressed }) => (
              <Body style={[styles.pill, styles.draft, !glass && styles.fallback, pressed && { opacity: 0.6 }]} {...glassy}>
                <SymbolView name="paperplane" size={16} tintColor={C.secondary} />
                <Text style={styles.text} maxFontSizeMultiplier={PILL_SCALE} numberOfLines={1}>
                  {outboxTitle}
                </Text>
                <Text style={styles.waiting} maxFontSizeMultiplier={PILL_SCALE}>Outbox</Text>
              </Body>
            )}
          </Pressable>
        </Animated.View>
      ) : null}
      {text ? (
        <Animated.View key={id} entering={FadeInDown.duration(200)} exiting={FadeOutDown.duration(160)} style={styles.item}>
          <Body style={[styles.pill, !glass && styles.fallback]} {...glassy}>
            <Text style={styles.text} maxFontSizeMultiplier={PILL_SCALE} numberOfLines={2}>
              {text}
            </Text>
            {undo ? (
              <Pressable onPress={undo} hitSlop={12} accessibilityRole="button" accessibilityLabel={`Undo: ${text}`}>
                <Text style={styles.undo} maxFontSizeMultiplier={PILL_SCALE}>Undo</Text>
              </Pressable>
            ) : null}
          </Body>
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: "absolute", alignItems: "center", paddingHorizontal: 16, gap: 10 },
  drafts: { maxWidth: "100%", alignItems: "center", gap: 10 },
  item: { maxWidth: "100%" },
  pill: { flexDirection: "row", alignItems: "center", gap: 18, paddingHorizontal: 20, paddingVertical: 13, borderRadius: 999, maxWidth: 420 },
  fallback: { backgroundColor: C.cell, shadowColor: "#000", shadowOpacity: 0.15, shadowRadius: 16, shadowOffset: { width: 0, height: 4 } },
  draft: { gap: 10, paddingVertical: 12, minHeight: 48 },
  text: { fontSize: 15, fontWeight: "500", color: C.label, flexShrink: 1 },
  waiting: { fontSize: 13, fontWeight: "500", color: C.tertiary },
  undo: { fontSize: 15, fontWeight: "600", color: C.tint },
});
