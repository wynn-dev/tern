import { exportName, type ExportKind } from "./transport";

type Place = { exists: boolean; delete(): void };
/** Where an export briefly lives and how it's shared; the phone's own in ./share. */
export type ExportIO = {
  folder: () => Place & { create(options: { intermediates: boolean; idempotent: boolean }): void };
  file: (name: string) => Place & { uri: string; write(bytes: Uint8Array): Promise<void> };
  share: (uri: string) => Promise<unknown>;
  say: (text: string) => void;
  fail: (text: string) => void;
};

/** Leaves nothing of an earlier export behind: after sign-out, or one the app was closed during. */
export function clearExports(on: Pick<ExportIO, "folder">) {
  try {
    const dir = on.folder();
    if (dir.exists) dir.delete();
  } catch {}
}

let busy = false;

/**
 * An owner's export from Money on iPhone: Tern makes it for this grant only, the
 * phone keeps it just for the share sheet (Save to Files, AirDrop, Mail), then
 * deletes it, whatever was chosen.
 */
export async function shareExport(get: () => Promise<Uint8Array>, kind: ExportKind, signal: AbortSignal, on: ExportIO, active = () => true) {
  if (busy) return;
  busy = true;
  clearExports(on);
  try {
    on.say("Preparing the export…");
    const bytes = await get();
    if (signal.aborted || !active()) return;
    on.folder().create({ intermediates: true, idempotent: true });
    const file = on.file(exportName(kind));
    await file.write(bytes);
    if (signal.aborted || !active()) return;
    await on.share(file.uri);
  } catch {
    if (!signal.aborted && active()) on.fail("Tern couldn’t prepare the export. Check that you’re connected to Tern, then try again.");
  } finally {
    clearExports(on);
    busy = false;
  }
}
