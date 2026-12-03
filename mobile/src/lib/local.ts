import { File, Paths } from "expo-file-system";

/**
 * Small things kept on this phone across launches (in the app's Documents, backed up with the phone): a send held
 * for Undo, a draft open when the pairing ended. Never anything secret: the token is in the Keychain (session.ts).
 */
export function readLocal<T>(name: string): T | null {
  try {
    const f = new File(Paths.document, name);
    return f.exists ? (JSON.parse(f.textSync()) as T) : null;
  } catch {
    return null;
  }
}

/** Keep it, or (`null`) forget it. */
export function writeLocal(name: string, value: unknown) {
  try {
    const f = new File(Paths.document, name);
    if (value === null) {
      if (f.exists) f.delete();
      return;
    }
    if (!f.exists) f.create();
    f.writeSync(JSON.stringify(value));
  } catch {}
}
