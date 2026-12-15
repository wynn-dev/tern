import Foundation

/**
 * When a widget's picture must change by itself, between the app's writes: each minute while a countdown is on
 * screen, each event's start and end (and Next Up's lead-in before a start), midnight, and the moments mail and
 * calendar data turn stale. WidgetKit draws each entry at its time without waking the app, so none of this spends
 * the reload budget; the reload after the last entry is about one every two hours.
 */
enum WidgetSchedule {
  /** Minute by minute this far ahead: "in 25 min" must tick, and the timeline is asked for again after it. */
  static let minuteSpan: TimeInterval = 2 * 60 * 60
  /** Boundaries beyond the minute ticks, so a late reload still shows the right event. */
  static let boundarySpan: TimeInterval = 26 * 60 * 60
  static let maxEntries = 240

  /** The entry dates from now: now first, ascending, no duplicates. */
  static func dates(for snapshot: WidgetSnapshot?, now: Date, calendar: Calendar = .current, ticks: Bool = true) -> [Date] {
    let start = calendar.dateInterval(of: .minute, for: now)?.start ?? now
    var out: Set<Date> = [now]
    let tickEnd = now.addingTimeInterval(minuteSpan)
    let end = now.addingTimeInterval(boundarySpan)

    if let snapshot {
      if ticks, snapshot.events?.isEmpty == false {
        var t = start.addingTimeInterval(60)
        while t <= tickEnd { out.insert(t); t.addTimeInterval(60) }
      }
      let day = WidgetDay(snapshot: snapshot, now: now, calendar: calendar)
      for e in (day.today ?? []) + (day.tomorrow ?? []) {
        out.insert(e.start)
        out.insert(e.end)
        out.insert(e.start.addingTimeInterval(-WidgetDay.leadIn))
      }
      out.insert(snapshot.mailAsOf.addingTimeInterval(WidgetDay.mailStaleAfter + 1))
      out.insert(snapshot.calendarAsOf.addingTimeInterval(WidgetDay.calendarStaleAfter + 1))
    }
    // the date, "today" and "tomorrow" all turn over at midnight, which a time-zone change moves
    var midnight = calendar.startOfDay(for: now)
    for _ in 0..<2 {
      midnight = calendar.date(byAdding: .day, value: 1, to: midnight) ?? midnight.addingTimeInterval(86_400)
      out.insert(midnight)
    }
    let sorted = out.filter { $0 >= now && $0 <= end }.sorted()
    return Array(sorted.prefix(maxEntries))
  }

  /** When to ask for a new timeline: after the minute ticks run out, or at the next midnight with nothing to tick. */
  static func reload(after dates: [Date], now: Date) -> Date {
    let last = dates.last ?? now
    return min(max(last, now.addingTimeInterval(15 * 60)), now.addingTimeInterval(minuteSpan))
  }
}

/** Where a tap goes: mobile/src/lib/widgets.ts routes these, and only these. */
enum WidgetLink {
  static let today = URL(string: "tern://widget/today")!
  static let inbox = URL(string: "tern://widget/inbox")!

  static func day(_ d: Date, _ cal: Calendar) -> URL {
    let c = cal.dateComponents([.year, .month, .day], from: d)
    let s = String(format: "%04d-%02d-%02d", c.year ?? 1970, c.month ?? 1, c.day ?? 1)
    return URL(string: "tern://widget/day/\(s)") ?? today
  }

  static func event(_ e: DayEvent) -> URL {
    let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-._~"))
    guard let key = e.event.key.addingPercentEncoding(withAllowedCharacters: allowed), !key.isEmpty else { return today }
    return URL(string: "tern://widget/event/\(key)") ?? today
  }
}
