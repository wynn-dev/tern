import { Directory, File, Paths } from "expo-file-system";
import { SymbolView, type SFSymbol } from "expo-symbols";
import { useEffect, useState } from "react";
import { ActivityIndicator, Image, LayoutAnimation, Modal, Pressable, ScrollView, Share, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";
import { attachmentKind, downloaded, fileSize, foldAttachments, isSvg } from "@/lib/format";
import { drawingDocument } from "@/lib/html";
import { useSession } from "@/lib/session";
import type { Attachment } from "@/lib/types";
import { openLink } from "./MailBody";
import { C } from "./theme";

const ICON: Record<ReturnType<typeof attachmentKind>, SFSymbol> = {
  image: "photo",
  pdf: "doc.richtext",
  spreadsheet: "tablecells",
  presentation: "rectangle.on.rectangle",
  document: "doc.text",
  archive: "doc.zipper",
  calendar: "calendar",
  audio: "waveform",
  video: "film",
  file: "doc",
};

type Target = { account: string; message: string; a: Attachment };

/** Fetches an attachment from Tern into the app's cache (once: opening it again is instant), for Quick Look-style viewing and sharing. */
async function download({ account, message, a }: Target, onProgress?: (written: number, total: number) => void, signal?: AbortSignal): Promise<File> {
  const p = useSession.getState().pairing;
  if (!p) throw new Error("This phone isn't paired with Tern.");
  const dir = new Directory(Paths.cache, "attachments", encodeURIComponent(`${account}:${message}`), encodeURIComponent(a.id));
  dir.create({ intermediates: true, idempotent: true });
  const file = new File(dir, a.filename.replace(/[/\\:]/g, "-") || "attachment");
  if (file.exists && file.size > 0) return file;
  const url = `${p.server}/api/attachments/${encodeURIComponent(account)}/${encodeURIComponent(message)}/${encodeURIComponent(a.id)}?name=${encodeURIComponent(a.filename)}&type=${encodeURIComponent(a.mimeType)}`;
  try {
    return await File.downloadFileAsync(url, file, {
      headers: p.token ? { Authorization: `Bearer ${p.token}` } : {},
      idempotent: true,
      onProgress: onProgress && ((d) => onProgress(d.bytesWritten, d.totalBytes)),
      signal,
    });
  } catch (e) {
    if (signal?.aborted) throw e;
    const msg = e instanceof Error ? e.message : "";
    throw new Error(/status \d/.test(msg) ? "Tern couldn't get this attachment from the mail server." : "Can't reach Tern. Check that it's running and that you're on its network.");
  }
}

/** A message's attachments, each opening in a preview you can share from (Save to Files, Open in…), as Mail's do. */
export function Attachments({ account, message, items }: { account: string; message: string; items: Attachment[] }) {
  const [open, setOpen] = useState<Attachment | null>(null);
  const [all, setAll] = useState(false);
  const { shown, more } = foldAttachments(items, all);
  return (
    <View style={styles.list}>
      {shown.map((a) => (
        <Pressable
          key={a.id}
          onPress={() => setOpen(a)}
          style={({ pressed }) => [styles.row, pressed && { backgroundColor: C.selected }]}
          accessibilityRole="button"
          accessibilityLabel={`${a.filename}, ${fileSize(a.size)}`}
          accessibilityHint="Opens a preview"
        >
          <View style={styles.icon}>
            <SymbolView name={ICON[attachmentKind(a)]} size={20} tintColor={C.tint} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.name} numberOfLines={1} ellipsizeMode="middle">
              {a.filename}
            </Text>
            <Text style={styles.size}>{fileSize(a.size)}</Text>
          </View>
        </Pressable>
      ))}
      {more ? (
        <Pressable
          onPress={() => {
            LayoutAnimation.configureNext(LayoutAnimation.create(220, LayoutAnimation.Types.easeInEaseOut, LayoutAnimation.Properties.opacity));
            setAll(true);
          }}
          style={({ pressed }) => [styles.more, pressed && { backgroundColor: C.selected }]}
          accessibilityRole="button"
          accessibilityLabel={`${more.count} more attachments, ${fileSize(more.size)}`}
          accessibilityHint="Shows them all"
        >
          <View style={styles.icon}>
            <SymbolView name="paperclip" size={18} tintColor={C.tint} />
          </View>
          <Text style={styles.moreText} numberOfLines={2}>
            {more.count} More
            <Text style={styles.size}> · {fileSize(more.size)}</Text>
          </Text>
          <SymbolView name="chevron.down" size={13} weight="semibold" tintColor={C.secondary} />
        </Pressable>
      ) : null}
      {open ? <Viewer target={{ account, message, a: open }} onClose={() => setOpen(null)} /> : null}
    </View>
  );
}

function Viewer({ target, onClose }: { target: Target; onClose: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [progress, setProgress] = useState<{ written: number; total: number } | null>(null);
  // the sheet spans the screen: on the folded Duo its bar would run under the status strip down the side
  const { left, right } = useSafeAreaInsets();
  useEffect(() => {
    let live = true;
    setError(null);
    setProgress(null);
    // closing the sheet stops the download: a 150 MB video doesn't go on filling the phone and its data plan
    const stop = new AbortController();
    let last = 0;
    download(
      target,
      (written, total) => {
        // a redraw for every few hundred KB is plenty
        if (!live || written - last < 256 * 1024) return;
        last = written;
        setProgress({ written, total });
      },
      stop.signal,
    ).then(
      (f) => live && setFile(f),
      (e: Error) => live && setError(e.message),
    );
    return () => {
      live = false;
      stop.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={[styles.sheet, { paddingLeft: left, paddingRight: right }]}>
        <View style={styles.bar}>
          <Pressable onPress={onClose} hitSlop={10} style={styles.barButton} accessibilityRole="button" accessibilityLabel="Done">
            <Text style={styles.done}>Done</Text>
          </Pressable>
          <Text style={styles.title} numberOfLines={1} ellipsizeMode="middle" accessibilityRole="header">
            {target.a.filename}
          </Text>
          <Pressable
            onPress={() => file && void Share.share({ url: file.uri })}
            disabled={!file}
            hitSlop={10}
            style={[styles.barButton, { alignItems: "flex-end", opacity: file ? 1 : 0.3 }]}
            accessibilityRole="button"
            accessibilityLabel="Share"
          >
            <SymbolView name="square.and.arrow.up" size={20} tintColor={C.tint} />
          </Pressable>
        </View>
        {file && isSvg(target.a) ? (
          <Drawing file={file} />
        ) : file && attachmentKind(target.a) === "image" ? (
          <Photo uri={file.uri} />
        ) : file ? (
          <WebView
            source={{ uri: file.uri }}
            allowingReadAccessToURL={file.parentDirectory.uri}
            originWhitelist={["file://*"]}
            // a mailed HTML file is only looked at, never run
            javaScriptEnabled={false}
            style={{ flex: 1, backgroundColor: C.groupedBg }}
            onShouldStartLoadWithRequest={(r) => {
              if (r.url.startsWith("file:")) return true;
              openLink(r.url);
              return false;
            }}
            startInLoadingState
            renderLoading={() => <ActivityIndicator style={StyleSheet.absoluteFill} />}
          />
        ) : (
          <View style={styles.center}>
            {error ? (
              <>
                <SymbolView name={ICON[attachmentKind(target.a)]} size={44} tintColor={C.tertiary} />
                <Text style={styles.errorTitle}>Couldn't open {target.a.filename}</Text>
                <Text style={styles.errorText}>{error}</Text>
                <Pressable onPress={() => setAttempt((n) => n + 1)} style={({ pressed }) => [styles.retry, pressed && { opacity: 0.6 }]} accessibilityRole="button">
                  <Text style={styles.retryText}>Try Again</Text>
                </Pressable>
              </>
            ) : (
              <Downloading progress={progress} size={target.a.size} />
            )}
          </View>
        )}
      </View>
    </Modal>
  );
}

/**
 * A download under way: a spinner until it's clear it will take a while, then a bar and how much has come, as
 * Files shows one. A small file never shows the bar, only the spinner, for a blink.
 */
function Downloading({ progress, size }: { progress: { written: number; total: number } | null; size: number }) {
  const p = progress && downloaded(progress.written, progress.total, size);
  return (
    <View style={styles.downloading} accessible accessibilityRole="progressbar" accessibilityLabel="Downloading" accessibilityValue={p?.share != null ? { min: 0, max: 100, now: Math.round(p.share * 100) } : { text: p?.text ?? fileSize(size) }}>
      {p?.share != null ? (
        <View style={styles.track}>
          <View style={[styles.progressFill, { width: `${Math.max(p.share * 100, 2)}%` }]} />
        </View>
      ) : (
        <ActivityIndicator />
      )}
      <Text style={styles.errorText}>{p ? p.text : `Downloading ${fileSize(size)}…`}</Text>
    </View>
  );
}

/** An SVG, fitted and centred like a photo: the image view can't draw one, and a web view given the file pins it small to the top. */
function Drawing({ file }: { file: File }) {
  const [html, setHtml] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    file.base64().then(
      (b) => live && setHtml(drawingDocument(b)),
      () => live && setHtml(drawingDocument("")),
    );
    return () => {
      live = false;
    };
  }, [file]);
  if (!html) return <ActivityIndicator style={{ flex: 1 }} />;
  return (
    <WebView
      source={{ html }}
      originWhitelist={["about:*", "data:*"]}
      style={{ flex: 1, backgroundColor: "transparent" }}
      opaque={false}
      bounces={false}
      onShouldStartLoadWithRequest={(r) => r.url.startsWith("about:") || r.url.startsWith("data:")}
      accessibilityLabel={file.name}
    />
  );
}

/** An image, fitted and centred, pinched to zoom, as Photos and Quick Look show one (a web view pins it to the top). */
function Photo({ uri }: { uri: string }) {
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  return (
    <ScrollView
      style={{ flex: 1 }}
      contentContainerStyle={{ flexGrow: 1 }}
      onLayout={(e) => setSize({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}
      maximumZoomScale={5}
      minimumZoomScale={1}
      bouncesZoom
      centerContent
      showsHorizontalScrollIndicator={false}
      showsVerticalScrollIndicator={false}
    >
      {size ? (
        <Image source={{ uri }} style={size} resizeMode="contain" accessibilityIgnoresInvertColors />
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  list: { marginTop: 16, gap: 8 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingVertical: 8, paddingHorizontal: 10, borderRadius: 12, backgroundColor: C.fill },
  icon: { width: 36, height: 36, borderRadius: 8, alignItems: "center", justifyContent: "center", backgroundColor: C.bg },
  name: { fontSize: 15, fontWeight: "500", color: C.label },
  size: { fontSize: 13, color: C.secondary, marginTop: 1 },
  more: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 52, paddingVertical: 8, paddingLeft: 10, paddingRight: 16, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: C.separator },
  moreText: { flex: 1, fontSize: 15, fontWeight: "500", color: C.tint },
  sheet: { flex: 1, backgroundColor: C.groupedBg },
  bar: { flexDirection: "row", alignItems: "center", gap: 8, height: 56, paddingHorizontal: 16, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.separator },
  barButton: { width: 64, height: 44, justifyContent: "center" },
  done: { fontSize: 17, fontWeight: "600", color: C.tint },
  title: { flex: 1, textAlign: "center", fontSize: 17, fontWeight: "600", color: C.label },
  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 10, padding: 32 },
  errorTitle: { fontSize: 17, fontWeight: "600", color: C.label, textAlign: "center", marginTop: 6 },
  errorText: { fontSize: 15, color: C.secondary, textAlign: "center" },
  downloading: { alignItems: "center", gap: 12, alignSelf: "stretch" },
  track: { width: 240, maxWidth: "100%", height: 4, borderRadius: 2, overflow: "hidden", backgroundColor: C.fill },
  progressFill: { height: 4, borderRadius: 2, backgroundColor: C.tint },
  retry: { marginTop: 8, paddingHorizontal: 18, paddingVertical: 10, borderRadius: 999, backgroundColor: C.fill },
  retryText: { fontSize: 15, fontWeight: "600", color: C.tint },
});
