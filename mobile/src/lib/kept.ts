import { asNew, type ComposeDraft } from "./compose";
import { readLocal, writeLocal } from "./local";

/**
 * The draft open when the pairing ended (unpaired, or Tern forgot this phone): kept on the phone, not lost with the
 * screens, and opened in the composer again once the phone is paired. On the same Tern it's the same draft; on
 * another, a new message with what was written.
 */
const FILE = "open-draft.json";

export const keepOpenDraft = (server: string, draft: ComposeDraft) => writeLocal(FILE, { server, draft });

export function takeKeptDraft(server: string): ComposeDraft | null {
  const k = readLocal<{ server: string; draft: ComposeDraft }>(FILE);
  if (!k?.draft) return null;
  writeLocal(FILE, null);
  return k.server === server ? k.draft : asNew(k.draft);
}
