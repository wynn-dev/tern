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
 * Listens to the scroll view it's in, as React Native's own scroll listeners do (its component view's
 * addScrollListener:, which shares the scroll view's delegate among them), and answers UIKit's
 * accessibilityScrollStatus(for:). It finds that scroll view each time it's put in a window: Fabric reuses views.
 */
final class ScrollStatusView: ExpoView, UIScrollViewAccessibilityDelegate {
  var status: String?
  private weak var host: UIView?

  override func didMoveToWindow() {
    super.didMoveToWindow()
    if let host, window == nil {
      host.perform(NSSelectorFromString("removeScrollListener:"), with: self)
      self.host = nil
    } else if window != nil, host == nil, let found = enclosingScrollComponent() {
      found.perform(NSSelectorFromString("addScrollListener:"), with: self)
      host = found
    }
  }

  private func enclosingScrollComponent() -> UIView? {
    guard let type = NSClassFromString("RCTScrollViewComponentView") else { return nil }
    var view = superview
    while let v = view, !v.isKind(of: type) { view = v.superview }
    return view?.responds(to: NSSelectorFromString("addScrollListener:")) == true ? view : nil
  }

  func accessibilityScrollStatus(for scrollView: UIScrollView) -> String? {
    status
  }
}
