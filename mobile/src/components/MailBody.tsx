import { router } from "expo-router";
import { SymbolView } from "expo-symbols";
import * as WebBrowser from "expo-web-browser";
import { useMemo, useState } from "react";
import { Linking, Pressable, StyleSheet, Text, useColorScheme, useWindowDimensions, View } from "react-native";
import { WebView } from "react-native-webview";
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

/** Messages whose images you loaded: they stay loaded while the app runs, through a fold or unfold and opening it again. */
const loaded = new Set<string>();

/**
 * One message's HTML, in a WebView as tall as its content (the reader scrolls, not the mail), with remote images
 * held back until you ask, like the web app, and the history a reply quotes folded under •••.
 */
export function MailBody({ id, html }: { id: string; html: string }) {
  const dark = useColorScheme() === "dark";
  const { fontScale } = useWindowDimensions();
  const [remote, setRemote] = useState(() => loaded.has(id));
  const [showQuote, setShowQuote] = useState(false);
  const [height, setHeight] = useState(60);
  const hasRemote = useMemo(() => hasRemoteContent(html), [html]);
  const split = useMemo(() => splitQuote(html), [html]);
  // decided on the whole mail, so showing the quote doesn't turn the page light or dark
  const designed = useMemo(() => isDesigned(html), [html]);
  const source = useMemo(
    () => ({ html: mailDocument(showQuote ? html : split.body, { remote, dark, scale: fontScale, designed }), baseUrl: "about:blank" }),
    [html, split.body, showQuote, remote, dark, fontScale, designed],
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
      <WebView
        originWhitelist={["about:*", "data:*"]}
        source={source}
        style={{ height, backgroundColor: "transparent" }}
        containerStyle={{ backgroundColor: "transparent" }}
        opaque={false}
        scrollEnabled={false}
        injectedJavaScript={MEASURE_SCRIPT}
        javaScriptEnabled
        onMessage={(e) => {
          try {
            const { height: h } = JSON.parse(e.nativeEvent.data) as { height: number };
            if (h > 0 && Math.abs(h - height) > 1) setHeight(h);
          } catch {}
        }}
        onShouldStartLoadWithRequest={(r) => {
          if (r.url === "about:blank" || r.url.startsWith("about:") || r.url.startsWith("data:")) return true;
          if (r.navigationType === "click" || r.isTopFrame) openLink(r.url);
          return false;
        }}
        dataDetectorTypes={DETECT}
        allowsLinkPreview
        textInteractionEnabled
        incognito
        cacheEnabled={false}
        setSupportMultipleWindows={false}
        automaticallyAdjustContentInsets={false}
        contentInsetAdjustmentBehavior="never"
      />
      {split.quote ? <QuoteToggle shown={showQuote} onPress={() => setShowQuote((v) => !v)} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  remote: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 9, paddingHorizontal: 12, marginBottom: 12, borderRadius: 10, backgroundColor: C.fill },
  remoteText: { flex: 1, fontSize: 13, lineHeight: 17, color: C.secondary },
  quoteToggle: { alignSelf: "flex-start", alignItems: "center", justifyContent: "center", marginTop: 10, width: 44, height: 26, borderRadius: 13, backgroundColor: C.fill },
});
