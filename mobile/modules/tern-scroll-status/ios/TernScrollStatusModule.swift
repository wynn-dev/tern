import ExpoModulesCore
import UIKit

/**
 * What VoiceOver says a scroll view shows when it scrolls or lands in it. UIKit's own is a page count, which for the
 * calendar's strip of four years of days was "page 245 of 487". A ScrollStatus view placed in a React Native scroll
 * view's content says the scroll view's status instead ("Thursday 3 December to Saturday 5 December").
 */
public class TernScrollStatusModule: Module {
  public func definition() -> ModuleDefinition {
    Name("TernScrollStatus")
    View(ScrollStatusView.self) {
      Prop("status") { (view: ScrollStatusView, status: String?) in
        view.status = status
      }
    }
  }
}

/**
 * Becomes the delegate of the scroll view it's in, so UIKit asks it for accessibilityScrollStatus(for:). UIKit reads
 * that from the scroll view's `delegate`; React Native's scroll view keeps its own handling in a delegate splitter
 * behind it and returns nil for `delegate` until one is set, and setting one joins the splitter rather than replacing
 * it (RCTEnhancedScrollView's setDelegate:). A scroll listener added through the component view's addScrollListener:
 * only joins the splitter, so VoiceOver never asks it and says "page N of M". It finds that scroll view each time it's
 * put in a window: Fabric reuses views.
 */
final class ScrollStatusView: ExpoView, UIScrollViewAccessibilityDelegate {
  var status: String?
  private weak var host: UIScrollView?

  override func didMoveToWindow() {
    super.didMoveToWindow()
    let found = window == nil ? nil : enclosingScrollView()
    guard found !== host else { return }
    if let host, host.delegate === self { host.delegate = nil }
    found?.delegate = self
    host = found
  }

  private func enclosingScrollView() -> UIScrollView? {
    var view = superview
    while let v = view, !(v is UIScrollView) { view = v.superview }
    return view as? UIScrollView
  }

  func accessibilityScrollStatus(for scrollView: UIScrollView) -> String? {
    status
  }
}
