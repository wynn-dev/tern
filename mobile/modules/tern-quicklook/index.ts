import { requireOptionalNativeModule } from "expo";

type TernQuickLook = {
  /** The file's Quick Look thumbnail, `size` points square at `scale`, written to `to` as a PNG; its URI. Rejects when Quick Look can't draw one. */
  thumbnail(from: string, to: string, size: number, scale: number): Promise<string>;
  /** Files' picker, to save a copy where you choose: true once saved, false if cancelled. */
  saveToFiles(file: string): Promise<boolean>;
  /** The picture in the file, on the clipboard. */
  copyImage(file: string): Promise<void>;
};

/**
 * Quick Look's thumbnails, Save to Files and Copy (ios/TernQuickLookModule.swift), or null in a build without them:
 * then the rows keep their icons, and the menu offers Share for the rest.
 */
export const QuickLook = requireOptionalNativeModule<TernQuickLook>("TernQuickLook");
