import { CameraView, useCameraPermissions } from "expo-camera";
import * as Device from "expo-device";
import { GlassView, isLiquidGlassAvailable } from "expo-glass-effect";
import { haptic } from "@/lib/haptics";
import { useLocalSearchParams } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, ActivityIndicator, Alert, Image, Keyboard, KeyboardAvoidingView, Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View, type ScrollViewInstance, type TextInputInstance, type ViewInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { C } from "@/components/theme";
import { ApiError, createApi, pair } from "@/lib/api";
import { isLoopback, lastAddress, offerFor, parseOffer, serverUrl, type PairingOffer } from "@/lib/pairing";
import { useSession } from "@/lib/session";

/**
 * Pairing: scan the code Tern's Settings › Phone shows (or paste its link), and trade it for this phone's token.
 * The system Camera works too: the code is a tern:// link, which opens this screen with it.
 */
export default function Pair() {
  const { top, left, right } = useSafeAreaInsets();
  const window = useWindowDimensions();
  // the viewfinder leaves room on the folded panel for what it says back (an error) and the way in without it
  const side = Math.min(window.width - 48 - left - right, 472, Math.round(window.height * 0.42));
  const params = useLocalSearchParams<{ url?: string | string[]; code?: string }>();
  const ended = useSession((s) => s.ended);
  const save = useSession((s) => s.save);
  // paired before (unpaired here, or on the computer): its address is filled in, so pairing again takes only the code
  const last = useSession((s) => s.last);
  const again = last.length > 0;
  const [permission, requestPermission] = useCameraPermissions();
  // a simulator has no camera to scan with
  const [manual, setManual] = useState(!Device.isDevice);
  const [link, setLink] = useState(() => lastAddress(last));
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(ended);
  const scanned = useRef<string | null>(null);
  useEffect(() => {
    if (error) AccessibilityInfo.announceForAccessibility(error);
  }, [error]);
  // after a code that didn't pair, the camera stops until a tap, so the error stays readable
  const [paused, setPaused] = useState(false);

  // with the keyboard up, the fields and Pair both show above it: the folded panel has room for them, not the heading
  // too. Where they sit is measured as laid out (an error between them moves Pair down).
  const scroller = useRef<ScrollViewInstance>(null);
  const codeField = useRef<TextInputInstance>(null);
  // the keyboard comes up over Pair: the page scrolls just enough to show it, keeping the fields below the status bar
  const formRef = useRef<ViewInstance>(null);
  const pairRef = useRef<ViewInstance>(null);
  const offset = useRef(0);
  useEffect(() => {
    const sub = Keyboard.addListener("keyboardDidShow", (e) => {
      const keyboardTop = e.endCoordinates.screenY;
      formRef.current?.measureInWindow((_x, formTop) => {
        pairRef.current?.measureInWindow((_x2, pairTop, _w, pairHeight) => {
          const under = pairTop + pairHeight + 16 - keyboardTop;
          const by = Math.min(under, formTop - top - 12);
          if (by > 0) scroller.current?.scrollTo({ y: offset.current + by, animated: true });
        });
      });
    });
    return () => sub.remove();
  }, [top]);

  const go = async (offer: PairingOffer) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const name = Device.deviceName ?? Device.modelName ?? "iPhone";
      const r = await pair(offer, name);
      haptic.success();
      await save({ server: r.server, token: r.token, deviceId: r.deviceId }, offer.urls);
    } catch (e) {
      haptic.error();
      // the error shows below the fields, where the keyboard would cover it
      Keyboard.dismiss();
      setError(e instanceof Error ? e.message : String(e));
      setPaused(true);
      setBusy(false);
    }
  };

  const scanAgain = () => {
    scanned.current = null;
    setError(null);
    setPaused(false);
  };

  // opened from a tern://pair link (the system Camera, or a tap). A link with several url= params comes as a
  // fresh array on every render, so the effect keys on the link rebuilt as a string: it asks once per link.
  const urls = ([] as string[]).concat(params.url ?? []);
  const opened = urls.length && params.code ? `tern://pair?${urls.map((u) => `url=${encodeURIComponent(u)}`).join("&")}&code=${encodeURIComponent(params.code)}` : null;
  useEffect(() => {
    if (!opened) return;
    const offer = parseOffer(opened);
    if (!offer) return setError("That link isn't a Tern pairing link.");
    // kept in the field, so Pair tries it again once the computer is awake
    setLink(opened);
    // a link can come from anywhere (a web page, a message): say which server it pairs with before it does
    Alert.alert(
      "Pair with this Tern?",
      `${offer.urls.join("\n")}\n\nPair only with a Tern you run: it gets the mail you read and write in this app.`,
      [
        { text: "Cancel", style: "cancel" },
        { text: "Pair", style: "default", isPreferred: true, onPress: () => void go(offer) },
      ],
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened]);

  const submitManual = async () => {
    const offer = parseOffer(link);
    if (offer) return go(offer);
    const server = serverUrl(link);
    if (!server) return setError("Paste the pairing link from Tern's Settings › Phone, or type the server's address.");
    const typed = offerFor(link, code, last);
    if (typed) return go(typed);
    // Tern on this same device (the simulator, or a server on localhost) lets you in without pairing
    if (isLoopback(server)) {
      setBusy(true);
      try {
        const s = await createApi(() => ({ server, token: null })).session();
        if (!s.authed) throw new ApiError(401, "This Tern has a password. Pair with a code instead.");
        await save({ server, token: null, deviceId: null });
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        setBusy(false);
      }
      return;
    }
    setError("Enter the 8-letter code that Tern shows next to the QR code.");
  };

  const linkIsOffer = !!parseOffer(link);
  // what went wrong was about what was in the fields: changing them clears it, as a form in Settings does
  const edit = (set: (t: string) => void) => (t: string) => {
    set(t);
    setError(null);
  };

  const glass = isLiquidGlassAvailable();
  const Card = glass ? GlassView : View;

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: C.groupedBg }}>
      <ScrollView
        ref={scroller}
        onScroll={(e) => void (offset.current = e.nativeEvent.contentOffset.y)}
        scrollEventThrottle={64}
        contentContainerStyle={[styles.page, { paddingLeft: 24 + left, paddingRight: 24 + right }]}
        keyboardShouldPersistTaps="handled"
        contentInsetAdjustmentBehavior="automatic"
      >
        <View style={styles.hero}>
          {/* Tern's own mark, as on its icon */}
          <Image source={require("../../assets/icon.png")} style={styles.mark} accessibilityElementsHidden />
          <Text style={styles.title} accessibilityRole="header">Pair with Tern</Text>
          <Text style={styles.lede}>In Tern on the web, open Settings › Phone › Pair a phone. Check what’s included, then scan the code.</Text>
        </View>

        {!manual ? (
          <View style={[styles.scanner, { width: side }]}>
            {permission?.granted ? (
              <CameraView
                style={StyleSheet.absoluteFill}
                // the viewfinder says what it's for: without it VoiceOver passes over the screen's middle in silence
                accessible
                accessibilityLabel="Camera, looking for Tern's pairing code"
                facing="back"
                barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
                onBarcodeScanned={
                  paused || busy
                    ? undefined
                    : ({ data }) => {
                        if (scanned.current === data) return;
                        scanned.current = data;
                        const offer = parseOffer(data);
                        if (offer) {
                          haptic.select();
                          void go(offer);
                        } else {
                          setError("That QR code isn't a Tern pairing code.");
                          setPaused(true);
                        }
                      }
                }
              />
            ) : (
              <Pressable
                style={styles.allow}
                // once camera access was turned down, only iOS Settings can turn it back on
                onPress={permission?.canAskAgain === false ? () => void Linking.openSettings() : requestPermission}
                accessibilityRole="button"
              >
                <SymbolView name={permission?.canAskAgain === false ? "camera" : "qrcode.viewfinder"} size={44} tintColor={C.tint} weight="light" accessibilityElementsHidden />
                <Text style={styles.allowText}>{permission?.canAskAgain === false ? "Turn On Camera in Settings" : "Scan Pairing Code"}</Text>
                {permission?.canAskAgain === false ? <Text style={styles.allowNote}>Or enter the link below instead.</Text> : null}
              </Pressable>
            )}
            {paused && !busy && permission?.granted ? (
              <Pressable style={styles.busy} onPress={scanAgain} accessibilityRole="button" accessibilityLabel="Scan Again">
                <SymbolView name="arrow.clockwise" size={22} tintColor="white" accessibilityElementsHidden />
                <Text style={styles.busyText}>Tap to Scan Again</Text>
              </Pressable>
            ) : null}
            {busy ? (
              <View style={styles.busy}>
                <ActivityIndicator color="white" />
                <Text style={styles.busyText}>Pairing…</Text>
              </View>
            ) : null}
          </View>
        ) : (
          <View ref={formRef} collapsable={false}>
          <Card style={[styles.form, !glass && { backgroundColor: C.cell }]}>
            <TextInput
              style={styles.input}
              value={link}
              onChangeText={edit(setLink)}
              placeholder="Pairing link or server address"
              placeholderTextColor={C.tertiary}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              textContentType="URL"
              accessibilityLabel="Pairing link or server address"
              // a whole link pairs from here; an address goes on to its code, the keyboard staying up
              returnKeyType={linkIsOffer ? "go" : "next"}
              submitBehavior={linkIsOffer ? "blurAndSubmit" : "submit"}
              onSubmitEditing={() => (linkIsOffer ? void submitManual() : codeField.current?.focus())}
              // only when chosen with a tap: opening this way (a simulator), the keyboard would cover why. With the
              // last Tern's address filled in, the code is what's left to type.
              autoFocus={Device.isDevice && !(again && link)}
            />
            <View style={styles.sep} />
            <TextInput
              ref={codeField}
              style={styles.input}
              value={code}
              onChangeText={edit(setCode)}
              // beside an address (the last Tern's, filled in) the code is what's left to type
              placeholder={link.trim() && !parseOffer(link) ? "Code" : "Code (not needed with a link)"}
              placeholderTextColor={C.tertiary}
              autoCapitalize="characters"
              autoCorrect={false}
              accessibilityLabel="Pairing code"
              autoFocus={Device.isDevice && again && !!link}
              onSubmitEditing={submitManual}
              returnKeyType="go"
            />
          </Card>
          </View>
        )}

        {error ? <Text style={styles.error}>{error}</Text> : null}

        {manual ? (
          <Pressable
            style={({ pressed }) => [styles.primary, pressed && { opacity: 0.7 }, busy && { opacity: 0.5 }]}
            ref={pairRef}
            onPress={submitManual}
            disabled={busy}
            accessibilityRole="button"
            // pairing, the spinner takes the word's place: VoiceOver still says what the button is, and that it's busy
            accessibilityLabel="Pair"
            accessibilityState={{ busy, disabled: busy }}
          >
            {busy ? <ActivityIndicator color="white" /> : <Text style={styles.primaryText}>Pair</Text>}
          </Pressable>
        ) : null}
        <Pressable onPress={() => (setManual((v) => !v), scanAgain())} style={styles.link} accessibilityRole="button">
          <Text style={styles.linkText}>{manual ? "Scan a Code Instead" : again ? "Enter Code Instead" : "Enter Link or Address"}</Text>
        </Pressable>
        <Text style={styles.foot}>Your phone needs to reach the computer: the same Wi-Fi, or Tailscale on both. Tern keeps this phone's key in the Keychain.</Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 24, paddingTop: 48, gap: 16, alignItems: "stretch", maxWidth: 520, width: "100%", alignSelf: "center" },
  hero: { alignItems: "center", gap: 10, marginBottom: 8 },
  mark: { width: 64, height: 64, borderRadius: 15, borderCurve: "continuous" },
  title: { fontSize: 28, fontWeight: "700", color: C.label, letterSpacing: -0.6, textAlign: "center" },
  lede: { fontSize: 16, lineHeight: 22, color: C.secondary, textAlign: "center" },
  scanner: { aspectRatio: 1, alignSelf: "center", borderRadius: 28, overflow: "hidden", backgroundColor: C.cell, borderCurve: "continuous" },
  allow: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12 },
  allowText: { fontSize: 17, fontWeight: "500", color: C.tint },
  allowNote: { fontSize: 15, color: C.secondary, marginTop: -6, textAlign: "center" },
  busy: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: "rgba(0,0,0,0.45)", alignItems: "center", justifyContent: "center", gap: 10 },
  busyText: { color: "white", fontSize: 17, fontWeight: "600" },
  form: { borderRadius: 22, overflow: "hidden", borderCurve: "continuous" },
  input: { fontSize: 17, color: C.label, paddingHorizontal: 18, paddingVertical: 15 },
  sep: { height: StyleSheet.hairlineWidth, backgroundColor: C.separator, marginLeft: 18 },
  error: { fontSize: 15, lineHeight: 20, color: C.red, textAlign: "center" },
  primary: { backgroundColor: C.tint, borderRadius: 999, paddingVertical: 15, alignItems: "center" },
  primaryText: { color: "white", fontSize: 17, fontWeight: "600", textAlign: "center" },
  link: { alignItems: "center", paddingVertical: 12 },
  linkText: { fontSize: 17, color: C.tint, textAlign: "center" },
  foot: { fontSize: 13, lineHeight: 18, color: C.secondary, textAlign: "center", marginTop: 8 },
});
