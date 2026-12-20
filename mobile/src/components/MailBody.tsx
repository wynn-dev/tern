import { router } from "expo-router";
import { SymbolView } from "expo-symbols";
import * as WebBrowser from "expo-web-browser";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";
import { ActivityIndicator, Dimensions, Linking, Modal, Pressable, StyleSheet, Text, useColorScheme, useWindowDimensions, View } from "react-native";
import { WebView, type WebViewMessageEvent, type WebViewProps } from "react-native-webview";
import { textDirection, withoutQuote } from "@/lib/format";
import { useSheetInsets } from "@/lib/useSheetInsets";
import { bringsOwnDark, hasRemoteContent, isDesigned, mailDocument, MEASURE_SCRIPT, pageOf, splitQuote } from "@/lib/html";
import { drawn, firstPage, HANDOFF_MS, stacked, want } from "@/lib/pages";
import { BAR_TEXT_MAX, C } from "./theme";

/** Opens a link from a mail: web pages in Safari's in-app view, a mail address in Tern's own composer, tel and the rest with the system. */
export function openLink(url: string) {
  if (/^https?:/i.test(url)) void WebBrowser.openBrowserAsync(url, { presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET });
  else if (/^mailto:/i.test(url)) router.push({ pathname: "/compose", params: { mode: "new", mailto: url } });
  else void Linking.openURL(url).catch(() => {});
}

/** Read once by the WebView (a new array each render makes it warn): phone numbers, addresses and dates become tappable. */
const DETECT: ("phoneNumber" | "address" | "calendarEvent")[] = ["phoneNumber", "address", "calendarEvent"];

/** The ••• under a reply that shows or hides the history it quotes, as in Mail. */
export function QuoteToggle({ shown, onPress }: { shown: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      hitSlop={{ top: 8, bottom: 8, left: 4, right: 12 }}
      style={({ pressed }) => [styles.quoteToggle, pressed && { opacity: 0.5 }]}
      accessibilityRole="button"
      accessibilityLabel={shown ? "Hide quoted text" : "Show quoted text"}
    >
      <SymbolView name="ellipsis" size={15} weight="semibold" tintColor={C.secondary} />
    </Pressable>
  );
}

/** A page that loads only its own mail: a link tapped in it goes to `open`, never into the page. */
const follows =
  (open: (url: string) => void): WebViewProps["onShouldStartLoadWithRequest"] =>
  (r) => {
    if (r.url === "about:blank" || r.url.startsWith("about:") || r.url.startsWith("data:")) return true;
    if (r.navigationType === "click" || r.isTopFrame) open(r.url);
    return false;
  };

/** A mail's links and data go to the app, never load in its page: what the reader's page and the full-size one share. */
const PAGE: Partial<WebViewProps> = {
  originWhitelist: ["about:*", "data:*"],
  injectedJavaScript: MEASURE_SCRIPT,
  javaScriptEnabled: true,
  onShouldStartLoadWithRequest: follows(openLink),
  dataDetectorTypes: DETECT,
  allowsLinkPreview: true,
  textInteractionEnabled: true,
  incognito: true,
  cacheEnabled: false,
  setSupportMultipleWindows: false,
  automaticallyAdjustContentInsets: false,
};

/**
 * Each mail's height as last drawn, by how it was shown (quote, text size, screen width): opened again, after a fold
 * or from the list, it takes its place at once instead of growing from nothing.
 */
const heights = new Map<string, number>();
const HEIGHTS = 300;
function remember(key: string, h: number) {
  heights.delete(key);
  heights.set(key, h);
  if (heights.size > HEIGHTS) heights.delete(heights.keys().next().value!);
}

/** Under this, a mail scaled to fit (a 680 px receipt on the folded Duo) is too small to read: it offers its own size. */
const SMALL = 0.7;

/** Messages whose images you loaded: they stay loaded while the app runs, through a fold or unfold and opening it again. */
const loaded = new Set<string>();

type Shown = { key: string; source: { html: string; baseUrl: string } };

/**
 * One message's HTML, in a WebView as tall as its content (the reader scrolls, not the mail), with remote images
 * held back until you ask, like the web app, and the history a reply quotes folded under •••. A page that changes
 * (images loaded, the quote shown, dark mode) draws in a second view under the one on screen and takes its place
 * once drawn, so the mail never blinks blank.
 */
/** `chrome={false}`: the page alone, without the Load Images banner, the quote toggle or Actual Size (nor its pinch), as in a preview. */
export const MailBody = memo(function MailBody({
  id,
  html,
  text,
  title,
  chrome = true,
  fontScale: fontScaleProp,
  windowWidth: windowWidthProp,
}: {
  id: string;
  html: string;
  text?: string;
  title?: string;
  chrome?: boolean;
  fontScale?: number;
  windowWidth?: number;
}) {
  const dark = useColorScheme() === "dark";
  const dims = fontScaleProp !== undefined && windowWidthProp !== undefined ? null : Dimensions.get("window");
  const fontScale = fontScaleProp ?? dims!.fontScale;
  const width = windowWidthProp ?? dims!.width;
  const [remote, setRemote] = useState(() => loaded.has(id));
  const [showQuote, setShowQuote] = useState(false);
  const key = `${id}:${showQuote ? "q" : ""}:${fontScale}:${Math.round(width)}`;
  const [height, setHeight] = useState(() => heights.get(key) ?? 0);
  const [zoom, setZoom] = useState(1);
  const [full, setFull] = useState(false);
  // the page's own width in the reader: with the zoom, the mail's width at its own size (stored in a ref so onLayout doesn't force an extra render)
  const box = useRef(0);
  const hasRemote = useMemo(() => hasRemoteContent(html), [html]);
  const split = useMemo(() => splitQuote(html), [html]);
  // decided on the whole mail, so showing the quote doesn't turn the page light or dark
  const designed = useMemo(() => isDesigned(html), [html]);
  // a designed mail with a dark mode of its own shows in it, dark, rather than on a light card
  const ownDark = useMemo(() => bringsOwnDark(html), [html]);
  const light = designed && !(dark && ownDark);
  const sketchPage = useMemo(() => (light ? (pageOf(html) ?? "#fff") : undefined), [light, html]);
  const shown = showQuote ? html : split.body;
  // a written mail's plain text reads nearly as it will draw; a designed one's doesn't, so it gets a sketch of a mail
  const stand = useMemo(() => (designed || !text?.trim() ? null : showQuote ? text.trim() : withoutQuote(text).body), [designed, text, showQuote]);
  const page = useMemo<Shown>(
    () => ({ key, source: { html: mailDocument(shown, { remote, dark, scale: fontScale, designed, ownDark }), baseUrl: "about:blank" } }),
    [key, shown, remote, dark, fontScale, designed, ownDark],
  );
  const [pages, setPages] = useState(() => firstPage(page));
  useEffect(() => setPages((p) => want(p, page)), [page]);
  const drawnYet = !!pages.live;
  // each page's latest height: one held back for the handoff takes the newest, never undoing a later one
  const latest = useRef(new Map<number, { height: number; zoom?: number }>());
  const now = useRef(pages);
  now.current = pages;

  const onMessage = (n: number, shownKey: string) => (e: WebViewMessageEvent) => {
    try {
      const m = JSON.parse(e.nativeEvent.data) as { height?: number; zoom?: number; pinch?: boolean };
      const live = pages.live?.n === n;
      if (m.pinch && live && chrome) setFull(true);
      if (!(m.height && m.height > 0)) return;
      remember(shownKey, m.height);
      // the page drawing out of sight reports only once it can take the old one's place
      if (!live && pages.next?.n !== n) return;
      latest.current.set(n, { height: m.height, zoom: m.zoom });
      const take = () => {
        // a page given up while it waited (changed again, or back) has no say
        if (now.current.live?.n !== n && now.current.next?.n !== n) return;
        const got = latest.current.get(n) ?? { height: m.height! };
        if (got.zoom) setZoom(got.zoom);
        setHeight((was) => (Math.abs(got.height - was) > 1 ? got.height : was));
        if (!live) setPages((p) => drawn(p, n));
      };
      // a changed page takes its place once WebKit has painted it under the old one (the first has nothing to wait for)
      if (!live && pages.live) setTimeout(take, HANDOFF_MS);
      else take();
    } catch {}
  };

  return (
    <View>
      {chrome && hasRemote && !remote ? (
        <Pressable onPress={() => {
            loaded.add(id);
            setRemote(true);
          }} style={({ pressed }) => [styles.remote, pressed && { opacity: 0.6 }]} accessibilityRole="button" accessibilityHint="Loads the mail's images">
          <SymbolView name="photo" size={15} tintColor={C.secondary} />
          <Text style={styles.remoteText}>
            Images are hidden to protect your privacy. <Text style={{ color: C.tint, fontWeight: "600" }}>Load</Text>
          </Text>
        </Pressable>
      ) : null}
      {drawnYet ? null : stand ? (
        <Text style={[styles.stand, textDirection(stand) === "rtl" && styles.rtl]}>
          {stand}
        </Text>
      ) : (
        <Sketch height={height || sketchHeight(width)} page={sketchPage} dark={dark} />
      )}
      <View onLayout={(e) => { box.current = e.nativeEvent.layout.width; }} style={pages.live && pages.next ? styles.clip : null}>
        {stacked(pages).map(({ page: p, as }) => {
          const live = as === "live";
          return (
            // a changed page draws under the one on screen, which hides it until it takes its place (stacked); the
            // first, see-through behind the stand-in. Until it's the page it takes no taps, and VoiceOver doesn't find it
            <View
              key={p.n}
              pointerEvents={live ? "auto" : "none"}
              style={live ? (pages.next ? styles.over : null) : as === "under" ? styles.under : styles.offstage}
              accessibilityElementsHidden={!live}
              importantForAccessibility={live ? "auto" : "no-hide-descendants"}
            >
              <WebView
                {...PAGE}
                source={p.value.source}
                style={{ height: (live ? height : heights.get(p.value.key) || height) || 60, backgroundColor: "transparent" }}
                containerStyle={{ backgroundColor: "transparent" }}
                opaque={false}
                scrollEnabled={false}
                onMessage={onMessage(p.n, p.value.key)}
                contentInsetAdjustmentBehavior="never"
              />
            </View>
          );
        })}
      </View>
      {chrome && (split.quote || zoom < SMALL) ? (
        <View style={styles.below}>
          {split.quote ? <QuoteToggle shown={showQuote} onPress={() => setShowQuote((v) => !v)} /> : <View />}
          {zoom < SMALL ? (
            <Pressable
              onPress={() => setFull(true)}
              hitSlop={{ top: 8, bottom: 8, left: 12, right: 4 }}
              style={({ pressed }) => [styles.pill, pressed && { opacity: 0.5 }]}
              accessibilityRole="button"
              accessibilityLabel="Actual Size"
              accessibilityHint="Opens the mail at its own size, to pinch and zoom"
            >
              <SymbolView name="plus.magnifyingglass" size={15} weight="semibold" tintColor={C.secondary} />
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {full ? (
        <FullSize
          title={title}
          html={shown}
          opts={{ remote, dark, scale: fontScale, designed, ownDark, full: true, width: zoom < 0.98 && box.current ? box.current / zoom : undefined }}
          onClose={() => setFull(false)}
        />
      ) : null}
    </View>
  );
});

/** A designed mail's place while it draws, before its height is known: most are about as tall as the phone is wide. */
const sketchHeight = (width: number) => Math.round(Math.min(Math.max(width, 320), 600) * 1.15);

/**
 * A designed mail's place while WebKit draws it: a sketch of one (a header, a picture, lines of text, a button) on
 * the mail's own page colour, at the height it last drew, gently breathing unless Reduce Motion is on.
 */
function Sketch({ height, page, dark }: { height: number; page?: string; dark: boolean }) {
  const still = useReducedMotion();
  const pulse = useSharedValue(1);
  useEffect(() => {
    if (!still) pulse.value = withRepeat(withTiming(0.55, { duration: 900, easing: Easing.inOut(Easing.quad) }), -1, true);
    return () => cancelAnimation(pulse);
  }, [still, pulse]);
  const breathe = useAnimatedStyle(() => ({ opacity: pulse.value }));
  // a designed mail keeps its light page in dark mode too, so its sketch is drawn in dark ink on light
  const ink = page ? "rgba(0,0,0,0.07)" : C.fill;
  const bar = { backgroundColor: ink, borderRadius: 6 };
  return (
    <View
      style={[styles.sketch, { height }, page ? { backgroundColor: page } : null, page && !dark ? styles.sketchLight : null]}
      accessible
      accessibilityLabel="Loading the message"
    >
      <Animated.View style={[styles.sketchInner, breathe]}>
        <View style={[bar, { height: 28, width: "38%", alignSelf: "center" }]} />
        <View style={[bar, { height: "34%", borderRadius: 10 }]} />
        <View style={[bar, { height: 14, width: "72%" }]} />
        {[94, 88, 91, 62].map((w) => (
          <View key={w} style={[bar, { height: 10, width: `${w}%` }]} />
        ))}
        <View style={[bar, { height: 36, width: "44%", borderRadius: 18, alignSelf: "center", marginTop: 6 }]} />
      </Animated.View>
    </View>
  );
}

/**
 * A mail scaled to fit, at its own size: a sheet over the reader, panned and pinched like a web page, as a receipt's
 * small print needs. The reader can't zoom one message in place among the others.
 */
const ignore = () => {};

function FullSize({ title, html, opts, onClose }: { title?: string; html: string; opts: Parameters<typeof mailDocument>[1]; onClose: () => void }) {
  // folded, the sheet spans the screen and keeps clear of the status strip down its side; unfolded, it's a card the
  // strip doesn't reach, where the insets only left a blank band down its right-hand edge (as the photo viewer's)
  const { left, right } = useSheetInsets();
  const across = useWindowDimensions().width;
  const screen = across - left - right;
  // fitted only when the mail is wider than the sheet: a narrower one would open zoomed in
  const width = opts.width && opts.width > screen ? opts.width : undefined;
  const source = useMemo(() => ({ html: mailDocument(html, { ...opts, width }), baseUrl: "about:blank" }), [html, opts.remote, opts.dark, opts.scale, opts.designed, opts.ownDark, width]);
  // a mail address opens the composer under this sheet, so the sheet goes first and the composer once it's gone:
  // presented while the sheet still covers the screen, the composer never showed (web pages and calls open over it)
  const [shown, setShown] = useState(true);
  const next = useRef<string | null>(null);
  const open = (url: string) => {
    if (!/^mailto:/i.test(url)) return openLink(url);
    next.current = url;
    setShown(false);
  };
  const dismissed = () => {
    onClose();
    if (next.current) openLink(next.current);
  };
  return (
    <Modal visible={shown} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose} onDismiss={dismissed}>
      {/* VoiceOver's scrub (two fingers in a Z) closes it, as it does a system sheet */}
      <View style={[styles.sheet, { paddingLeft: left, paddingRight: right }]} onAccessibilityEscape={onClose}>
        <View style={styles.bar}>
          <Pressable onPress={onClose} hitSlop={10} style={styles.barButton} accessibilityRole="button" accessibilityLabel="Done">
            <Text style={styles.done} numberOfLines={1} maxFontSizeMultiplier={BAR_TEXT_MAX}>Done</Text>
          </Pressable>
          <Text style={styles.title} numberOfLines={1} maxFontSizeMultiplier={BAR_TEXT_MAX} accessibilityRole="header">
            {title ?? ""}
          </Text>
          <View style={styles.barButton} />
        </View>
        <WebView
          {...PAGE}
          onShouldStartLoadWithRequest={follows(open)}
          source={source}
          // the page's measuring script lifts a written mail's dark colours and paints a designed one's page colour;
          // iOS only injects it into a WebView that takes messages, and the sheet has nothing to do with them
          onMessage={ignore}
          style={{ flex: 1, backgroundColor: opts.designed && !(opts.dark && opts.ownDark) ? "#fff" : C.bg }}
          // WebKit takes a moment to start in a new sheet: a spinner, not a blank page
          startInLoadingState
          renderLoading={() => <ActivityIndicator style={StyleSheet.absoluteFill} />}
          bounces
          contentInsetAdjustmentBehavior="never"
        />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  remote: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 9, paddingHorizontal: 12, marginBottom: 12, borderRadius: 10, backgroundColor: C.fill },
  remoteText: { flex: 1, fontSize: 13, lineHeight: 17, color: C.secondary },
  quoteToggle: { alignSelf: "flex-start", alignItems: "center", justifyContent: "center", marginTop: 10, width: 44, height: 26, borderRadius: 13, backgroundColor: C.fill },
  stand: { fontSize: 16, lineHeight: 23, color: C.label },
  rtl: { writingDirection: "rtl", textAlign: "right" },
  sketch: { borderRadius: 12, overflow: "hidden", borderCurve: "continuous" },
  // a white page on the reader's white: its edge, faintly, so the sketch reads as a card
  sketchLight: { borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(0,0,0,0.08)" },
  sketchInner: { flex: 1, gap: 12, paddingHorizontal: 20, paddingVertical: 22, overflow: "hidden" },
  offstage: { position: "absolute", left: 0, right: 0, top: 0, opacity: 0 },
  // a changed page drawing under the one on screen, which covers it (over); a taller one is cut at its height (clip)
  under: { position: "absolute", left: 0, right: 0, top: 0 },
  over: { backgroundColor: C.bg },
  clip: { overflow: "hidden" },
  below: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  pill: { alignItems: "center", justifyContent: "center", marginTop: 10, width: 44, height: 26, borderRadius: 13, backgroundColor: C.fill },
  sheet: { flex: 1, backgroundColor: C.groupedBg },
  bar: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 56, paddingVertical: 4, paddingHorizontal: 16, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.separator },
  // at least 64 wide, so the title stays centred; wider for a large "Done"
  barButton: { minWidth: 64, minHeight: 44, justifyContent: "center" },
  done: { fontSize: 17, fontWeight: "600", color: C.tint },
  title: { flex: 1, textAlign: "center", fontSize: 17, fontWeight: "600", color: C.label },
});
