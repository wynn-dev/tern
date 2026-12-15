import Foundation

enum WidgetStore {
  static var file: URL? {
    guard let group = Bundle.main.object(forInfoDictionaryKey: "TernWidgetGroup") as? String,
          let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
    else { return nil }
    return container.appending(path: "Library/Caches/widgets.json")
  }

  static func read() -> Data? {
    guard let file else { return nil }
    return try? Data(contentsOf: file)
  }
}
