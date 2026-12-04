import ExpoModulesCore
import UIKit

/**
 * Settings › Accessibility › Display & Text Size › Differentiate Without Color, which React Native's AccessibilityInfo
 * doesn't report: with it on, the app marks each account with a shape as well as its colour.
 */
public class TernWithoutColorModule: Module {
  private var observer: NSObjectProtocol?

  public func definition() -> ModuleDefinition {
    Name("TernWithoutColor")
    Events("onChange")

    AsyncFunction("isEnabled") { () -> Bool in
      UIAccessibility.shouldDifferentiateWithoutColor
    }.runOnQueue(.main)

    OnStartObserving {
      self.observer = NotificationCenter.default.addObserver(
        forName: UIAccessibility.differentiateWithoutColorDidChangeNotification, object: nil, queue: .main
      ) { [weak self] _ in
        self?.sendEvent("onChange", ["enabled": UIAccessibility.shouldDifferentiateWithoutColor])
      }
    }

    OnStopObserving {
      if let observer = self.observer { NotificationCenter.default.removeObserver(observer) }
      self.observer = nil
    }
  }
}
