import { File, UploadType } from "expo-file-system";
import * as ImagePicker from "expo-image-picker";
import { ApiError, UNREACHABLE } from "./api";
import { photoName, type DraftFile } from "./compose";
import { useSession } from "./session";

/** A file picked to attach, before Tern has it. */
export type Picked = { key: string; uri: string; filename: string; size: number; mimeType: string; image: boolean };

let n = 0;
const key = () => `local-${Date.now()}-${++n}`;

/**
 * Photos and videos from the library, as Mail attaches them: through the system's picker (no access to the whole
 * library asked for), HEIC turned into JPEG so anyone can open them, and photos sized as Mail's "Large".
 */
export async function pickPhotos(): Promise<Picked[]> {
  const r = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images", "videos"],
    allowsMultipleSelection: true,
    selectionLimit: 10,
    orderedSelection: true,
    quality: 0.8,
    preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
  });
  if (r.canceled) return [];
  return r.assets.map((a, i) => {
    const mimeType = a.mimeType ?? (a.type === "video" ? "video/quicktime" : "image/jpeg");
    const size = a.fileSize ?? new File(a.uri).size ?? 0;
    return { key: key(), uri: a.uri, filename: photoName(a.fileName, mimeType, i + 1), size, mimeType, image: a.type !== "video" };
  });
}

/** The camera can't be used: access was turned off for Tern (in Settings › Apps › Tern), or never given. */
export class NoCamera extends Error {
  constructor() {
    super("Tern isn't allowed to use the camera.");
  }
}

/**
 * A photo taken now, as Mail's camera button takes one: a photo only (Tern asks for no microphone), as a JPEG at the
 * size the library's photos go. `n` names it ("Photo 2.jpg") after the photos already in the message.
 */
export async function takePhoto(n: number): Promise<Picked[]> {
  const asked = await ImagePicker.requestCameraPermissionsAsync();
  if (!asked.granted) throw new NoCamera();
  const r = await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 0.8 });
  if (r.canceled) return [];
  return r.assets.map((a) => {
    const mimeType = a.mimeType ?? "image/jpeg";
    const size = a.fileSize ?? new File(a.uri).size ?? 0;
    return { key: key(), uri: a.uri, filename: photoName(null, mimeType, n), size, mimeType, image: true };
  });
}

/** Any file, from Files (iCloud Drive, On My iPhone, a file provider). */
export async function pickFiles(): Promise<Picked[]> {
  const r = await File.pickFileAsync({ multipleFiles: true });
  if (r.canceled) return [];
  return r.result.map((f) => {
    const mimeType = f.type || "application/octet-stream";
    return { key: key(), uri: f.uri, filename: f.name, size: f.size ?? 0, mimeType, image: mimeType.startsWith("image/") };
  });
}

/** Hand a picked file to Tern (POST /api/uploads, as the web composer does), telling `progress` (0 to 1) as it goes. */
export async function upload(p: Picked, progress: (f: number) => void, signal: AbortSignal): Promise<DraftFile> {
  const pairing = useSession.getState().pairing;
  if (!pairing) throw new ApiError(0, "This iPhone isn't paired with Tern.");
  let res;
  try {
    res = await new File(p.uri).upload(`${pairing.server}/api/uploads?name=${encodeURIComponent(p.filename)}`, {
      httpMethod: "POST",
      uploadType: UploadType.BINARY_CONTENT,
      mimeType: p.mimeType,
      headers: { "x-tern": "1", "content-type": p.mimeType, ...(pairing.token ? { authorization: `Bearer ${pairing.token}` } : {}) },
      onProgress: (d) => d.totalBytes > 0 && progress(d.bytesSent / d.totalBytes),
      sessionType: "foreground",
      signal,
    });
  } catch (e) {
    if (signal.aborted) throw new ApiError(0, "Cancelled");
    throw new ApiError(0, e instanceof Error && /read|exist/i.test(e.message) ? `Couldn't read ${p.filename}.` : UNREACHABLE);
  }
  let json: { error?: string; id?: string; filename?: string; mimeType?: string; size?: number } = {};
  try {
    json = JSON.parse(res.body);
  } catch {}
  if (res.status < 200 || res.status >= 300 || !json.id) throw new ApiError(res.status, json.error ?? `Couldn't attach ${p.filename}.`);
  return { key: json.id, kind: "upload", upload: json.id, filename: json.filename ?? p.filename, size: json.size ?? p.size, mimeType: json.mimeType ?? p.mimeType };
}
