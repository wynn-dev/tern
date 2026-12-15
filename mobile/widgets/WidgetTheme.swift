import SwiftUI

/**
 * Tern's widget look: the system's own label colours and type, so light, dark, increased contrast and Dynamic Type
 * follow iOS, with one accent taken from the tern's beak for what's next. Calendar colours appear only as small
 * marks beside an event, never as fills.
 */
enum Theme {
  /** The beak's vermilion, a touch brighter in the dark. */
  static let accent = Color.dynamic(light: 0xD4553A, dark: 0xE8694A)
  /** An event with no calendar colour, or one the system can't read. */
  static let neutralMark = Color.secondary

  static func mark(_ css: String?) -> Color { Color(css: css) ?? neutralMark }
}

private struct MonochromeKey: EnvironmentKey { static let defaultValue = false }

extension EnvironmentValues {
  /**
   * True on tinted and clear Home Screens and the Lock Screen, where the system draws everything in one ink:
   * the widgets lean on weight and opacity there instead of colour.
   */
  var ternMonochrome: Bool {
    get { self[MonochromeKey.self] }
    set { self[MonochromeKey.self] = newValue }
  }
}

extension Color {
  /** A colour with its own light and dark values, without an asset catalog. */
  static func dynamic(light: UInt32, dark: UInt32) -> Color {
    #if canImport(UIKit)
    return Color(uiColor: UIColor { $0.userInterfaceStyle == .dark ? UIColor(Color(hex: dark)) : UIColor(Color(hex: light)) })
    #elseif canImport(AppKit)
    return Color(nsColor: NSColor(name: nil) { $0.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? NSColor(Color(hex: dark)) : NSColor(Color(hex: light)) })
    #else
    return Color(hex: light)
    #endif
  }
}

/** The words and numbers the widgets say, formatted for the phone's language, region and 12/24-hour choice. */
enum Say {
  /** "10:30". */
  static func time(_ d: Date, _ cal: Calendar) -> String {
    var f = Date.FormatStyle(date: .omitted, time: .shortened)
    f.timeZone = cal.timeZone
    f.calendar = cal
    return d.formatted(f)
  }

  /** "10:30 – 11:15", sharing the AM/PM where the language does. */
  static func span(_ a: Date, _ b: Date, _ cal: Calendar) -> String {
    guard b > a else { return time(a, cal) }
    var f = Date.IntervalFormatStyle(date: .omitted, time: .shortened)
    f.timeZone = cal.timeZone
    f.calendar = cal
    return (a..<b).formatted(f)
  }

  /** "Tuesday". */
  static func weekday(_ d: Date, _ cal: Calendar) -> String {
    var f = Date.FormatStyle().weekday(.wide)
    f.timeZone = cal.timeZone
    f.calendar = cal
    return d.formatted(f)
  }

  /** "9 AM" or "09", as the phone's 12/24-hour setting has it, for the ribbon's hours. */
  static func hour(_ d: Date, _ cal: Calendar) -> String {
    var f = Date.FormatStyle().hour(.defaultDigits(amPM: .abbreviated))
    f.timeZone = cal.timeZone
    f.calendar = cal
    return d.formatted(f)
  }

  /** "15". */
  static func dayNumber(_ d: Date, _ cal: Calendar) -> String {
    var f = Date.FormatStyle().day(.defaultDigits)
    f.timeZone = cal.timeZone
    f.calendar = cal
    return d.formatted(f)
  }

  /** "15 December" or "December 15", as the region writes it. */
  static func dayMonth(_ d: Date, _ cal: Calendar) -> String {
    var f = Date.FormatStyle().day().month(.wide)
    f.timeZone = cal.timeZone
    f.calendar = cal
    return d.formatted(f)
  }

  /** Whole minutes from a to b, rounded up, so "in 1 min" holds until the minute it starts. */
  static func minutes(from a: Date, to b: Date) -> Int { max(0, Int((b.timeIntervalSince(a) / 60).rounded(.up))) }

  /** "25 min", "1 hr, 20 min": the units smaller than the numbers when it's drawn large. */
  static func duration(minutes m: Int) -> AttributedString {
    let d = Duration.seconds(Int64(max(m, 1)) * 60)
    let units: Set<Duration.UnitsFormatStyle.Unit> = m >= 60 ? [.hours, .minutes] : [.minutes]
    return d.formatted(.units(allowed: units, width: .abbreviated).attributed)
  }

  static func durationPlain(minutes m: Int) -> String { String(duration(minutes: m).characters) }

  /**
   * Whether a countdown to d belongs on screen: within the hour, where the timeline has an entry each minute. Beyond
   * it the widgets say the clock time instead ("Next at 14:00"), which never goes stale between entries.
   */
  static func counts(_ d: Date, from now: Date) -> Bool {
    let m = minutes(from: now, to: d)
    return m >= 1 && m <= 60
  }

  /** "Updated 9:12", or "Yesterday 21:40" for a snapshot from another day. */
  static func asOf(_ d: Date, now: Date, _ cal: Calendar) -> String {
    if cal.isDate(d, inSameDayAs: now) { return time(d, cal) }
    if let y = cal.date(byAdding: .day, value: -1, to: now), cal.isDate(d, inSameDayAs: y) {
      return String(localized: "yesterday \(time(d, cal))")
    }
    var f = Date.FormatStyle().day().month(.abbreviated)
    f.timeZone = cal.timeZone
    return d.formatted(f)
  }

  /** "12", or "999+" past what fits. */
  static func count(_ n: Int) -> String { n > 999 ? "999+" : n.formatted() }
}
