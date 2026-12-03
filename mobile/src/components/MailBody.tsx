import * as WebBrowser from "expo-web-browser";
import { useMemo, useState } from "react";
import { Linking, Pressable, StyleSheet, Text, useColorScheme, View } from "react-native";
import { WebView } from "react-native-webview";
import { hasRemoteContent, mailDocument, MEASURE_SCRIPT } from "@/lib/html";
import { C } from "./theme";

/** Opens a link from a mail: web pages in Safari's in-app view, mailto/tel and the rest with the system. */
export function openLink(url: string) {
  if (/^https?:/i.test(url)) void WebBrowser.openBrowserAsync(url, { presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET });
  else void Linking.openURL(url).catch(() => {});
}

/**
 * One message's HTML, in a WebView as tall as its content (the reader scrolls, not the mail), with remote images
 * held back until you ask, like the web app.
 */
export function MailBody({ html }: { html: string }) {
  const dark = useColorScheme() === "dark";
  const [remote, setRemote] = useState(false);
  const [height, setHeight] = useState(60);
  const hasRemote = useMemo(() => hasRemoteContent(html), [html]);
  const source = useMemo(() => ({ html: mailDocument(html, { remote, dark }), baseUrl: "about:blank" }), [html, remote, dark]);

  return (
    <View>
      {hasRemote && !remote ? (
        <Pressable onPress={() => setRemote(true)} style={({ pressed }) => [styles.remote, pressed && { opacity: 0.6 }]} accessibilityRole="button">
          <Text style={styles.remoteText}>Remote content is hidden to protect your privacy. </Text>
          <Text style={[styles.remoteText, { color: C.tint, fontWeight: "500" }]}>Load</Text>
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
        dataDetectorTypes={["phoneNumber", "address", "calendarEvent"]}
        allowsLinkPreview
        textInteractionEnabled
        incognito
        cacheEnabled={false}
        setSupportMultipleWindows={false}
        automaticallyAdjustContentInsets={false}
        contentInsetAdjustmentBehavior="never"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  remote: { flexDirection: "row", flexWrap: "wrap", paddingVertical: 8, paddingHorizontal: 12, marginBottom: 10, borderRadius: 10, backgroundColor: C.fill },
  remoteText: { fontSize: 13, color: C.secondary },
});
