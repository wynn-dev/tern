import Foundation

/**
 * When a widget's picture must change by itself, between the app's writes. WidgetKit renders every entry ahead, so
 * there are few: each minute only in the hour before an event starts or ends (where "in 25 min" and "40 min left"
 * count down), each whole hour before that ("in 3 hr"), each event's start and end and Next Up's lead-in, midnight,
 * and the moments mail and calendar data turn stale. None of it wakes the app or spends the reload budget; the
 * timeline is asked for again after about two hours.
 */
enum WidgetSchedule {
  /** Countdowns tick within this far ahead; the timeline is asked for again after it. */
  static let tickSpan: TimeInterval = 2 * 60 * 60
  /** Boundaries beyond the ticks, so a late reload still shows the right event. */
  static let boundarySpan: TimeInterval = 26 * 60 * 60
  static let maxEntries = 150

  /** The entry dates from now: now first, ascending, no duplicates. */
  static func dates(for snapshot: WidgetSnapshot?, now: Date, calendar: Calendar = .current, ticks: Bool = true) -> [Date] {
    var out: Set<Date> = [now]
    let tickEnd = now.addingTimeInterval(tickSpan)
    let end = now.addingTimeInterval(boundarySpan)

    if let snapshot {
      let day = WidgetDay(snapshot: snapshot, now: now, calendar: calendar)
      let events = (day.today ?? []) + (day.tomorrow ?? [])
      for e in events {
        out.insert(e.start)
        out.insert(e.end)
        out.insert(e.start.addingTimeInterval(-WidgetDay.leadIn))
      }
      if ticks {
        for target in Set(events.filter { !$0.allDay }.flatMap { [$0.start, $0.end] }) where target > now {
          // whole minutes before it, in its last hour, while that's within the span
          var t = target.addingTimeInterval(-60)
          while t > now, t >= target.addingTimeInterval(-3600), t <= tickEnd {
            out.insert(t)
            t.addTimeInterval(-60)
          }
          var h = target.addingTimeInterval(-3600)
          while h > now, h >= target.addingTimeInterval(-12 * 3600) {
            out.insert(h)
            h.addTimeInterval(-3600)
          }
        }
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

  /** When to ask for a new timeline: after the ticks run out, and never sooner than 15 minutes. */
  static func reload(after dates: [Date], now: Date) -> Date {
    let last = dates.last ?? now
    return min(max(last, now.addingTimeInterval(15 * 60)), now.addingTimeInterval(tickSpan))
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
