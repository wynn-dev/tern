import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, useWindowDimensions, View } from "react-native";
import { KeyboardController } from "react-native-keyboard-controller";
import { WebView } from "react-native-webview";
import type { createFind } from "./find";
import { deliver, localDocument, requestSequence, wrapper } from "./frame";

type Props = {
  find: ReturnType<typeof createFind>;
  context: string;
  open?: number;
  onBack: (handler: (() => void) | null) => void;
  onFind: () => void;
};

export function Surface({ find, context, open, onBack, onFind }: Props) {
  const web = useRef<WebView<{}>>(null);
  const { width } = useWindowDimensions();
  const previousWidth = useRef(width);
  useEffect(() => {
    if (previousWidth.current !== width) void KeyboardController.dismiss();
    previousWidth.current = width;
  }, [width]);
  const [source, setSource] = useState<{ html: string }>();
  const [ready, setReady] = useState(false);
  const listener = useRef<((raw: string) => void) | null>(null);
  const fail = useRef<(() => void) | null>(null);
  useEffect(() => {
    const ctl = new AbortController();
    const { signal } = ctl;
    const send = (message: object) => { if (!signal.aborted) web.current?.injectJavaScript(deliver(message)); };
    const close = () => {
      if (signal.aborted) return;
      clearTimeout(timer);
      send({ type: "close" });
      ctl.abort();
      onBack(null);
      listener.current = null;
      fail.current = null;
    };
    const error = () => {
      if (signal.aborted) return;
      close();
      find.unavailable();
    };
    const timer = setTimeout(error, 15000);
    fail.current = error;
    const unwatch = find.store.subscribe(({ screen, access, suspended }, previous) => {
      if (screen.kind !== "money" || screen.id !== open || access?.state !== "linked" || access.context !== context) close();
      else if (suspended !== previous.suspended) send({ type: "suspend", value: !!suspended });
    });
    let tag: string | undefined;
    let connected = false;
    const acceptId = requestSequence();
    listener.current = async raw => {
      if (signal.aborted || raw.length > 65536) return;
      try {
        const envelope = JSON.parse(raw);
        const data = envelope?.data;
        if (!tag && data?.type === "wrapper" && typeof envelope.tag === "string") { tag = envelope.tag; return; }
        if (!tag || envelope?.tag !== tag) return;
        if (!connected && data?.type === "ready") {
          connected = true;
          clearTimeout(timer);
          if (find.store.getState().suspended) send({ type: "suspend", value: true });
          setReady(true);
          return;
        }
        if (!connected) return;
        switch (data?.type) {
          case "navigation":
            find.editor(data);
            onBack(data.canGoBack === true ? () => send({ type: "back" }) : null);
            break;
          case "find": onFind(); break;
          case "error": error(); break;
          case "request": {
            const id = data.id;
            if (!acceptId(id)) return error();
            const result = await find.api.operation(context, data, signal);
            send({ type: "response", id, ...result });
            break;
          }
        }
      } catch { error(); }
    };
    void find.api.app(context, signal).then(html => {
      if (!signal.aborted) setSource({ html: wrapper(html, open) });
    }).catch(error);
    return () => { unwatch(); close(); };
  }, [find, context, open, onBack, onFind]);
  return (
    <View style={styles.root}>
      {source ? <WebView ref={web} source={source} incognito sharedCookiesEnabled={false} cacheEnabled={false}
        webviewDebuggingEnabled={false} allowsLinkPreview={false} allowsBackForwardNavigationGestures={false}
        javaScriptCanOpenWindowsAutomatically={false} onOpenWindow={() => {}} onFileDownload={() => {}}
        originWhitelist={["*"]} onShouldStartLoadWithRequest={r => localDocument(r.url)}
        onMessage={e => listener.current?.(e.nativeEvent.data)} onContentProcessDidTerminate={() => fail.current?.()}
        onError={() => fail.current?.()} onHttpError={() => fail.current?.()} renderError={() => <View />}
        automaticallyAdjustContentInsets={false} contentInsetAdjustmentBehavior="never" style={styles.root} /> : null}
      {!ready ? <ActivityIndicator style={StyleSheet.absoluteFill} accessibilityLabel="Opening Money" /> : null}
    </View>
  );
}
const styles = StyleSheet.create({ root: { flex: 1 } });
