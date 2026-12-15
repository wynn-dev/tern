import SwiftUI
import WidgetKit

/** The sizes Tern draws, mapped from WidgetKit's families in TernWidgets.swift (kept apart so previews render anywhere). */
enum TernSize: String, CaseIterable {
  case small, medium, large, rectangular, circular, inline
}

// MARK: - Pieces

/** "25 min" with the number large and the unit smaller, as one piece of text. */
struct Countdown: View {
  var minutes: Int
  var size: CGFloat = 34

  var body: some View {
    Text(styled)
      .foregroundStyle(Theme.accent)
      .monospacedDigit()
      .lineLimit(1)
      .minimumScaleFactor(0.6)
      .widgetAccentable()
  }

  private var styled: AttributedString {
    var s = Say.duration(minutes: minutes)
    s.font = .system(size: size, weight: .semibold, design: .rounded)
    for run in s.runs where run.measurement == .unit {
      s[run.range].font = .system(size: size * 0.5, weight: .semibold, design: .rounded)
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
      .foregroundStyle(.tertiary)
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

/** The top of Next Up: what it is about, then the countdown, then the event. Used alone small, and in Today. */
struct FocusBlock: View {
  var day: WidgetDay
  var countdownSize: CGFloat = 34
  var titleLines = 2

  var body: some View {
    switch day.focus {
    case .unknown:
      Quiet(symbol: "calendar", title: String(localized: "Open Tern"), detail: String(localized: "to see your day"))
    case .now(let e, _):
      let until = Say.time(e.end, day.calendar)
      if Say.counts(e.end, from: day.now) {
        block(eyebrow: String(localized: "Now · until \(until)"), minutes: Say.minutes(from: day.now, to: e.end), suffix: String(localized: "left"), event: e, time: nil)
      } else {
        block(eyebrow: String(localized: "Now"), minutes: nil, suffix: nil, event: e, time: nil, big: String(localized: "until \(until)"))
      }
    case .next(let e, let tomorrow):
      let at = Say.time(e.start, day.calendar)
      let span = Say.span(e.start, e.end, day.calendar)
      if !tomorrow, Say.counts(e.start, from: day.now) {
        block(eyebrow: String(localized: "Next · \(at)"), minutes: Say.minutes(from: day.now, to: e.start), suffix: nil, event: e, time: span)
      } else {
        block(eyebrow: tomorrow ? String(localized: "Tomorrow") : String(localized: "Next"), minutes: nil, suffix: nil, event: e, time: span, big: at)
      }
    case .done, .clear:
      EmptyView()
    }
  }

  @ViewBuilder
  private func block(eyebrow: String, minutes: Int?, suffix: String?, event e: DayEvent, time: String?, big: String? = nil) -> some View {
    VStack(alignment: .leading, spacing: 2) {
      HStack(spacing: 6) {
        Mark(color: e.color, tentative: e.tentative, height: 11)
        Text(eyebrow)
          .font(.caption.weight(.semibold))
          .foregroundStyle(.secondary)
          .lineLimit(1)
          .minimumScaleFactor(0.8)
      }
      Group {
        if let minutes {
          HStack(alignment: .firstTextBaseline, spacing: 4) {
            Countdown(minutes: minutes, size: countdownSize)
            if let suffix {
              Text(suffix).font(.system(size: countdownSize * 0.5, weight: .semibold, design: .rounded)).foregroundStyle(.secondary)
            }
          }
        } else if let big {
          Text(big)
            .font(.system(size: countdownSize, weight: .semibold, design: .rounded))
            .monospacedDigit()
            .foregroundStyle(Theme.accent)
            .lineLimit(1)
            .minimumScaleFactor(0.6)
            .widgetAccentable()
        }
      }
      .padding(.top, 2)
      Text(e.title)
        .font(.headline)
        .foregroundStyle(e.tentative ? .secondary : .primary)
        .lineLimit(titleLines)
        .privacySensitive()
      if let time {
        Text(time)
          .font(.caption)
          .monospacedDigit()
          .foregroundStyle(.secondary)
          .lineLimit(1)
          .minimumScaleFactor(0.8)
      }
    }
    .accessibilityElement(children: .combine)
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

/** The tern at rest, with a line under it: a free evening, a clear day, an empty inbox. */
struct RestScene: View {
  var title: String
  var detail: String?
  var sun = true

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      Spacer(minLength: 0)
      TernArt(sun: sun)
        .frame(maxWidth: .infinity)
        .padding(.horizontal, -6)
      Text(title).font(.headline).lineLimit(1).minimumScaleFactor(0.8)
      if let detail {
        Text(detail).font(.caption).foregroundStyle(.secondary).lineLimit(2).privacySensitive()
      }
    }
    .accessibilityElement(children: .combine)
  }
}

struct NextUpSmall: View {
  var day: WidgetDay

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      switch day.focus {
      case .done, .clear:
        rest
      case .unknown:
        FocusBlock(day: day)
        Spacer(minLength: 0)
      default:
        FocusBlock(day: day, countdownSize: 34, titleLines: 2)
        Spacer(minLength: 0)
      }
      AsOf(freshness: day.calendarFreshness, now: day.now, calendar: day.calendar)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
  }

  @ViewBuilder private var rest: some View {
    if case .clear(let allDay) = day.focus {
      RestScene(title: String(localized: "A clear day"), detail: allDay.first?.title ?? tomorrowLine)
    } else {
      RestScene(title: String(localized: "Nothing else today"), detail: tomorrowLine, sun: false)
    }
  }

  private var tomorrowLine: String? {
    guard let first = day.tomorrow?.first(where: { !$0.allDay }) else { return nil }
    return String(localized: "Tomorrow \(Say.time(first.start, day.calendar)) · \(first.title)")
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
    HStack(alignment: .top, spacing: 14) {
      VStack(alignment: .leading, spacing: 0) {
        switch day.focus {
        case .done, .clear:
          NextUpSmall(day: day)
        default:
          FocusBlock(day: day, countdownSize: 32, titleLines: 3)
          Spacer(minLength: 0)
          AsOf(freshness: day.calendarFreshness, now: day.now, calendar: day.calendar)
        }
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)

      if day.today != nil, !later.isEmpty {
        VStack(alignment: .leading, spacing: 9) {
          Text(Say.weekday(day.now, day.calendar).uppercased())
            .font(.caption2.weight(.semibold))
            .foregroundStyle(.secondary)
            .tracking(0.6)
          ForEach(later.prefix(shown)) { e in
            Link(destination: WidgetLink.event(e)) { EventRow(event: e, day: day, timeWidth: 46) }
          }
          if later.count > shown {
            Text("\(later.count - shown) more")
              .font(.caption)
              .foregroundStyle(.tertiary)
              .padding(.leading, 54)
          }
          Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
      }
    }
  }

  private var later: [DayEvent] { laterToday(day) }
  private var shown: Int { later.count > 4 ? 3 : 4 }
}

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
      .padding(.bottom, 10)

      switch day.focus {
      case .unknown:
        FocusBlock(day: day)
        Spacer(minLength: 0)
      case .done, .clear:
        if !day.allDayToday.isEmpty { rows(day.allDayToday, limit: 3) }
        Spacer(minLength: 0)
        RestScene(title: day.timedToday.isEmpty ? String(localized: "A clear day") : String(localized: "Nothing else today"), detail: nil, sun: day.timedToday.isEmpty)
          .frame(maxHeight: 130)
        tomorrowSection
      default:
        Link(destination: focusLink) {
          FocusBlock(day: day, countdownSize: 38, titleLines: 2)
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(.fill.quaternary, in: .rect(cornerRadius: 14))
        }
        .padding(.bottom, 12)
        rows(laterToday(day), limit: tomorrowRows > 0 ? 5 - tomorrowRows : 6)
        Spacer(minLength: 0)
        tomorrowSection
      }
      AsOf(freshness: day.calendarFreshness, now: day.now, calendar: day.calendar).padding(.top, 6)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
  }

  private var focusLink: URL {
    switch day.focus {
    case .now(let e, _), .next(let e, _): return WidgetLink.event(e)
    default: return WidgetLink.today
    }
  }

  private var tomorrow: [DayEvent] { (day.tomorrow ?? []).filter { !$0.allDay } }
  private var tomorrowRows: Int {
    if case .next(_, true) = day.focus { return 0 }
    return min(2, tomorrow.count)
  }

  @ViewBuilder private func rows(_ events: [DayEvent], limit: Int) -> some View {
    VStack(alignment: .leading, spacing: 10) {
      ForEach(events.prefix(limit)) { e in
        Link(destination: WidgetLink.event(e)) { EventRow(event: e, day: day, timeWidth: 52) }
      }
      if events.count > limit {
        Text("\(events.count - limit) more today").font(.caption).foregroundStyle(.tertiary).padding(.leading, 60)
      }
    }
  }

  @ViewBuilder private var tomorrowSection: some View {
    if tomorrowRows > 0, let first = tomorrow.first {
      Link(destination: WidgetLink.day(first.start, day.calendar)) {
        VStack(alignment: .leading, spacing: 8) {
          Text("Tomorrow").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
          ForEach(tomorrow.prefix(tomorrowRows)) { e in EventRow(event: e, day: day, timeWidth: 52) }
        }
        .padding(.top, 12)
      }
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
      Spacer(minLength: 0)
      if let unread, unread > 0 {
        Text(Say.count(unread))
          .font(.system(size: 52, weight: .semibold, design: .rounded))
          .monospacedDigit()
          .lineLimit(1)
          .minimumScaleFactor(0.5)
          .widgetAccentable()
        Text("unread")
          .font(.subheadline.weight(.medium))
          .foregroundStyle(.secondary)
      } else if unread == 0 {
        TernArt(sun: true).padding(.horizontal, -6)
        Text("All read").font(.headline)
      } else {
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
    return unread == 0 ? String(localized: "Inbox: all read") : String(localized: "Inbox: \(unread) unread")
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
      VStack(alignment: .leading, spacing: 2) {
        Spacer(minLength: 0)
        TernArt(sun: false).padding(.horizontal, -6).frame(maxHeight: 64)
        Text("Pair Tern").font(.headline)
        Text("Open Tern on this iPhone to see your day and your mail here.")
          .font(.caption)
          .foregroundStyle(.secondary)
          .lineLimit(size == .small ? 3 : 2)
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomLeading)
      .accessibilityElement(children: .combine)
    }
  }
}
