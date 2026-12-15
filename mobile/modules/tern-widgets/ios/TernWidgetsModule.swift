import ExpoModulesCore
import Foundation
import WidgetKit

public class TernWidgetsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("TernWidgets")

    Function("getSnapshot") { () -> String? in
      WidgetStore.read().flatMap { String(data: $0, encoding: .utf8) }
    }

    Function("setSnapshot") { (json: String?) -> Bool in
      guard let file = WidgetStore.file else { return false }
      do {
        if let json {
          let data = Data(json.utf8)
          if data == WidgetStore.read() { return true }
          try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
          try data.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        } else {
          do {
            try FileManager.default.removeItem(at: file)
          } catch CocoaError.fileNoSuchFile {}
        }
        WidgetCenter.shared.reloadAllTimelines()
        return true
      } catch {
        return false
      }
    }
  }
}
