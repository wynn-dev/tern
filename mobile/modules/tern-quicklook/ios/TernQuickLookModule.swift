import ExpoModulesCore
import QuickLookThumbnailing
import UIKit

/**
 * What iOS's own Quick Look gives Tern's attachments: a PDF's or a document's first page as a row's thumbnail (as
 * Mail and Files draw them), Save to Files without going through Share, and Copy for a photo.
 */
public class TernQuickLookModule: Module {
  /** The Save to Files picker's delegate, kept while the picker shows (UIKit holds it weakly). */
  private var saving: Saver?

  public func definition() -> ModuleDefinition {
    Name("TernQuickLook")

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
