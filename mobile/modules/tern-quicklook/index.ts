import { requireOptionalNativeModule } from "expo";

type TernQuickLook = {
  /** The file's Quick Look thumbnail, `size` points square at `scale`, written to `to` as a PNG; its URI. Rejects when Quick Look can't draw one. */
  thumbnail(from: string, to: string, size: number, scale: number): Promise<string>;
  /** Files' picker, to save a copy where you choose: true once saved, false if cancelled. */
  saveToFiles(file: string): Promise<boolean>;
  /**
   * The photo at no more than `maxPixels` on its longer side, written to `to`; its URI. One already that small, or an
   * animated one, is the file itself (`from`). Rejects when the file isn't a picture.
   */
  downsample(from: string, to: string, maxPixels: number): Promise<string>;
  /** Is data dear right now: cellular, a hotspot or Low Data Mode, where a thumbnail isn't worth a big file's fetch. */
  dataIsDear?(): boolean;
  /**
   * The photo or video into the photo library (add-only access, asked the first time). Rejects with code
   * ERR_PHOTOS_DENIED when that access is refused. Missing in builds from before it.
   */
  saveToPhotos?(file: string, video: boolean): Promise<void>;
  /** The picture in the file, on the clipboard. */
  copyImage(file: string): Promise<void>;
};

/**
 * Quick Look's thumbnails, Save to Files, Save to Photos and Copy (ios/TernQuickLookModule.swift), or null in a build without them:
 * then the rows keep their icons, and the menu offers Share for the rest.
 */
export const QuickLook = requireOptionalNativeModule<TernQuickLook>("TernQuickLook");
