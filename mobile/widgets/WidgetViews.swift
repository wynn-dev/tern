import SwiftUI
import WidgetKit

/** The sizes Tern draws, mapped from WidgetKit's families in TernWidgets.swift (kept apart so previews render anywhere). */
enum TernSize: String, CaseIterable {
  case small, medium, large, rectangular, circular, inline
}

// MARK: - Pieces

/**
 * Next Up's big line. A countdown always says what it counts ("In 25 min", "25 min left"), so it can't be read as a
 * length; numbers are large and the words around them smaller. Beyond the hour it's a clock time ("14:00", "Until
 * 15:00"), which never goes stale between timeline entries.
 */
struct BigLine: View {
  enum Kind: Equatable {
    /** "In 25 min". */
    case startsIn(Int)
    /** "25 min left". */
    case left(Int)
    /** "14:00". */
    case at(String)
    /** "Until 15:00". */
    case until(String)
  }

  var kind: Kind
  var size: CGFloat = 34

  var body: some View {
    text
      .font(.system(size: size * 0.5, weight: .semibold))
      .foregroundStyle(Theme.accent)
      .monospacedDigit()
      .lineLimit(1)
      .minimumScaleFactor(0.55)
      .widgetAccentable()
  }

  private var large: Font { .system(size: size, weight: .semibold) }

  private var text: Text {
    switch kind {
    case .startsIn(let m): Text("In \(Text(number(m)))")
    case .left(let m): Text("\(Text(number(m))) left")
    case .at(let t): Text(t).font(large)
    case .until(let t): Text("Until \(Text(t).font(large))")
    }
  }

  /** "25 min", the number large and the unit at the line's own smaller size, in the order the language writes it. */
  private func number(_ m: Int) -> AttributedString {
    var s = Say.duration(minutes: m)
    for run in s.runs where run.measurement == .value {
      s[run.range].font = large
    }
    return s
  }
}

/** A calendar's colour as a short upright bar beside an event; hollow for one not yet answered. */
struct Mark: View {
  var color: String?
  var tentative = false
  var height: CGFloat = 14
  @Environment(\.ternMonochrome) private var mono

  var body: some View {
    let c = mono ? Color.primary.opacity(0.7) : Theme.mark(color)
    Group {
      if tentative {
        RoundedRectangle(cornerRadius: 1.5).strokeBorder(c, lineWidth: 1.2)
      } else {
        RoundedRectangle(cornerRadius: 1.5).fill(c)
      }
    }
    .frame(width: 3, height: height)
    .accessibilityHidden(true)
  }
}

/** "As of 9:12": shown only when what's on screen may have moved since. */
struct AsOf: View {
  var freshness: Freshness
  var now: Date
  var calendar: Calendar

  var body: some View {
    switch freshness {
    case .fresh: EmptyView()
    case .stale(let d):
      line(nil, Text("As of \(Say.asOf(d, now: now, calendar))"))
    case .offline(let d):
      line("wifi.slash", d.map { Text("As of \(Say.asOf($0, now: now, calendar))") } ?? Text("Offline"))
    }
  }

  private func line(_ symbol: String?, _ text: Text) -> some View {
    HStack(spacing: 3) {
      if let symbol { Image(systemName: symbol).imageScale(.small) }
      text
    }
    .font(.caption2.weight(.medium))
    .foregroundStyle(.secondary)
    .lineLimit(1)
    .minimumScaleFactor(0.8)
    .accessibilityElement(children: .combine)
  }
}

/** One event as a row: its time, its calendar's mark and its name. */
struct EventRow: View {
  var event: DayEvent
  var day: WidgetDay
  var timeWidth: CGFloat = 44

  /** Where text under the names lines up: the time column, the mark and the gaps beside it. */
  static func nameInset(_ timeWidth: CGFloat) -> CGFloat { timeWidth + 19 }

  var body: some View {
    HStack(alignment: .firstTextBaseline, spacing: 8) {
      Text(event.allDay ? String(localized: "All day") : Say.time(event.start, day.calendar))
        .font(.caption.weight(.medium))
        .monospacedDigit()
        .foregroundStyle(.secondary)
        .lineLimit(1)
        .minimumScaleFactor(0.7)
        .frame(width: timeWidth, alignment: .leading)
      Mark(color: event.color, tentative: event.tentative, height: 12)
        .alignmentGuide(.firstTextBaseline) { $0[.bottom] - 2 }
      Text(event.title)
        .font(.subheadline.weight(.medium))
        .foregroundStyle(event.tentative ? .secondary : .primary)
        .lineLimit(1)
        .privacySensitive()
      Spacer(minLength: 0)
    }
    .accessibilityElement(children: .combine)
  }
}

// MARK: - Next Up

/** What Next Up says about its event, worked out once for every size, so each time appears once. */
struct FocusWords {
  /** "Next", "Now", "Tomorrow". */
  var eyebrow: String
  var big: BigLine.Kind
  /** The time the big line didn't say: "10:30 – 11:15" under a countdown, "Until 14:30" under a start time. */
  var time: String?
  var event: DayEvent

  init?(_ day: WidgetDay) {
    let cal = day.calendar
    switch day.focus {
    case .now(let e, _):
      event = e
      eyebrow = String(localized: "Now")
      big = Say.counts(e.end, from: day.now) ? .left(Say.minutes(from: day.now, to: e.end)) : .until(Say.time(e.end, cal))
      time = nil
    case .next(let e, let tomorrow):
      event = e
      eyebrow = tomorrow ? String(localized: "Tomorrow") : String(localized: "Next")
      if !tomorrow, Say.counts(e.start, from: day.now) {
        big = .startsIn(Say.minutes(from: day.now, to: e.start))
        time = Say.span(e.start, e.end, cal)
      } else {
        big = .at(Say.time(e.start, cal))
        time = e.end > e.start ? String(localized: "Until \(Say.time(e.end, cal))") : nil
      }
    default:
      return nil
    }
  }
}

/** The top of Next Up: what it's about, the big line, then the event. Used alone small, and in medium Today. */
struct FocusBlock: View {
  var day: WidgetDay
  var size: CGFloat = 34
  var titleLines = 2
  var titleFont: Font = .headline

  var body: some View {
    if let w = FocusWords(day) {
      VStack(alignment: .leading, spacing: 2) {
        HStack(spacing: 6) {
          Mark(color: w.event.color, tentative: w.event.tentative, height: 11)
          Text(w.eyebrow)
            .font(.caption.weight(.semibold))
            .foregroundStyle(.secondary)
            .lineLimit(1)
        }
        BigLine(kind: w.big, size: size).padding(.top, 1)
        Text(w.event.title)
          .font(titleFont)
          .foregroundStyle(w.event.tentative ? .secondary : .primary)
          .lineLimit(titleLines)
          .privacySensitive()
        if let time = w.time {
          Text(time)
            .font(.caption.weight(.medium))
            .monospacedDigit()
            .foregroundStyle(.secondary)
            .lineLimit(1)
            .minimumScaleFactor(0.8)
        }
      }
      .accessibilityElement(children: .combine)
    } else if day.focus == .unknown {
      Quiet(symbol: "calendar", title: String(localized: "Open Tern"), detail: String(localized: "to see your day"))
    }
  }
}

/** A calm word when there's nothing to show, with a symbol, never an error's red. */
struct Quiet: View {
  var symbol: String
  var title: String
  var detail: String?

  var body: some View {
    VStack(alignment: .leading, spacing: 3) {
      Image(systemName: symbol)
        .font(.title3)
        .foregroundStyle(.secondary)
        .padding(.bottom, 4)
      Text(title).font(.headline).lineLimit(2)
      if let detail { Text(detail).font(.subheadline).foregroundStyle(.secondary).lineLimit(2) }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .accessibilityElement(children: .combine)
  }
}

/** The tern at rest at the water's edge: a free evening, a clear day, an empty inbox, an unpaired phone. */
struct RestScene: View {
  var title: String
  var detail: String?
  var sun = true
  var artHeight: CGFloat? = nil
  var detailLines = 2

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      Spacer(minLength: 0)
      TernArt(sun: sun)
        .frame(maxWidth: .infinity, maxHeight: artHeight)
        .padding(.horizontal, -6)
        .padding(.bottom, 4)
      Text(title).font(.headline).lineLimit(1).minimumScaleFactor(0.75)
      if let detail {
        Text(detail)
          .font(.caption.weight(.medium))
          .foregroundStyle(.secondary)
          .lineLimit(detailLines)
          .privacySensitive()
      }
    }
    .accessibilityElement(children: .combine)
  }
}

/** "Tomorrow at 9:00": the first timed event tomorrow, by its time alone. */
func tomorrowLine(_ day: WidgetDay) -> String? {
  guard let first = day.tomorrow?.first(where: { !$0.allDay }) else { return nil }
  return String(localized: "Tomorrow at \(Say.time(first.start, day.calendar))")
}

struct NextUpSmall: View {
  var day: WidgetDay
  /** Beside Today medium's list, which already names the day's all-day events. */
  var besideList = false

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      switch day.focus {
      case .clear(let allDay):
        // an all-day event isn't an empty day: say there's nothing timed, and name it once
        RestScene(
          title: allDay.isEmpty ? String(localized: "A clear day") : String(localized: "No timed events"),
          detail: besideList ? tomorrowLine(day) : allDay.first?.title ?? tomorrowLine(day)
        )
      case .done:
        RestScene(title: String(localized: "Nothing else today"), detail: tomorrowLine(day), sun: false)
      default:
        FocusBlock(day: day, size: 34, titleLines: 2)
        Spacer(minLength: 0)
        if day.calendarFreshness == .fresh, let then {
          Text(then).font(.caption.weight(.medium)).monospacedDigit().foregroundStyle(.secondary).lineLimit(1)
        }
      }
      AsOf(freshness: day.calendarFreshness, now: day.now, calendar: day.calendar)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
  }

  /** "Then 12:30": when the one after starts. Its name would only ever fit clipped here. */
  private var then: String? {
    let after: DayEvent?
    switch day.focus {
    case .now(_, let next): after = next
    case .next(let e, false): after = day.remaining.first { $0.start > e.start }
    default: after = nil
    }
    return after.map { String(localized: "Then \(Say.time($0.start, day.calendar))") }
  }
}

// MARK: - Today

/** The events after the one Next Up shows: what's left of today, all-day ones first. */
func laterToday(_ day: WidgetDay) -> [DayEvent] {
  var skip: String?
  switch day.focus {
  case .now(let e, _), .next(let e, false): skip = e.id
  default: break
  }
  return day.allDayToday + day.remaining.filter { $0.id != skip }
}

struct TodayMedium: View {
  var day: WidgetDay

  var body: some View {
    GeometryReader { g in
      HStack(alignment: .top, spacing: Self.gap) {
        focus
          // the list's names need the room more than the big line does, which scales down
          .frame(width: listed ? (g.size.width - Self.gap) * 0.38 : g.size.width, alignment: .topLeading)
          .frame(maxHeight: .infinity, alignment: .topLeading)
        if listed { list }
      }
    }
  }

  private static let gap: CGFloat = 12
  /** Enough for "12:30" and "All day", or a 12-hour "12:30 PM" scaled a little: the rest goes to the names. */
  private static let timeWidth: CGFloat = twelveHour ? 46 : 40
  private static let twelveHour = DateFormatter.dateFormat(fromTemplate: "j", options: 0, locale: .current)?.contains("a") ?? false
  private var listed: Bool { day.today != nil && !resting }

  private var focus: some View {
    VStack(alignment: .leading, spacing: 0) {
      switch day.focus {
      case .done, .clear:
        NextUpSmall(day: day, besideList: listed)
      default:
        // the event in larger type than small's: medium has the height for it
        FocusBlock(day: day, size: 36, titleLines: 2, titleFont: .title3.weight(.semibold))
        Spacer(minLength: 0)
        AsOf(freshness: day.calendarFreshness, now: day.now, calendar: day.calendar)
      }
    }
  }

  private var list: some View {
    VStack(alignment: .leading, spacing: 9) {
      Text(Say.weekday(day.now, day.calendar))
        .font(.caption.weight(.semibold))
        .foregroundStyle(.secondary)
        .lineLimit(1)
      if later.isEmpty {
        Text("Nothing else today")
          .font(.subheadline.weight(.medium))
          .foregroundStyle(.secondary)
      } else {
        // as many rows as fit the type size, the rest counted
        ViewThatFits(in: .vertical) {
          rows(limit: 4)
          rows(limit: 3)
          rows(limit: 2)
          rows(limit: 1)
        }
      }
      Spacer(minLength: 0)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
  }

  private var later: [DayEvent] { laterToday(day) }

  @ScaledMetric(relativeTo: .subheadline) private var rowStep: CGFloat = 26

  /** Done or clear: the left side already says so, with the tern. */
  private var resting: Bool {
    switch day.focus {
    case .done, .clear: return later.isEmpty
    default: return false
    }
  }

  private func rows(limit: Int) -> some View {
    let shown = later.count > limit ? max(limit - 1, 1) : limit
    return VStack(alignment: .leading, spacing: 6) {
      ForEach(later.prefix(shown)) { e in
        Link(destination: WidgetLink.event(e)) { EventRow(event: e, day: day, timeWidth: Self.timeWidth).foregroundStyle(Color.primary) }
          // a few rows spread down the height they have, up to a comfortable step, rather than bunching at the top
          .frame(maxHeight: rowStep, alignment: .top)
      }
      if later.count > shown {
        Text("\(later.count - shown) more")
          .font(.caption.weight(.medium))
          .foregroundStyle(.secondary)
          .padding(.leading, EventRow.nameInset(Self.timeWidth))
      }
    }
  }
}

/**
 * The whole day, flat on the widget's own surface: the date, the ribbon, what's next with its countdown on the right
 * where the eye lands, the rest of today as a list, and tomorrow's first event at the foot.
 */
struct TodayLarge: View {
  var day: WidgetDay

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack(alignment: .firstTextBaseline, spacing: 6) {
        Text(Say.weekday(day.now, day.calendar)).font(.title3.weight(.bold))
        Text(Say.dayMonth(day.now, day.calendar)).font(.title3).foregroundStyle(.secondary)
        Spacer(minLength: 0)
      }
      .lineLimit(1)
      .minimumScaleFactor(0.8)
      .accessibilityAddTraits(.isHeader)

      if day.today != nil, !day.timedToday.isEmpty {
        DayRibbon(day: day).padding(.top, 12)
      }

      switch day.focus {
      case .unknown:
        FocusBlock(day: day).padding(.top, 16)
        Spacer(minLength: 0)
      case .done, .clear:
        if !day.allDayToday.isEmpty { rows(day.allDayToday, limit: 3).padding(.top, 16) }
        Spacer(minLength: 0)
        RestScene(
          title: !day.timedToday.isEmpty ? String(localized: "Nothing else today")
            : day.allDayToday.isEmpty ? String(localized: "A clear day") : String(localized: "No timed events"),
          sun: day.timedToday.isEmpty,
          artHeight: 110
        )
      default:
        if let w = FocusWords(day) {
          Link(destination: WidgetLink.event(w.event)) { focusRow(w).foregroundStyle(Color.primary) }
            .padding(.top, 18)
        }
        let later = laterToday(day)
        if !later.isEmpty {
          Divider().padding(.vertical, 12)
          // as many rows as fit the type size, the rest counted
          ViewThatFits(in: .vertical) {
            rows(later, limit: 5)
            rows(later, limit: 4)
            rows(later, limit: 3)
            rows(later, limit: 2)
            // at the largest type sizes, fewer still rather than running into the edges
            rows(later, limit: 1)
            Color.clear.frame(height: 0)
          }
          .layoutPriority(1)
        }
        Spacer(minLength: 0)
      }
      footer.padding(.top, 8)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    // past this the date, ribbon, next event and footer alone outgrow the widget, whatever the rows
    .dynamicTypeSize(...DynamicTypeSize.accessibility2)
  }

  /** Eyebrow, name and the one time left of the countdown. */
  private func focusRow(_ w: FocusWords) -> some View {
    HStack(alignment: .lastTextBaseline, spacing: 10) {
      VStack(alignment: .leading, spacing: 2) {
        HStack(spacing: 6) {
          Mark(color: w.event.color, tentative: w.event.tentative, height: 11)
          Text(w.eyebrow).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
        }
        Text(w.event.title)
          .font(.title3.weight(.semibold))
          .multilineTextAlignment(.leading)
          .foregroundStyle(w.event.tentative ? .secondary : .primary)
          .lineLimit(2)
          .privacySensitive()
        if let time = w.time {
          Text(time).font(.caption.weight(.medium)).monospacedDigit().foregroundStyle(.secondary).lineLimit(1)
        }
      }
      .layoutPriority(1)
      Spacer(minLength: 0)
      BigLine(kind: w.big, size: 32).fixedSize()
    }
    .accessibilityElement(children: .combine)
  }

  private func rows(_ events: [DayEvent], limit: Int) -> some View {
    let shown = events.count > limit ? limit - 1 : limit
    return VStack(alignment: .leading, spacing: 10) {
      ForEach(events.prefix(shown)) { e in
        Link(destination: WidgetLink.event(e)) { EventRow(event: e, day: day, timeWidth: 52).foregroundStyle(Color.primary) }
      }
      if events.count > shown {
        Text("\(events.count - shown) more today")
          .font(.caption.weight(.medium))
          .foregroundStyle(.secondary)
          .padding(.leading, EventRow.nameInset(52))
      }
    }
  }

  /** Tomorrow's first event (unless Next Up already is it) and, when it applies, how old this is. */
  private var footer: some View {
    HStack(alignment: .firstTextBaseline, spacing: 8) {
      if let line = tomorrowLine(day), let first = tomorrowFirst {
        Link(destination: WidgetLink.day(first.start, day.calendar)) {
          HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text(line).monospacedDigit()
            Text(first.title).privacySensitive()
          }
          .font(.caption.weight(.medium))
          .foregroundStyle(Color.secondary)
          .lineLimit(1)
        }
      }
      Spacer(minLength: 0)
      AsOf(freshness: day.calendarFreshness, now: day.now, calendar: day.calendar)
    }
  }

  private var tomorrowFirst: DayEvent? {
    if case .next(_, true) = day.focus { return nil }
    return day.tomorrow?.first { !$0.allDay }
  }
}

/**
 * Today at a glance: the day as a strip, each event a block in its calendar's colour, what's past dimmed and a
 * hairline at now. Not a timetable: it shows how full the day is and where the gaps are. It spans 8:00 to 20:00,
 * stretched to whole hours that take in every event and now, and its hours follow the phone's 12/24-hour setting.
 */
struct DayRibbon: View {
  var day: WidgetDay
  @Environment(\.ternMonochrome) private var mono
  /** The hour labels' line, growing with the type size so large text isn't cut off. */
  @ScaledMetric(relativeTo: .caption2) private var labelHeight: CGFloat = 14

  var body: some View {
    let r = Self.range(day)
    let from = r.lowerBound
    let span = max(r.upperBound.timeIntervalSince(from), 3600)
    let hours = Self.labels(r, calendar: day.calendar)
    VStack(spacing: 4) {
      GeometryReader { g in
        let w = g.size.width, h = g.size.height
        let x: (Date) -> CGFloat = { CGFloat(min(max($0.timeIntervalSince(from) / span, 0), 1)) * w }
        ZStack(alignment: .leading) {
          RoundedRectangle(cornerRadius: 6).fill(.fill.tertiary)
          ForEach(day.timedToday) { e in
            let a = x(e.start), b = x(e.end)
            block(e)
              .frame(width: max(b - a - 2, 3), height: h - 6)
              .offset(x: a + 1)
          }
          Capsule()
            .fill(Theme.accent)
            .frame(width: 2, height: h + 6)
            .offset(x: x(day.now) - 1)
            .widgetAccentable()
        }
      }
      .frame(height: 24)
      GeometryReader { g in
        ZStack(alignment: .topLeading) {
          ForEach(hours, id: \.self) { d in
            let f = d.timeIntervalSince(from) / span
            let label = Text(Say.hour(d, day.calendar))
              .font(.caption2.weight(.medium))
              .monospacedDigit()
              .foregroundStyle(.secondary)
              .fixedSize()
            // the two ends sit inside the ribbon, the rest centred on their hour
            if f <= 0 {
              label.frame(width: g.size.width, alignment: .leading)
            } else if f >= 1 {
              label.frame(width: g.size.width, alignment: .trailing)
            } else {
              // a zero-wide box centres the label on its leading edge, top-aligned like the two ends
              label.frame(width: 0).offset(x: CGFloat(f) * g.size.width)
            }
          }
        }
      }
      .frame(height: labelHeight)
    }
    .accessibilityElement()
    .accessibilityLabel(String(localized: "\(day.remaining.count) events left today"))
  }

  /** Whole hours: from 8:00, or the first event or now if earlier, to 20:00, or the last event's end or now if later. */
  static func range(_ day: WidgetDay) -> ClosedRange<Date> {
    let cal = day.calendar
    let start = cal.startOfDay(for: day.now)
    let end = cal.date(byAdding: .day, value: 1, to: start) ?? start.addingTimeInterval(86_400)
    func hour(_ h: Int) -> Date { cal.date(bySettingHour: h, minute: 0, second: 0, of: start) ?? start }
    func floorHour(_ d: Date) -> Date { cal.dateInterval(of: .hour, for: d)?.start ?? d }
    func ceilHour(_ d: Date) -> Date {
      let f = floorHour(d)
      return f == d ? d : (cal.date(byAdding: .hour, value: 1, to: f) ?? d)
    }
    let events = day.timedToday
    var from = hour(8), to = hour(20)
    if let first = events.map(\.start).min() { from = min(from, floorHour(max(first, start))) }
    if let last = events.map(\.end).max() { to = max(to, ceilHour(min(last, end))) }
    from = min(from, floorHour(day.now))
    to = max(to, min(end, ceilHour(day.now.addingTimeInterval(1))))
    return from...max(to, from.addingTimeInterval(3600))
  }

  /** Every third hour across a day of up to 15 hours, every fourth across a longer one. */
  static func labels(_ r: ClosedRange<Date>, calendar cal: Calendar) -> [Date] {
    let hours = Int((r.upperBound.timeIntervalSince(r.lowerBound) / 3600).rounded())
    let step = hours > 15 ? 4 : 3
    return stride(from: 0, through: hours, by: step).compactMap { cal.date(byAdding: .hour, value: $0, to: r.lowerBound) }
  }

  @ViewBuilder private func block(_ e: DayEvent) -> some View {
    let past = e.end <= day.now
    let c = mono ? Color.primary : Theme.mark(e.color)
    if e.tentative {
      RoundedRectangle(cornerRadius: 4).strokeBorder(c.opacity(past ? 0.35 : 0.9), lineWidth: 1.4)
    } else {
      RoundedRectangle(cornerRadius: 4).fill(c.opacity(past ? 0.3 : (mono ? 0.7 : 1)))
    }
  }
}

// MARK: - Unread

struct UnreadSmall: View {
  var unread: Int?
  var day: WidgetDay

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      Label("Inbox", systemImage: "tray")
        .font(.caption.weight(.semibold))
        .foregroundStyle(.secondary)
      if let unread, unread > 0 {
        Spacer(minLength: 0)
        Text(Say.count(unread))
          .font(.system(size: 52, weight: .semibold))
          .monospacedDigit()
          .lineLimit(1)
          .minimumScaleFactor(0.5)
          .widgetAccentable()
        Text("Unread")
          .font(.subheadline.weight(.medium))
          .foregroundStyle(.secondary)
      } else if unread == 0 {
        RestScene(title: String(localized: "All Caught Up"))
      } else {
        Spacer(minLength: 0)
        Text("Open Tern").font(.headline)
        Text("to count your mail").font(.subheadline).foregroundStyle(.secondary)
      }
      AsOf(freshness: day.mailFreshness, now: day.now, calendar: day.calendar).padding(.top, 2)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .accessibilityElement(children: .combine)
    .accessibilityLabel(a11y)
  }

  private var a11y: String {
    guard let unread else { return String(localized: "Inbox: open Tern to count your mail") }
    return unread == 0 ? String(localized: "Inbox: all caught up") : String(localized: "Inbox: \(unread) unread")
  }
}

// MARK: - Not paired

/** Nothing is kept until Tern is paired, and nothing is kept after it's unpaired. */
struct Unpaired: View {
  var size: TernSize

  var body: some View {
    switch size {
    case .inline:
      Label("Pair Tern", systemImage: "link")
    case .circular, .rectangular:
      VStack(spacing: 2) {
        Image(systemName: "link").font(.headline)
        if size == .rectangular { Text("Open Tern to pair").font(.caption) }
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity)
    default:
      RestScene(
        title: String(localized: "Pair Tern"),
        detail: String(localized: "Open Tern on this iPhone to see your day and mail here."),
        sun: false,
        artHeight: size == .small ? 52 : 70,
        detailLines: size == .small ? 3 : 2
      )
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomLeading)
    }
  }
}
