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
      Prop("statuses") { (view: ScrollStatusView, statuses: [String]) in
        view.statuses = statuses
      }
      Prop("from") { (view: ScrollStatusView, from: Int) in
        view.from = from
      }
      Prop("step") { (view: ScrollStatusView, step: Double) in
        view.step = CGFloat(step)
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
 *
 * It answers from the scroll view's own offset at the moment UIKit asks: `statuses[k]` for `from + k` steps of `step`
 * points along. UIKit asks a fraction of a millisecond after a VoiceOver page scroll ends, long before a status sent
 * from JavaScript on that scroll's end could arrive, so a single status prop would name the days just left.
 */
final class ScrollStatusView: ExpoView, UIScrollViewAccessibilityDelegate {
  var statuses: [String] = []
  var from = 0
  var step: CGFloat = 0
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
    guard step > 0 else { return nil }
    let k = Int((scrollView.contentOffset.x / step).rounded()) - from
    // past what's drawn: UIKit's page count, rather than days that aren't there
    return statuses.indices.contains(k) ? statuses[k] : nil
  }
}
