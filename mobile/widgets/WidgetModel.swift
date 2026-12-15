import Foundation

/**
 * What the app leaves for the widgets (mobile/src/lib/widgets.ts writes it through the TernWidgets module): the day's
 * events and the unread count, nothing more. No account, no address, no subject, no location. Every field past
 * version 1's first is optional, and a snapshot that can't be read shows as "open Tern", never as a crash.
 */
struct WidgetSnapshot: Decodable, Equatable {
  var version: Int
  /** When the app wrote it. */
  var updatedAt: Date
  /** The IANA zone it was written in: all-day events' dates are that zone's, kept when the phone changes zone. */
  var tz: String?
  /** The app couldn't reach the paired Tern when it wrote this. */
  var offline: Bool
  /** Unread mail in the Inbox, every account together; nil when the app hasn't counted it. */
  var unread: Int?
  var mailUpdatedAt: Date?
  /** Today's and tomorrow's events, shown calendars only, declined left out; nil when the calendar isn't available. */
  var events: [WidgetEvent]?
  var calendarUpdatedAt: Date?

  enum CodingKeys: String, CodingKey { case version, updatedAt, tz, offline, unread, mailUpdatedAt, events, calendarUpdatedAt }

  init(version: Int = 1, updatedAt: Date, tz: String? = nil, offline: Bool = false, unread: Int?, mailUpdatedAt: Date? = nil, events: [WidgetEvent]?, calendarUpdatedAt: Date? = nil) {
    self.version = version
    self.updatedAt = updatedAt
    self.tz = tz
    self.offline = offline
    self.unread = unread
    self.mailUpdatedAt = mailUpdatedAt
    self.events = events
    self.calendarUpdatedAt = calendarUpdatedAt
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    version = try c.decode(Int.self, forKey: .version)
    updatedAt = try c.decodeMillis(.updatedAt)
    tz = try? c.decodeIfPresent(String.self, forKey: .tz)
    offline = (try? c.decodeIfPresent(Bool.self, forKey: .offline)) ?? false
    unread = (try? c.decodeIfPresent(Int.self, forKey: .unread)).map { max(0, $0) }
    mailUpdatedAt = try? c.decodeMillisIfPresent(.mailUpdatedAt)
    calendarUpdatedAt = try? c.decodeMillisIfPresent(.calendarUpdatedAt)
    // one bad event (a missing title, say) costs that event, not the whole day
    if let raw = try? c.decodeIfPresent([Lenient<WidgetEvent>].self, forKey: .events) {
      events = raw.compactMap(\.value)
    } else {
      events = nil
    }
  }

  /** Reads what the app wrote; nil for nothing, or for a snapshot this build can't read. */
  static func decode(_ data: Data?) -> WidgetSnapshot? {
    guard let data, !data.isEmpty, let s = try? JSONDecoder().decode(WidgetSnapshot.self, from: data), s.version >= 1 else { return nil }
    return s
  }

  var calendarAsOf: Date { calendarUpdatedAt ?? updatedAt }
  var mailAsOf: Date { mailUpdatedAt ?? updatedAt }

  /** The zone the snapshot was written in, or this phone's when it didn't say or names one this phone doesn't know. */
  var writtenZone: TimeZone { tz.flatMap(TimeZone.init(identifier:)) ?? .current }
}

struct WidgetEvent: Decodable, Equatable, Hashable, Identifiable {
  /** An opaque, per-pairing token: it goes into the event's link and nowhere else. */
  var key: String
  var title: String
  var start: Date
  var end: Date
  var allDay: Bool
  /** The calendar's colour, #rrggbb. */
  var color: String?
  /** Not yet answered, or answered maybe: drawn quieter. */
  var tentative: Bool

  var id: String { key }

  enum CodingKeys: String, CodingKey { case key, title, start, end, allDay, color, tentative }

  init(key: String, title: String, start: Date, end: Date, allDay: Bool = false, color: String? = nil, tentative: Bool = false) {
    self.key = key
    self.title = title
    self.start = start
    self.end = end
    self.allDay = allDay
    self.color = color
    self.tentative = tentative
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    key = try c.decode(String.self, forKey: .key)
    title = try c.decode(String.self, forKey: .title)
    start = try c.decodeMillis(.start)
    let end = try c.decodeMillis(.end)
    self.end = max(end, start)
    allDay = (try? c.decodeIfPresent(Bool.self, forKey: .allDay)) ?? false
    color = try? c.decodeIfPresent(String.self, forKey: .color)
    tentative = (try? c.decodeIfPresent(Bool.self, forKey: .tentative)) ?? false
  }
}

private struct Lenient<T: Decodable>: Decodable {
  let value: T?
  init(from decoder: Decoder) throws { value = try? T(from: decoder) }
}

private extension KeyedDecodingContainer {
  func decodeMillis(_ key: K) throws -> Date { Date(timeIntervalSince1970: try decode(Double.self, forKey: key) / 1000) }
  func decodeMillisIfPresent(_ key: K) throws -> Date? {
    try decodeIfPresent(Double.self, forKey: key).map { Date(timeIntervalSince1970: $0 / 1000) }
  }
}

// MARK: - The day, as the widgets see it at a moment

/** An event placed on this phone's calendar: all-day ones moved to the same dates in the phone's zone. */
struct DayEvent: Equatable, Hashable, Identifiable {
  var event: WidgetEvent
  var start: Date
  var end: Date
  var id: String { event.key }
  var title: String { event.title }
  var allDay: Bool { event.allDay }
  var tentative: Bool { event.tentative }
  var color: String? { event.color }
}

/** How sure the widget can be of what it shows. */
enum Freshness: Equatable {
  case fresh
  /** Shown as it was at that time: the app hasn't written since. */
  case stale(since: Date)
  /** The app couldn't reach Tern when it last wrote; nil when it has never had anything from it. */
  case offline(since: Date?)
}

/** What a widget shows at one moment. */
enum WidgetContent: Equatable {
  /** No paired Tern on this phone (never paired, signed out, unpaired): nothing of anyone's is kept. */
  case unpaired
  case paired(WidgetDay)
}

/** One moment of the day the snapshot describes, worked out once for every widget. */
struct WidgetDay: Equatable {
  var now: Date
  var calendar: Calendar
  /** nil when the calendar isn't available, or the snapshot is too old to say anything about today. */
  var today: [DayEvent]?
  /** nil when the snapshot doesn't reach tomorrow (it was written yesterday). */
  var tomorrow: [DayEvent]?
  var unread: Int?
  var calendarFreshness: Freshness
  var mailFreshness: Freshness

  /** Mail older than this says when it's from; the count might have moved. */
  static let mailStaleAfter: TimeInterval = 30 * 60
  /** Events change less: an hour-old agenda is still the plan, a half-day-old one says so. */
  static let calendarStaleAfter: TimeInterval = 6 * 60 * 60
  /** Next Up turns to the next event this long before it starts, even while another is still going. */
  static let leadIn: TimeInterval = 10 * 60

  init(snapshot s: WidgetSnapshot, now: Date, calendar base: Calendar = .current) {
    let cal = base
    self.now = now
    self.calendar = cal
    unread = s.unread
    mailFreshness = Self.freshness(asOf: s.mailAsOf, offline: s.offline, staleAfter: Self.mailStaleAfter, now: now)
    calendarFreshness = Self.freshness(asOf: s.calendarAsOf, offline: s.offline, staleAfter: Self.calendarStaleAfter, now: now)

    guard let events = s.events else {
      today = nil
      tomorrow = nil
      return
    }
    // the snapshot covers the day it was written and the next, in the zone it was written in
    var written = cal
    written.timeZone = s.writtenZone
    let coveredFrom = written.startOfDay(for: s.calendarAsOf)
    let coveredTo = written.date(byAdding: .day, value: 2, to: coveredFrom) ?? coveredFrom
    let placed = events.map { Self.place($0, from: written, to: cal) }.sorted(by: Self.order)

    let startToday = cal.startOfDay(for: now)
    let startTomorrow = cal.date(byAdding: .day, value: 1, to: startToday) ?? startToday
    let startAfter = cal.date(byAdding: .day, value: 1, to: startTomorrow) ?? startTomorrow
    func on(_ from: Date, _ to: Date) -> [DayEvent]? {
      // a day the snapshot doesn't fully cover can't be shown as "nothing on": it may well be full
      guard from >= coveredFrom.addingTimeInterval(-12 * 3600), to <= coveredTo.addingTimeInterval(12 * 3600) else { return nil }
      return placed.filter { $0.start < to && $0.end > from && !($0.allDay && $0.end <= from) }
    }
    today = on(startToday, startTomorrow)
    tomorrow = on(startTomorrow, startAfter)
  }

  static func freshness(asOf: Date, offline: Bool, staleAfter: TimeInterval, now: Date) -> Freshness {
    // 0 is "never": an upgrade that starts offline writes a snapshot with nothing in it yet
    let known = asOf.timeIntervalSince1970 > 0
    if offline { return .offline(since: known ? asOf : nil) }
    if !known { return .fresh }
    return now.timeIntervalSince(asOf) > staleAfter ? .stale(since: asOf) : .fresh
  }

  /** All-day events keep their dates: midnight to midnight wherever the phone is now. */
  static func place(_ e: WidgetEvent, from written: Calendar, to here: Calendar) -> DayEvent {
    guard e.allDay else { return DayEvent(event: e, start: e.start, end: e.end) }
    func move(_ d: Date) -> Date {
      let parts = written.dateComponents([.year, .month, .day], from: d)
      return here.date(from: parts) ?? d
    }
    let s = move(e.start)
    var end = move(e.end)
    if end <= s { end = here.date(byAdding: .day, value: 1, to: s) ?? s }
    return DayEvent(event: e, start: s, end: end)
  }

  /** All-day first, then by start, the longer first, then by title, so two widgets never disagree on order. */
  static func order(_ a: DayEvent, _ b: DayEvent) -> Bool {
    if a.allDay != b.allDay { return a.allDay }
    if a.start != b.start { return a.start < b.start }
    if a.end != b.end { return a.end > b.end }
    return a.title.localizedCompare(b.title) == .orderedAscending
  }

  // MARK: what's next

  var timedToday: [DayEvent] { (today ?? []).filter { !$0.allDay } }
  var allDayToday: [DayEvent] { (today ?? []).filter(\.allDay) }

  /** Today's timed events not over yet, in order. */
  var remaining: [DayEvent] { timedToday.filter { $0.end > now } }

  /** What Next Up shows. */
  var focus: Focus {
    guard today != nil else { return .unknown }
    let going = remaining.filter { $0.start <= now }
    let next = remaining.first { $0.start > now }
    if let next, next.start.timeIntervalSince(now) <= Self.leadIn { return .next(next, tomorrow: false) }
    if let current = going.last { return .now(current, next: next) }
    if let next { return .next(next, tomorrow: false) }
    if let first = (tomorrow ?? []).first(where: { !$0.allDay }) { return .next(first, tomorrow: true) }
    return timedToday.isEmpty ? .clear(allDay: allDayToday) : .done(allDay: allDayToday)
  }

  enum Focus: Equatable {
    /** The calendar isn't available, or the snapshot is from too long ago to know today. */
    case unknown
    /** Something is on now; next is what follows it today. */
    case now(DayEvent, next: DayEvent?)
    /** Nothing on now: this is the next one, today or tomorrow morning. */
    case next(DayEvent, tomorrow: Bool)
    /** Nothing timed left today and nothing known tomorrow; allDay is what spans today. */
    case done(allDay: [DayEvent])
    /** Nothing timed today at all; allDay is what spans it. */
    case clear(allDay: [DayEvent])

    var isNow: Bool { if case .now = self { true } else { false } }
  }
}
