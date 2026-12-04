import { Directory, File, Paths } from "expo-file-system";
import { SymbolView, type SFSymbol } from "expo-symbols";
// Expo Router's own context menu, as the list's rows use: UIKit's, with a preview we draw and actions we run
import { NativeLinkPreview, NativeLinkPreviewAction, NativeLinkPreviewContent } from "expo-router/build/link/preview/native";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, Dimensions, FlatList, Image, LayoutAnimation, Linking, Modal, PixelRatio, Pressable, ScrollView, Share, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { WebView } from "react-native-webview";
import { attachmentMenu, toPhotos, fetches, fitIn, keepsBeside, kindName, pageAt, placeIn, previewOf, sharing, thumbOf, fetchesUnasked, type AttachmentItem } from "@/lib/attachments";
import { attachmentKind, downloaded, fileSize, foldAttachments } from "@/lib/format";
import { useToast } from "@/lib/client";
import { haptic } from "@/lib/haptics";
import { useSheetInsets } from "@/lib/useSheetInsets";
import { drawingDocument } from "@/lib/html";
import { useSession } from "@/lib/session";
import { pagerOffset, useViewer } from "@/lib/viewer";
import type { Attachment } from "@/lib/types";
import { QuickLook } from "../../modules/tern-quicklook";
import { openLink } from "./MailBody";
import { BAR_TEXT_MAX, C } from "./theme";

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

/** A row's thumbnail, square, in points. */
const THUMB = 40;

/** One download per file at a time: a row's thumbnail and the viewer opening the same file share it. */
const once = sharing<File>();

/** Where an attachment lives in the app's cache. */
function placeOf({ account, message, a }: Target) {
  const dir = new Directory(Paths.cache, "attachments", encodeURIComponent(`${account}:${message}`), encodeURIComponent(a.id));
  return { dir, file: new File(dir, a.filename.replace(/[/\\:]/g, "-") || "attachment") };
}

/** Fetches an attachment from Tern into the app's cache (once: opening it again is instant), for Quick Look-style viewing and sharing. */
function download(target: Target, onProgress?: (written: number, total: number) => void, signal?: AbortSignal): Promise<File> {
  const { dir, file } = placeOf(target);
  if (file.exists && file.size > 0) return Promise.resolve(file);
  return once(file.uri, async () => {
    const p = useSession.getState().pairing;
    if (!p) throw new Error("This phone isn't paired with Tern.");
    const { account, message, a } = target;
    dir.create({ intermediates: true, idempotent: true });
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
  });
}

/** Is data dear right now (cellular, a hotspot, Low Data Mode)? Without the module, as on Wi-Fi. */
const dataIsDear = () => QuickLook?.dataIsDear?.() ?? false;

/**
 * For a picture nobody asked for (a row's thumbnail): rejects when the file isn't on the phone yet and is too big to
 * fetch for that while data is dear, so the row keeps its icon and the file comes when it's opened.
 */
function mayFetch(target: Target, unasked: boolean) {
  if (unasked && !placeOf(target).file.exists && !fetchesUnasked(target.a, dataIsDear())) throw new Error("Left for a tap while data is dear.");
}

/** One Quick Look thumbnail per file and size at a time: a row's and its long-press preview's. */
const drawing = sharing<string>();

/**
 * A page's Quick Look thumbnail (a PDF's or a document's first page, a video's frame), `size` points square at the
 * screen's scale: made once from the fetched file, then kept in the cache beside it. Rejects without the module, or
 * when Quick Look can't draw the file, and the row keeps its icon.
 */
async function pageThumb(target: Target, size: number, unasked = false): Promise<string> {
  const ql = QuickLook;
  if (!ql) throw new Error("This build has no Quick Look thumbnails.");
  const { account, message, a } = target;
  const dir = new Directory(Paths.cache, "thumbnails", encodeURIComponent(`${account}:${message}`));
  const file = new File(dir, `${encodeURIComponent(a.id)}-${Math.round(size)}.png`);
  if (file.exists && file.size > 0) return file.uri;
  mayFetch(target, unasked);
  return drawing(file.uri, async () => {
    const source = await download(target);
    dir.create({ intermediates: true, idempotent: true });
    return ql.thumbnail(source.uri, file.uri, Math.round(size), PixelRatio.get());
  });
}

/** One smaller copy per photo and size at a time. */
const shrinking = sharing<string>();

/**
 * A photo no larger than `size` points on its longer side at the screen's scale: a copy made once from the fetched
 * file and kept in the cache beside the thumbnails. A 12 MP photo decoded whole is 48 MB, and a mail of them filled
 * memory as its rows, its lifted preview and the viewer's pages each drew one. Without the module, or for a file
 * ImageIO can't read, it's the photo itself.
 */
async function photoAt(target: Target, size: number, unasked = false): Promise<string> {
  const ql = QuickLook;
  const px = Math.round(size * PixelRatio.get());
  const { account, message, a } = target;
  const dir = new Directory(Paths.cache, "thumbnails", encodeURIComponent(`${account}:${message}`));
  const file = new File(dir, `${encodeURIComponent(a.id)}-${px}px`);
  if (ql?.downsample && file.exists && file.size > 0) return file.uri;
  mayFetch(target, unasked);
  const source = await download(target);
  if (!ql?.downsample) return source.uri;
  return shrinking(file.uri, async () => {
    dir.create({ intermediates: true, idempotent: true });
    return ql.downsample(source.uri, file.uri, px).catch(() => source.uri);
  });
}

/** What an action on an attachment is called when it fails, in title case as an alert title: "Couldn't Share “Lobby.jpg”". */
const VERB: Record<AttachmentItem["id"], string> = { look: "Open", share: "Share", photos: "Save", save: "Save", copy: "Copy" };

/**
 * Does what an attachment's menu item says, once the file is on the phone (fetched now if it isn't): Share's sheet,
 * Files' picker, the photo library, or the picture on the clipboard. Quick Look is the viewer, which the row opens itself.
 */
async function runItem(target: Target, id: Exclude<AttachmentItem["id"], "look">) {
  try {
    const f = await download(target);
    if (id === "share") await Share.share({ url: f.uri });
    else if (id === "save") await QuickLook?.saveToFiles(f.uri);
    else if (id === "photos") {
      // it goes nowhere you can see from here: the pill says it's there
      await QuickLook?.saveToPhotos?.(f.uri, toPhotos(target.a) === "video");
      haptic.success();
      useToast.getState().show("Saved to Photos");
    } else {
      await QuickLook?.copyImage(f.uri);
      haptic.success();
    }
  } catch (e) {
    haptic.error();
    if ((e as { code?: string })?.code === "ERR_PHOTOS_DENIED")
      return Alert.alert("Tern Can't Save to Photos", "Allow it in Settings › Apps › Tern › Photos.", [
        { text: "Cancel", style: "cancel" },
        { text: "Open Settings", isPreferred: true, onPress: () => void Linking.openSettings() },
      ]);
    Alert.alert(`Couldn't ${VERB[id]} “${target.a.filename}”`, e instanceof Error ? e.message : undefined);
  }
}

/** A message's attachments, each opening in a preview you can share from (Save to Files, Open in…), as Mail's do. */
export function Attachments({ account, message, items }: { account: string; message: string; items: Attachment[] }) {
  const [all, setAll] = useState(false);
  const { shown, more } = foldAttachments(items, all);
  return (
    <View style={styles.list}>
      {shown.map((a, i) => (
        <Row key={a.id} target={{ account, message, a }} onOpen={() => useViewer.getState().open({ account, message, items, at: i })} />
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
    </View>
  );
}

/**
 * One attachment: its picture, name and size; a tap opens it, and a long press, as in Mail, lifts it with its picture
 * larger and offers Quick Look, Share, Save to Photos for a photo or video, Save to Files and, for a photo, Copy.
 * VoiceOver has the same in its actions.
 */
function Row({ target, onOpen }: { target: Target; onOpen: () => void }) {
  const { a } = target;
  const items = attachmentMenu(a, !!QuickLook, !!QuickLook?.saveToPhotos);
  const [shape, setShape] = useState<{ width: number; height: number } | null>(null);
  const [lifted, setLifted] = useState(false);
  // an item runs once the menu has gone: Share's sheet or Files' picker shown over a menu still closing doesn't show
  const chosen = useRef<AttachmentItem["id"] | null>(null);
  const pick = (id: AttachmentItem["id"]) => {
    if (id === "look") onOpen();
    else void runItem(target, id);
  };
  const row = (
    <Pressable
      onPress={onOpen}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: C.selected }]}
      accessibilityRole="button"
      accessibilityLabel={`${a.filename}, ${fileSize(a.size)}`}
      accessibilityHint="Opens a preview"
      accessibilityActions={items.filter((x) => x.id !== "look").map((x) => ({ name: x.id, label: x.title }))}
      onAccessibilityAction={(e) => pick(e.nativeEvent.actionName as AttachmentItem["id"])}
    >
      <Thumb target={target} onShape={setShape} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.name} numberOfLines={1} ellipsizeMode="middle">
          {a.filename}
        </Text>
        <Text style={styles.size}>{fileSize(a.size)}</Text>
      </View>
    </Pressable>
  );
  return (
    <NativeLinkPreview
      previewActivationPath={undefined}
      onWillPreviewOpen={() => {
        chosen.current = null;
        setLifted(true);
      }}
      onPreviewDidClose={() => {
        setLifted(false);
        const id = chosen.current;
        chosen.current = null;
        if (id) pick(id);
      }}
      // tapping the larger picture opens it, as Mail's preview does
      onPreviewTapped={onOpen}
      style={styles.contents}
      disableForceFlatten
    >
      {row}
      {/* with no picture (a zip, a file too big to fetch for one) the row itself lifts */}
      {shape ? <Lifted target={target} shape={shape} open={lifted} /> : null}
      {items.map((x) => (
        <NativeLinkPreviewAction key={x.id} identifier={`${a.id}:${x.id}`} title={x.title} icon={x.icon} onSelected={() => (chosen.current = x.id)} />
      ))}
    </NativeLinkPreview>
  );
}

/**
 * The picture at the head of an attachment's row, as Mail and Files show them: a photo's own, filling the square; a
 * page (a PDF's, a document's, a video's frame), as Quick Look draws it, standing in the square at its own shape. Any
 * other kind, a file too big to fetch for a picture, or one Quick Look can't draw, keeps its kind's icon, which shows
 * until the picture has come. `onShape` hears the picture's size once it's drawn.
 */
function Thumb({ target, onShape }: { target: Target; onShape: (s: { width: number; height: number }) => void }) {
  const kind = thumbOf(target.a);
  const [uri, setUri] = useState<string | null>(null);
  const [drawn, setDrawn] = useState<{ width: number; height: number } | null>(null);
  useEffect(() => {
    if (!kind) return;
    let live = true;
    (kind === "photo" ? photoAt(target, THUMB, true) : pageThumb(target, THUMB, true)).then(
      (u) => live && setUri(u),
      () => {},
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const page = kind === "page";
  const fit = drawn && page ? fitIn(drawn.width, drawn.height, THUMB) : null;
  return (
    <View style={[styles.icon, drawn && (page ? styles.pageBox : styles.thumbDrawn)]}>
      {uri ? (
        <Image
          source={{ uri }}
          style={[fit ? [styles.page, fit] : StyleSheet.absoluteFill, { opacity: drawn ? 1 : 0 }]}
          resizeMode="cover"
          onLoad={(e) => {
            const size = { width: e.nativeEvent.source.width, height: e.nativeEvent.source.height };
            setDrawn(size);
            onShape(size);
          }}
          accessibilityIgnoresInvertColors
        />
      ) : null}
      {drawn ? null : <SymbolView name={ICON[attachmentKind(target.a)]} size={20} tintColor={C.tint} />}
    </View>
  );
}

/**
 * The attachment larger, above its long-press menu: a photo itself, a page as Quick Look draws it at this size (the
 * row's small one stands in until it comes). Sized to the picture's shape, within the screen.
 */
function Lifted({ target, shape, open }: { target: Target; shape: { width: number; height: number }; open: boolean }) {
  const win = useWindowDimensions();
  const kind = thumbOf(target.a);
  const box = Math.min(win.width - 48, 420);
  const fit = fitIn(shape.width, shape.height, Math.min(box, win.height * 0.55));
  const [uri, setUri] = useState<string | null>(null);
  useEffect(() => {
    if (!open || uri) return;
    let live = true;
    (kind === "photo" ? photoAt(target, Math.max(fit.width, fit.height)) : pageThumb(target, Math.max(fit.width, fit.height))).then(
      (u) => live && setUri(u),
      () => {},
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  return (
    <NativeLinkPreviewContent preferredContentSize={fit}>
      <View style={styles.lifted} pointerEvents="none">
        {open ? <Small target={target} /> : null}
        {uri ? <Image source={{ uri }} style={StyleSheet.absoluteFill} resizeMode="cover" accessibilityIgnoresInvertColors /> : null}
      </View>
    </NativeLinkPreviewContent>
  );
}

/** The row's own picture, stretched, under the larger one while it comes (both are in the cache by now). */
function Small({ target }: { target: Target }) {
  const [uri, setUri] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    (thumbOf(target.a) === "photo" ? photoAt(target, THUMB, true) : pageThumb(target, THUMB, true)).then(
      (u) => live && setUri(u),
      () => {},
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return uri ? <Image source={{ uri }} style={StyleSheet.absoluteFill} resizeMode="cover" blurRadius={2} accessibilityIgnoresInvertColors /> : null;
}

/**
 * A mail's attachments, one page each, swiped through as Mail's Quick Look does: the bar names the one showing and
 * shares it. A page fetches its file when it's in view, or beside it and small, so a swipe through photos lands on one.
 */
/**
 * The viewer, from the root layout: a fold, an unfold or a turn swaps the reader that opened it for another, and it
 * stays open over both on the same attachment. Gone with the pairing.
 */
export function ViewerHost() {
  const showing = useViewer((s) => s.showing);
  useEffect(() => () => useViewer.getState().close(), []);
  return showing ? <Viewer key={`${showing.account}:${showing.message}`} {...showing} /> : null;
}

function Viewer({ account, message, items, at }: { account: string; message: string; items: Attachment[]; at: number }) {
  const [start] = useState(at);
  const [width, setWidth] = useState(0);
  const [files, setFiles] = useState<Record<string, File>>({});
  const pager = useRef<FlatList<Attachment>>(null);
  // folded, the sheet spans the screen, and its bar would run under the status strip down the side; unfolded, it's a
  // card in the middle that the strip doesn't reach, and the insets would only leave a blank band down its edge
  const { left, right } = useSheetInsets();
  const a = items[at];
  const file = files[a.id];
  const place = placeIn(at, items.length);
  const got = useCallback((id: string, f: File) => setFiles((was) => (was[id] === f ? was : { ...was, [id]: f })), []);
  const onClose = () => useViewer.getState().close();
  const settle = (x: number) => {
    const i = pageAt(x, width, items.length);
    if (i !== at) {
      useViewer.getState().go(i);
      haptic.select();
    }
  };
  // a fold or unfold changes the pages' width under the pager: it goes to the same page at the new width, rather
  // than staying at its old offset, between two
  const laidOut = useRef(0);
  useEffect(() => {
    if (!width) return;
    if (laidOut.current && laidOut.current !== width) pager.current?.scrollToOffset({ offset: pagerOffset(at, width), animated: false });
    laidOut.current = width;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [width]);

  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      {/* VoiceOver's scrub (two fingers in a Z) closes it, as it does a system sheet */}
      <View style={[styles.sheet, { paddingLeft: left, paddingRight: right }]} onAccessibilityEscape={onClose}>
        <View style={styles.bar}>
          <Pressable onPress={onClose} hitSlop={10} style={styles.barButton} accessibilityRole="button" accessibilityLabel="Done">
            <Text style={styles.done} numberOfLines={1} maxFontSizeMultiplier={BAR_TEXT_MAX}>Done</Text>
          </Pressable>
          <View style={styles.titleBox} accessible accessibilityRole="header" accessibilityLabel={place ? `${a.filename}, ${place}` : a.filename}>
            <Text style={styles.title} numberOfLines={1} ellipsizeMode="middle" maxFontSizeMultiplier={BAR_TEXT_MAX}>
              {a.filename}
            </Text>
            {place ? (
              <Text style={styles.place} maxFontSizeMultiplier={BAR_TEXT_MAX}>
                {place}
              </Text>
            ) : null}
          </View>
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
        <View style={{ flex: 1 }} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
          {width ? (
            <FlatList
              ref={pager}
              data={items}
              keyExtractor={(x) => x.id}
              horizontal
              pagingEnabled
              // one swipe, one attachment, as in Photos: a fling doesn't run on past the next
              disableIntervalMomentum
              showsHorizontalScrollIndicator={false}
              initialScrollIndex={start}
              getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
              initialNumToRender={1}
              maxToRenderPerBatch={2}
              windowSize={3}
              scrollEnabled={items.length > 1}
              onMomentumScrollEnd={(e) => settle(e.nativeEvent.contentOffset.x)}
              renderItem={({ item, index }) => (
                <View style={{ width, flex: 1 }}>
                  <Page target={{ account, message, a: item }} active={index === at} wanted={fetches(index, at, item, dataIsDear())} onFile={got} />
                </View>
              )}
            />
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

/** One attachment in the viewer: fetched when wanted, then shown as its kind allows, or offered to share. */
function Page({ target, active, wanted, onFile }: { target: Target; active: boolean; wanted: boolean; onFile: (id: string, f: File) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [progress, setProgress] = useState<{ written: number; total: number } | null>(null);
  const { a } = target;
  useEffect(() => {
    if (!wanted || file) return;
    let live = true;
    setError(null);
    setProgress(null);
    // swiping away or closing the sheet stops the download: a 150 MB video doesn't go on filling the phone and its data plan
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
      (f) => {
        if (!live) return;
        setFile(f);
        onFile(a.id, f);
      },
      (e: Error) => live && setError(e.message),
    );
    return () => {
      live = false;
      stop.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, attempt]);

  const preview = previewOf(a);
  if (file && preview === "drawing") return <Drawing file={file} />;
  if (file && preview === "photo") return <Photo target={target} fallback={file.uri} />;
  if (file && preview === "page" && (active || keepsBeside(a)))
    return (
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
    );
  return (
    <View style={styles.center}>
      {error ? (
        <>
          <SymbolView name={ICON[attachmentKind(a)]} size={44} tintColor={C.tertiary} />
          <Text style={styles.errorTitle}>Couldn't open {a.filename}</Text>
          <Text style={styles.errorText}>{error}</Text>
          <Pressable onPress={() => setAttempt((n) => n + 1)} style={({ pressed }) => [styles.retry, pressed && { opacity: 0.6 }]} accessibilityRole="button">
            <Text style={styles.retryText}>Try Again</Text>
          </Pressable>
        </>
      ) : preview === "none" ? (
        // a kind the phone can't show (a zip, an invite file): what it is, and Share to an app that opens it, as Mail offers
        <>
          <View style={styles.bigIcon}>
            <SymbolView name={ICON[attachmentKind(a)]} size={40} tintColor={C.tint} />
          </View>
          <Text style={styles.errorTitle} numberOfLines={3} ellipsizeMode="middle">
            {a.filename}
          </Text>
          <Text style={styles.errorText}>{kindName(a)} · {fileSize(a.size)}</Text>
          {file ? (
            <Pressable onPress={() => void Share.share({ url: file.uri })} style={({ pressed }) => [styles.share, pressed && { opacity: 0.7 }]} accessibilityRole="button" accessibilityHint="Opens it in another app or saves it to Files">
              <SymbolView name="square.and.arrow.up" size={17} weight="semibold" tintColor="white" />
              <Text style={styles.shareText}>Share</Text>
            </Pressable>
          ) : (
            <Downloading progress={progress} size={a.size} />
          )}
          <Text style={[styles.errorText, styles.note]}>Tern can't show this kind of file. Share it to an app that can, or save it to Files.</Text>
        </>
      ) : !file && (active || wanted) ? (
        <Downloading progress={progress} size={a.size} />
      ) : (
        <SymbolView name={ICON[attachmentKind(a)]} size={44} tintColor={C.tertiary} />
      )}
    </View>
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

/**
 * An image, fitted and centred, pinched to zoom, as Photos and Quick Look show one (a web view pins it to the top).
 * Drawn from a copy the size of the screen: the image view decodes no finer than the page anyway, zoomed or not.
 */
function Photo({ target, fallback }: { target: Target; fallback: string }) {
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [uri, setUri] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const screen = Dimensions.get("screen");
    photoAt(target, Math.max(screen.width, screen.height)).then(
      (u) => live && setUri(u),
      () => live && setUri(fallback),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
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
      {size && uri ? <Image source={{ uri }} style={size} resizeMode="contain" accessibilityIgnoresInvertColors /> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  // the rows spaced by their own margins, not a gap: a row's menu items are views in the list too, each would take one
  list: { marginTop: 8 },
  contents: { display: "contents" },
  row: { marginTop: 8, flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingVertical: 8, paddingHorizontal: 10, borderRadius: 12, backgroundColor: C.fill },
  icon: { width: THUMB, height: THUMB, borderRadius: 8, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: C.bg, borderCurve: "continuous" },
  // a drawn thumbnail's edge, so a pale photo doesn't melt into the row
  thumbDrawn: { borderWidth: StyleSheet.hairlineWidth, borderColor: C.separator },
  // a page stands on the row itself, at its own shape, as a document does in Files: its edge is the page's, not a square's
  pageBox: { backgroundColor: "transparent", overflow: "visible" },
  page: { borderRadius: 3, borderWidth: StyleSheet.hairlineWidth, borderColor: C.separator, backgroundColor: "white" },
  lifted: { flex: 1, backgroundColor: C.bg, overflow: "hidden" },
  name: { fontSize: 15, fontWeight: "500", color: C.label },
  size: { fontSize: 13, color: C.secondary, marginTop: 1 },
  more: { marginTop: 8, flexDirection: "row", alignItems: "center", gap: 12, minHeight: 52, paddingVertical: 8, paddingLeft: 10, paddingRight: 16, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: C.separator },
  moreText: { flex: 1, fontSize: 15, fontWeight: "500", color: C.tint },
  sheet: { flex: 1, backgroundColor: C.groupedBg },
  bar: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 56, paddingVertical: 4, paddingHorizontal: 16, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.separator },
  // at least 64 wide, so the title stays centred; wider for a large "Done"
  barButton: { minWidth: 64, minHeight: 44, justifyContent: "center" },
  done: { fontSize: 17, fontWeight: "600", color: C.tint },
  titleBox: { flex: 1, minWidth: 0, alignItems: "center" },
  title: { textAlign: "center", fontSize: 17, fontWeight: "600", color: C.label },
  place: { fontSize: 12, color: C.secondary, fontVariant: ["tabular-nums"], marginTop: 1 },
  bigIcon: { width: 84, height: 84, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: C.fill, borderCurve: "continuous", marginBottom: 6 },
  share: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 14, paddingHorizontal: 22, minHeight: 44, borderRadius: 999, backgroundColor: C.tint },
  shareText: { fontSize: 17, fontWeight: "600", color: "white" },
  note: { marginTop: 14, fontSize: 13, maxWidth: 300 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 10, padding: 32 },
  errorTitle: { fontSize: 17, fontWeight: "600", color: C.label, textAlign: "center", marginTop: 6 },
  errorText: { fontSize: 15, color: C.secondary, textAlign: "center" },
  downloading: { alignItems: "center", gap: 12, alignSelf: "stretch" },
  track: { width: 240, maxWidth: "100%", height: 4, borderRadius: 2, overflow: "hidden", backgroundColor: C.fill },
  progressFill: { height: 4, borderRadius: 2, backgroundColor: C.tint },
  retry: { marginTop: 8, paddingHorizontal: 18, paddingVertical: 10, borderRadius: 999, backgroundColor: C.fill },
  retryText: { fontSize: 15, fontWeight: "600", color: C.tint },
});
