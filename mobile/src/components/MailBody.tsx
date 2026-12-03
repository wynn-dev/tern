import { router } from "expo-router";
import { SymbolView } from "expo-symbols";
import * as WebBrowser from "expo-web-browser";
import { useMemo, useRef, useState } from "react";
import { Linking, Modal, Pressable, StyleSheet, Text, useColorScheme, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView, type WebViewProps } from "react-native-webview";
import { withoutQuote } from "@/lib/format";
import { hasRemoteContent, isDesigned, mailDocument, MEASURE_SCRIPT, splitQuote } from "@/lib/html";
import { C } from "./theme";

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

/**
 * One message's HTML, in a WebView as tall as its content (the reader scrolls, not the mail), with remote images
 * held back until you ask, like the web app, and the history a reply quotes folded under •••.
 */
export function MailBody({ id, html, text, title }: { id: string; html: string; text?: string; title?: string }) {
  const dark = useColorScheme() === "dark";
  const { fontScale, width } = useWindowDimensions();
  const [remote, setRemote] = useState(() => loaded.has(id));
  const [showQuote, setShowQuote] = useState(false);
  const key = `${id}:${showQuote ? "q" : ""}:${fontScale}:${Math.round(width)}`;
  const [height, setHeight] = useState(() => heights.get(key) ?? 0);
  // WebKit takes a moment to start and draw a page; until it has, the message's own text stands in for it
  const [drawn, setDrawn] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [full, setFull] = useState(false);
  const hasRemote = useMemo(() => hasRemoteContent(html), [html]);
  const split = useMemo(() => splitQuote(html), [html]);
  // decided on the whole mail, so showing the quote doesn't turn the page light or dark
  const designed = useMemo(() => isDesigned(html), [html]);
  const shown = showQuote ? html : split.body;
  // a written mail's plain text reads nearly as it will draw; a designed one's doesn't, so it gets its card's place
  const stand = useMemo(() => (designed || !text?.trim() ? null : showQuote ? text.trim() : withoutQuote(text).body), [designed, text, showQuote]);
  const source = useMemo(
    () => ({ html: mailDocument(shown, { remote, dark, scale: fontScale, designed }), baseUrl: "about:blank" }),
    [shown, remote, dark, fontScale, designed],
  );

  return (
    <View>
      {hasRemote && !remote ? (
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
      {drawn ? null : stand ? (
        <Text style={styles.stand}>
          {stand}
        </Text>
      ) : (
        <View style={[styles.card, { height: height || 220 }]} accessibilityLabel="Loading the message" />
      )}
      <WebView
        {...PAGE}
        source={source}
        // drawn off to the side until its first height, so the stand-in holds its place and nothing flashes blank
        style={[{ height: height || 60, backgroundColor: "transparent" }, !drawn && styles.offstage]}
        containerStyle={{ backgroundColor: "transparent" }}
        opaque={false}
        scrollEnabled={false}
        onMessage={(e) => {
          try {
            const m = JSON.parse(e.nativeEvent.data) as { height?: number; zoom?: number; pinch?: boolean };
            if (m.pinch) setFull(true);
            if (m.zoom) setZoom(m.zoom);
            if (m.height && m.height > 0) {
              remember(key, m.height);
              if (Math.abs(m.height - height) > 1) setHeight(m.height);
              setDrawn(true);
            }
          } catch {}
        }}
        contentInsetAdjustmentBehavior="never"
      />
      {split.quote || zoom < SMALL ? (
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
        <FullSize title={title} html={mailDocument(shown, { remote, dark, scale: fontScale, designed, full: true })} designed={designed} onClose={() => setFull(false)} />
      ) : null}
    </View>
  );
}

const ignore = () => {};

/**
 * A mail scaled to fit, at its own size: a sheet over the reader, panned and pinched like a web page, as a receipt's
 * small print needs. The reader can't zoom one message in place among the others.
 */
function FullSize({ title, html, designed, onClose }: { title?: string; html: string; designed: boolean; onClose: () => void }) {
  const { left, right } = useSafeAreaInsets();
  const source = useMemo(() => ({ html, baseUrl: "about:blank" }), [html]);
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
      <View style={[styles.sheet, { paddingLeft: left, paddingRight: right }]}>
        <View style={styles.bar}>
          <Pressable onPress={onClose} hitSlop={10} style={styles.barButton} accessibilityRole="button" accessibilityLabel="Done">
            <Text style={styles.done}>Done</Text>
          </Pressable>
          <Text style={styles.title} numberOfLines={1} accessibilityRole="header">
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
          style={{ flex: 1, backgroundColor: designed ? "#fff" : C.bg }}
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
  card: { borderRadius: 12, backgroundColor: C.fill },
  offstage: { position: "absolute", left: 0, right: 0, top: 0, opacity: 0 },
  below: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  pill: { alignItems: "center", justifyContent: "center", marginTop: 10, width: 44, height: 26, borderRadius: 13, backgroundColor: C.fill },
  sheet: { flex: 1, backgroundColor: C.groupedBg },
  bar: { flexDirection: "row", alignItems: "center", gap: 8, height: 56, paddingHorizontal: 16, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.separator },
  barButton: { width: 64, height: 44, justifyContent: "center" },
  done: { fontSize: 17, fontWeight: "600", color: C.tint },
  title: { flex: 1, textAlign: "center", fontSize: 17, fontWeight: "600", color: C.label },
});
