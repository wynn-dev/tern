import ExpoModulesCore
import ImageIO
import Network
import Photos
import QuickLookThumbnailing
import UIKit
import UniformTypeIdentifiers

/**
 * What iOS's own Quick Look gives Tern's attachments: a PDF's or a document's first page as a row's thumbnail (as
 * Mail and Files draw them), Save to Files and Save to Photos without going through Share, and Copy for a photo.
 */
public class TernQuickLookModule: Module {
  /** The Save to Files picker's delegate, kept while the picker shows (UIKit holds it weakly). */
  private var saving: Saver?
  /** Photos are made smaller one at a time: eight rows of 12 MP photos decoding at once was the viewer's memory peak. */
  private let shrinking = DispatchQueue(label: "tern.quicklook.downsample", qos: .userInitiated)
  /** The phone's way to the network, read when a row decides whether its thumbnail is worth fetching. */
  private let path = NWPathMonitor()

  public func definition() -> ModuleDefinition {
    Name("TernQuickLook")

    OnCreate { self.path.start(queue: DispatchQueue(label: "tern.quicklook.path", qos: .utility)) }
    OnDestroy { self.path.cancel() }

    // Is data dear right now: cellular or a hotspot (expensive), or Low Data Mode (constrained)? As Mail does,
    // a thumbnail then isn't worth fetching a big file for.
    Function("dataIsDear") { () -> Bool in
      let now = self.path.currentPath
      return now.isExpensive || now.isConstrained
    }

    // The file's thumbnail, `size` points square at `scale`, written as a PNG to `to`. Only its content, never a
    // generic icon: when Quick Look can't draw one it rejects, and the row keeps Tern's own icon.
    AsyncFunction("thumbnail") { (from: URL, to: URL, size: Double, scale: Double, promise: Promise) in
      let request = QLThumbnailGenerator.Request(
        fileAt: from, size: CGSize(width: size, height: size), scale: CGFloat(scale), representationTypes: .thumbnail)
      QLThumbnailGenerator.shared.generateBestRepresentation(for: request) { rep, error in
        guard let rep, rep.type == .thumbnail, let data = rep.uiImage.pngData() else {
          promise.reject("ERR_NO_THUMBNAIL", error?.localizedDescription ?? "Quick Look has no thumbnail for this file")
          return
        }
        do {
          try data.write(to: to, options: .atomic)
          promise.resolve(to.absoluteString)
        } catch {
          promise.reject("ERR_NO_THUMBNAIL", error.localizedDescription)
        }
      }
    }

    // Files' own picker, to save a copy of the file where you choose. True once saved, false if cancelled.
    AsyncFunction("saveToFiles") { (file: URL, promise: Promise) in
      guard let top = self.appContext?.utilities?.currentViewController() else {
        promise.reject("ERR_NO_SCREEN", "Nothing to show Files over")
        return
      }
      let picker = UIDocumentPickerViewController(forExporting: [file], asCopy: true)
      let saver = Saver { saved in
        promise.resolve(saved)
        self.saving = nil
      }
      self.saving = saver
      picker.delegate = saver
      top.present(picker, animated: true)
    }.runOnQueue(.main)

    // The photo no larger than `maxPixels` on its longer side, written to `to` (a JPEG, or a PNG when it has
    // transparency): ImageIO decodes it straight to that size, so a 12 MP photo never sits whole in memory, and the
    // image view is handed a picture the size of the screen rather than four times it. A photo already that small, or
    // an animated one, is its own file.
    AsyncFunction("downsample") { (from: URL, to: URL, maxPixels: Double) -> String in
      guard let source = CGImageSourceCreateWithURL(from as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary),
        let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]
      else { throw NotAnImage() }
      let width = props[kCGImagePropertyPixelWidth] as? Double ?? 0
      let height = props[kCGImagePropertyPixelHeight] as? Double ?? 0
      if max(width, height) <= maxPixels || CGImageSourceGetCount(source) > 1 { return from.absoluteString }
      let options: [CFString: Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceShouldCacheImmediately: true,
        kCGImageSourceThumbnailMaxPixelSize: maxPixels,
      ]
      guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { throw NotAnImage() }
      let alpha = ![.none, .noneSkipFirst, .noneSkipLast].contains(image.alphaInfo)
      let type = (alpha ? UTType.png : UTType.jpeg).identifier as CFString
      guard let out = CGImageDestinationCreateWithURL(to as CFURL, type, 1, nil) else { throw NotAnImage() }
      CGImageDestinationAddImage(out, image, [kCGImageDestinationLossyCompressionQuality: 0.9] as CFDictionary)
      guard CGImageDestinationFinalize(out) else { throw NotAnImage() }
      return to.absoluteString
    }.runOnQueue(shrinking)

    // The photo or video into the photo library, as Mail's Save Image does. Only adding is asked for (iOS asks the
    // first time); refused, it rejects with ERR_PHOTOS_DENIED so the app can point to Settings.
    AsyncFunction("saveToPhotos") { (file: URL, video: Bool, promise: Promise) in
      PHPhotoLibrary.requestAuthorization(for: .addOnly) { status in
        guard status == .authorized || status == .limited else {
          promise.reject("ERR_PHOTOS_DENIED", "Tern isn't allowed to add to your photos.")
          return
        }
        PHPhotoLibrary.shared().performChanges({
          PHAssetCreationRequest.forAsset().addResource(with: video ? .video : .photo, fileURL: file, options: nil)
        }) { saved, error in
          if saved { promise.resolve(nil) }
          else { promise.reject("ERR_PHOTOS", error?.localizedDescription ?? "Photos couldn't take this file.") }
        }
      }
    }

    // The photo on the clipboard, to paste into Messages, Notes or another mail.
    AsyncFunction("copyImage") { (file: URL) in
      guard let image = UIImage(contentsOfFile: file.path) else {
        throw NotAnImage()
      }
      UIPasteboard.general.image = image
    }
  }
}

private final class Saver: NSObject, UIDocumentPickerDelegate {
  let done: (Bool) -> Void
  init(done: @escaping (Bool) -> Void) { self.done = done }
  func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) { done(true) }
  func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) { done(false) }
}

private final class NotAnImage: Exception {
  override var reason: String { "This file isn't a picture" }
}
