import { useEffect, useRef, useState } from "react";
import * as WebBrowser from "expo-web-browser";
import { ActivityIndicator, Alert, Keyboard, StyleSheet, useWindowDimensions, View } from "react-native";
import { KeyboardController } from "react-native-keyboard-controller";
import { WebView } from "react-native-webview";
import { C } from "@/components/theme";
import type { createFind } from "./find";
import { shareExport } from "./export";
import { exportIO } from "./share";
import { deliver, localDocument, ownerMessage, requestSequence, wrapper, type Scheme } from "./frame";
import type { Role } from "./operation";
import { hostChannel, type Place, type Where } from "./sections";

type Props = {
  find: ReturnType<typeof createFind>;
  context: string;
  role: Role;
  /** A ledger client's code in `tern money list`, for Money's owner instructions. */
  code?: string;
  open?: number;
  onBack: (handler: (() => void) | null) => void;
  onFind: () => void;
  /** Tern's resolved theme: Money opens in it and follows it. */
  scheme: Scheme;
  /**
   * Where Money is, and how to go to another of its places, once Money says (an older Money never does, and keeps
   * its own navigation); null again when it closes.
   */
  onSections: (sections: (Where & { go: (to: Place) => void }) | null) => void;
};

// An owner's import can carry a large file; a ledger client's edits stay small.
const largest = { ledger: 65536, owner: 33 * 1024 * 1024 };

/** Asks before leaving for a bank's or broker's page, which opens over Tern; Money waits for the answer. */
function leaveFor(url: URL) {
  Alert.alert(`Continue to ${url.hostname}?`, "Your bank or broker opens over Tern. When it’s done, close it to come back to Money.", [
    { text: "Cancel", style: "cancel" },
    { text: "Continue", isPreferred: true, onPress: () => void WebBrowser.openBrowserAsync(url.href, { presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET }) },
  ]);
}

export function Surface({ find, context, role, code, open, onBack, onFind, scheme, onSections }: Props) {
  const web = useRef<WebView<{}>>(null);
  const { width } = useWindowDimensions();
  const previousWidth = useRef(width);
  useEffect(() => {
    if (previousWidth.current !== width) void KeyboardController.dismiss();
    previousWidth.current = width;
    // a fold with no keyboard up still resizes Money: it measures again, from the whole page
    if (!Keyboard.isVisible()) web.current?.injectJavaScript(deliver({ type: "viewport", keyboard: false }));
  }, [width]);
  // Money's page measures what the keyboard leaves of it as the keyboard moves, and a fold that dismisses it mid-way
  // can leave it measuring the keyboard still there; Tern knows, and says so once it has settled
  useEffect(() => {
    const tell = (keyboard: boolean) => () => web.current?.injectJavaScript(deliver({ type: "viewport", keyboard }));
    const shown = Keyboard.addListener("keyboardDidShow", tell(true));
    const hidden = Keyboard.addListener("keyboardDidHide", tell(false));
    return () => { shown.remove(); hidden.remove(); };
  }, []);
  const [source, setSource] = useState<{ html: string }>();
  const [ready, setReady] = useState(false);
  const listener = useRef<((raw: string) => void) | null>(null);
  const fail = useRef<(() => void) | null>(null);
  // the theme Money opens in, and a way to tell it of a change once it has said it can take one (`section`)
  const theme = useRef(scheme);
  theme.current = scheme;
  const retheme = useRef<((value: Scheme) => void) | null>(null);
  useEffect(() => retheme.current?.(scheme), [scheme]);
  useEffect(() => {
    const ctl = new AbortController();
    const { signal } = ctl;
    let resume: (() => void) | undefined;
    let held: Promise<void> | undefined;
    const active = async () => {
      if (find.store.getState().suspended) await (held ??= new Promise<void>(resolve => { resume = resolve; }));
      return !signal.aborted && !find.store.getState().suspended;
    };
    const send = (message: object) => { if (!signal.aborted) web.current?.injectJavaScript(deliver(message)); };
    const close = () => {
      if (signal.aborted) return;
      clearTimeout(timer);
      send({ type: "close" });
      ctl.abort();
      resume?.();
      onBack(null);
      onSections(null);
      retheme.current = null;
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
      if (screen.kind !== "money" || screen.id !== open || access?.state !== "linked" || access.context !== context || access.role !== role) close();
      else if (suspended !== previous.suspended) {
        send({ type: "suspend", value: !!suspended });
        if (!suspended) {
          resume?.();
          held = undefined;
          resume = undefined;
        }
      }
    });
    let tag: string | undefined;
    let connected = false;
    let host: ReturnType<typeof hostChannel> | undefined;
    const acceptId = requestSequence();
    let pending = 0;
    listener.current = async raw => {
      if (signal.aborted || raw.length > largest[role]) return;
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
        const owner = ownerMessage(data, role);
        if (owner?.type === "external") return leaveFor(owner.url);
        if (owner?.type === "export") return void shareExport(() => find.api.export(context, owner.kind, signal), owner.kind, signal, exportIO);
        switch (data?.type) {
          case "navigation":
            find.editor(data);
            onBack(data.canGoBack === true ? () => send({ type: "back" }) : null);
            {
              const where = host?.navigated(data, theme.current);
              if (!host || !where) break;
              retheme.current = host.theme;
              onSections({ ...where, go: host.go });
            }
            break;
          case "find": onFind(); break;
          case "error": error(); break;
          case "request": {
            const id = data.id;
            if (!acceptId(id) || pending >= 32) return error();
            pending++;
            try {
              if (!await active()) return;
              const result = await find.api.operation(context, data, signal);
              if (await active()) send({ type: "response", id, ...result });
            } finally { pending--; }
            break;
          }
        }
      } catch { error(); }
    };
    void find.api.app(context, signal).then(html => {
      if (signal.aborted) return;
      host = hostChannel(send, theme.current);
      setSource({ html: wrapper(html, open, role, code, host.scheme) });
    }).catch(error);
    return () => { unwatch(); close(); };
  }, [find, context, role, code, open, onBack, onFind, onSections]);
  return (
    <View style={styles.root}>
      {source ? <WebView ref={web} source={source} incognito sharedCookiesEnabled={false} cacheEnabled={false}
        webviewDebuggingEnabled={false} allowsLinkPreview={false} allowsBackForwardNavigationGestures={false}
        javaScriptCanOpenWindowsAutomatically={false} onOpenWindow={() => {}} onFileDownload={() => {}}
        originWhitelist={["*"]} onShouldStartLoadWithRequest={r => localDocument(r.url)}
        onMessage={e => listener.current?.(e.nativeEvent.data)} onContentProcessDidTerminate={() => fail.current?.()}
        onError={() => fail.current?.()} onHttpError={() => fail.current?.()} renderError={() => <View />}
        automaticallyAdjustContentInsets={false} contentInsetAdjustmentBehavior="never" style={styles.web} /> : null}
      {!ready ? <ActivityIndicator style={StyleSheet.absoluteFill} accessibilityLabel="Opening Money" /> : null}
    </View>
  );
}
// the WebView's own ground is the screen's, so nothing white shows through in dark before Money paints
const styles = StyleSheet.create({ root: { flex: 1 }, web: { flex: 1, backgroundColor: C.bg } });
