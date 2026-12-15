import Foundation

/**
 * Made-up days: the widget gallery's picture (which must never be the person's own data), and the states the
 * previews and the render checks draw. Times are relative to `now`, so the gallery always looks like a morning.
 */
enum SampleDay {
  static let blue = "#3B7DD8", green = "#2E9E6B", orange = "#E0883B", purple = "#8E6CC8"

  /** A Tuesday morning: one meeting done, the next in 25 minutes, four more after it. */
  static func snapshot(now: Date, calendar: Calendar = .current, unread: Int? = 12) -> WidgetSnapshot {
    let base = calendar.startOfDay(for: now)
    func at(_ h: Int, _ m: Int = 0, day: Int = 0) -> Date {
      calendar.date(byAdding: DateComponents(day: day, hour: h, minute: m), to: base) ?? base
    }
    let morning = calendar.component(.hour, from: now) < 10
    // the gallery shows a full day whatever time it's opened: the next meeting is always 25 minutes away
    let next = morning ? at(10, 30) : now.addingTimeInterval(25 * 60)
    let events = [
      WidgetEvent(key: "s0", title: "Offsite prep", start: at(0), end: at(0, day: 1), allDay: true, color: purple),
      WidgetEvent(key: "s1", title: "Standup", start: next.addingTimeInterval(-60 * 60), end: next.addingTimeInterval(-30 * 60), color: blue),
      WidgetEvent(key: "s2", title: "Design review", start: next, end: next.addingTimeInterval(45 * 60), color: blue),
      WidgetEvent(key: "s3", title: "Lunch with Sam", start: next.addingTimeInterval(2 * 3600), end: next.addingTimeInterval(3 * 3600), color: green, tentative: true),
      WidgetEvent(key: "s4", title: "1:1 with Priya", start: next.addingTimeInterval(4.5 * 3600), end: next.addingTimeInterval(5 * 3600), color: blue),
      WidgetEvent(key: "s5", title: "Climbing", start: next.addingTimeInterval(7 * 3600), end: next.addingTimeInterval(8.5 * 3600), color: orange),
      WidgetEvent(key: "s6", title: "Dentist", start: at(9, day: 1), end: at(9, 45, day: 1), color: green),
      WidgetEvent(key: "s7", title: "Roadmap sync", start: at(11, day: 1), end: at(12, day: 1), color: blue),
    ].filter { $0.allDay || calendar.isDate($0.start, inSameDayAs: now) || $0.start >= base.addingTimeInterval(86_400) }
    return WidgetSnapshot(updatedAt: now, tz: calendar.timeZone.identifier, unread: unread, mailUpdatedAt: now, events: events, calendarUpdatedAt: now)
  }

  /** The states every face is checked in. */
  enum State: String, CaseIterable {
    case busy, sparse, inProgress, evening, clear, allDayOnly, stale, offline, noCalendar, zeroUnread, manyUnread, longTitles
  }

  static func snapshot(_ state: State, now: Date, calendar: Calendar = .current) -> WidgetSnapshot {
    let base = calendar.startOfDay(for: now)
    func at(_ h: Int, _ m: Int = 0, day: Int = 0) -> Date {
      calendar.date(byAdding: DateComponents(day: day, hour: h, minute: m), to: base) ?? base
    }
    var s = snapshot(now: now, calendar: calendar)
    switch state {
    case .busy: break
    case .sparse:
      s.events = [WidgetEvent(key: "p1", title: "Haircut", start: now.addingTimeInterval(3 * 3600), end: now.addingTimeInterval(3.75 * 3600), color: orange)]
      s.unread = 3
    case .inProgress:
      s.events = [
        WidgetEvent(key: "i1", title: "Quarterly planning", start: now.addingTimeInterval(-50 * 60), end: now.addingTimeInterval(40 * 60), color: blue),
        WidgetEvent(key: "i2", title: "Call with the bank", start: now.addingTimeInterval(2 * 3600), end: now.addingTimeInterval(2.5 * 3600), color: green),
      ]
    case .evening:
      s.events = [
        WidgetEvent(key: "e1", title: "Standup", start: at(9, 30), end: at(10), color: blue),
        WidgetEvent(key: "e2", title: "Dentist", start: at(9, day: 1), end: at(9, 45, day: 1), color: green),
      ]
    case .clear:
      s.events = [WidgetEvent(key: "c1", title: "Gym", start: at(8, day: 1), end: at(9, day: 1), color: orange)]
    case .allDayOnly:
      s.events = [WidgetEvent(key: "a1", title: "Lisbon", start: at(0), end: at(0, day: 2), allDay: true, color: purple)]
    case .stale:
      let then = now.addingTimeInterval(-9 * 3600)
      s.updatedAt = then
      s.calendarUpdatedAt = then
      s.mailUpdatedAt = then
    case .offline:
      s.offline = true
      s.updatedAt = now.addingTimeInterval(-40 * 60)
      s.mailUpdatedAt = s.updatedAt
      s.calendarUpdatedAt = s.updatedAt
    case .noCalendar:
      s.events = nil
    case .zeroUnread:
      s.unread = 0
    case .manyUnread:
      s.unread = 2_418
    case .longTitles:
      s.events = s.events?.map {
        var e = $0
        e.title = "Quarterly business review with the extended leadership team and partners"
        return e
      }
    }
    return s
  }
}
