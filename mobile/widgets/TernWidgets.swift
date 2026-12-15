#if os(iOS)
import AppIntents
import SwiftUI
import WidgetKit

/**
 * Tern's widgets: Next Up (what's next, and how long until it), Today (the rest of the day) and Unread (the Inbox's
 * count). Each opens the place it shows. The app writes the snapshot (WidgetStore, from the TernWidgets module); the
 * widgets only read it.
 */
@main
struct TernWidgetBundle: WidgetBundle {
  var body: some Widget {
    NextUpWidget()
    TodayWidget()
    UnreadWidget()
  }
}

// MARK: - Timeline

struct TernEntry: TimelineEntry {
  var date: Date
  /** nil: not paired (or the snapshot can't be read), so nothing of anyone's is shown. */
  var snapshot: WidgetSnapshot?
  /** Event names on the Lock Screen: off unless the widget is set to show them. */
  var namesOnLock = false

  var day: WidgetDay? { snapshot.map { WidgetDay(snapshot: $0, now: date) } }
}

enum TernTimeline {
  static func read() -> WidgetSnapshot? { WidgetSnapshot.decode(WidgetStore.read()) }

  static func entries(now: Date = .now, namesOnLock: Bool = false, ticks: Bool = true) -> Timeline<TernEntry> {
    let snapshot = read()
    let dates = WidgetSchedule.dates(for: snapshot, now: now, ticks: ticks)
    let entries = dates.map { TernEntry(date: $0, snapshot: snapshot, namesOnLock: namesOnLock) }
    return Timeline(entries: entries, policy: .after(WidgetSchedule.reload(after: dates, now: now)))
  }

  /** The gallery's picture: a plausible morning, never the person's own data. */
  static var sample: TernEntry {
    TernEntry(date: .now, snapshot: SampleDay.snapshot(now: .now))
  }
}

struct DayProvider: TimelineProvider {
  func placeholder(in context: Context) -> TernEntry { TernTimeline.sample }
  func getSnapshot(in context: Context, completion: @escaping (TernEntry) -> Void) {
    completion(context.isPreview ? TernTimeline.sample : TernEntry(date: .now, snapshot: TernTimeline.read()))
  }
  func getTimeline(in context: Context, completion: @escaping (Timeline<TernEntry>) -> Void) {
    completion(TernTimeline.entries())
  }
}

/** Next Up's one setting: whether the Lock Screen may show event names. */
struct NextUpIntent: WidgetConfigurationIntent {
  static let title: LocalizedStringResource = "Next Up"
  static let description = IntentDescription("Your next event and how long until it.")

  @Parameter(title: "Show Event Names on Lock Screen", default: false)
  var namesOnLock: Bool
}

struct NextUpProvider: AppIntentTimelineProvider {
  func placeholder(in context: Context) -> TernEntry { TernTimeline.sample }
  func snapshot(for configuration: NextUpIntent, in context: Context) async -> TernEntry {
    context.isPreview ? TernTimeline.sample : TernEntry(date: .now, snapshot: TernTimeline.read(), namesOnLock: configuration.namesOnLock)
  }
  func timeline(for configuration: NextUpIntent, in context: Context) async -> Timeline<TernEntry> {
    TernTimeline.entries(namesOnLock: configuration.namesOnLock)
  }
}

struct UnreadProvider: TimelineProvider {
  func placeholder(in context: Context) -> TernEntry { TernTimeline.sample }
  func getSnapshot(in context: Context, completion: @escaping (TernEntry) -> Void) {
    completion(context.isPreview ? TernTimeline.sample : TernEntry(date: .now, snapshot: TernTimeline.read()))
  }
  func getTimeline(in context: Context, completion: @escaping (Timeline<TernEntry>) -> Void) {
    // the count changes only when the app writes (which reloads); the one change by time is "as of" appearing
    let t = TernTimeline.entries(ticks: false)
    completion(Timeline(entries: t.entries, policy: .never))
  }
}

// MARK: - Widgets

struct NextUpWidget: Widget {
  var body: some WidgetConfiguration {
    AppIntentConfiguration(kind: "dev.wynn.tern.next-up", intent: NextUpIntent.self, provider: NextUpProvider()) { entry in
      TernFrame(entry: entry) { day, size in NextUpFace(day: day, size: size, namesOnLock: entry.namesOnLock) }
    }
    .configurationDisplayName("Next Up")
    .description("Your next event and how long until it.")
    .supportedFamilies([.systemSmall, .accessoryRectangular, .accessoryCircular, .accessoryInline])
  }
}

struct TodayWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "dev.wynn.tern.today", provider: DayProvider()) { entry in
      TernFrame(entry: entry) { day, size in
        switch size {
        case .large: TodayLarge(day: day)
        default: TodayMedium(day: day)
        }
      }
    }
    .configurationDisplayName("Today")
    .description("What's next, and the rest of your day.")
    .supportedFamilies([.systemMedium, .systemLarge])
  }
}

struct UnreadWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "dev.wynn.tern.unread", provider: UnreadProvider()) { entry in
      TernFrame(entry: entry, link: WidgetLink.inbox) { day, size in UnreadFace(day: day, size: size) }
    }
    .configurationDisplayName("Unread")
    .description("Unread mail in your Inbox.")
    .supportedFamilies([.systemSmall, .accessoryCircular, .accessoryInline])
  }
}

// MARK: - The frame every face sits in

/** The background, the tap, monochrome rendering and the unpaired state, the same for every widget. */
struct TernFrame<Face: View>: View {
  var entry: TernEntry
  var link: URL?
  var face: (WidgetDay, TernSize) -> Face

  init(entry: TernEntry, link: URL? = nil, @ViewBuilder face: @escaping (WidgetDay, TernSize) -> Face) {
    self.entry = entry
    self.link = link
    self.face = face
  }

  @Environment(\.widgetFamily) private var family
  @Environment(\.widgetRenderingMode) private var mode

  var body: some View {
    Group {
      if let day = entry.day {
        let inbox = link == WidgetLink.inbox
        let freshness = inbox ? day.mailFreshness : day.calendarFreshness
        if family.isAccessory && freshness != .fresh {
          refresh(day, freshness: freshness, inbox: inbox)
        } else {
          face(day, size)
        }
      } else {
        Unpaired(size: size)
      }
    }
    .environment(\.ternMonochrome, mode != .fullColor)
    .widgetURL(link ?? defaultLink)
    .containerBackground(for: .widget) {
      if family.isAccessory { Color.clear } else { Color(uiColor: .secondarySystemGroupedBackground) }
    }
  }

  @ViewBuilder private func refresh(_ day: WidgetDay, freshness: Freshness, inbox: Bool) -> some View {
    let offline = if case .offline = freshness { true } else { false }
    let symbol = offline ? "wifi.slash" : "arrow.clockwise"
    let title: LocalizedStringKey = offline
      ? (inbox ? "Inbox offline" : "Calendar offline")
      : (inbox ? "Refresh Inbox" : "Refresh Calendar")
    switch family {
    case .accessoryCircular:
      Image(systemName: symbol).font(.title2).accessibilityLabel(Text(title))
    case .accessoryRectangular:
      VStack(alignment: .leading) {
        Text(title).font(.headline)
        AsOf(freshness: freshness, now: day.now, calendar: day.calendar)
      }
    default:
      Label(title, systemImage: symbol)
    }
  }

  private var size: TernSize {
    switch family {
    case .systemSmall: .small
    case .systemMedium: .medium
    case .systemLarge, .systemExtraLarge: .large
    case .accessoryRectangular: .rectangular
    case .accessoryCircular: .circular
    case .accessoryInline: .inline
    default: .small
    }
  }

  /** Where a tap outside any row goes: the event Next Up shows, else the day it's about. */
  private var defaultLink: URL {
    guard let day = entry.day else { return WidgetLink.today }
    if family.isAccessory && day.calendarFreshness != .fresh { return WidgetLink.today }
    switch day.focus {
    case .now(let e, _), .next(let e, _): return family == .systemSmall || family.isAccessory ? WidgetLink.event(e) : WidgetLink.today
    default: return WidgetLink.today
    }
  }
}

extension WidgetFamily {
  var isAccessory: Bool { self == .accessoryCircular || self == .accessoryRectangular || self == .accessoryInline }
}

// MARK: - Next Up on each surface

struct NextUpFace: View {
  var day: WidgetDay
  var size: TernSize
  var namesOnLock: Bool

  var body: some View {
    switch size {
    case .rectangular: NextUpRectangular(day: day, names: namesOnLock)
    case .circular: NextUpCircular(day: day)
    case .inline: NextUpInline(day: day, names: namesOnLock)
    default: NextUpSmall(day: day)
    }
  }
}

/**
 * The Lock Screen's Next Up: the time in big type, phrased so it can't be misread ("In 25 min", "Next at 14:00",
 * "25 min left"); the name only when the widget's set to show it, and even then hidden while the phone is locked.
 * Each time appears once.
 */
struct NextUpRectangular: View {
  var day: WidgetDay
  var names: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      switch day.focus {
      case .unknown:
        Label("Tern", systemImage: "calendar").font(.headline)
        Text("Open Tern to see your day").foregroundStyle(.secondary)
      case .now(let e, let next):
        let end = Say.time(e.end, day.calendar)
        if Say.counts(e.end, from: day.now) {
          Text("\(Say.durationPlain(minutes: Say.minutes(from: day.now, to: e.end))) left").font(.headline).widgetAccentable()
          // "left" already says it's on now; its end would be the same moment said twice
          if names { Text(e.title).privacySensitive() }
        } else {
          Text("Now until \(end)").font(.headline).widgetAccentable()
          if names { Text(e.title).privacySensitive() }
        }
        if let next { Text("Then \(Say.time(next.start, day.calendar))").foregroundStyle(.secondary) }
      case .next(let e, let tomorrow):
        let at = Say.time(e.start, day.calendar)
        let counting = !tomorrow && Say.counts(e.start, from: day.now)
        Group {
          if tomorrow {
            Text("Tomorrow at \(at)")
          } else if counting {
            Text("In \(Say.durationPlain(minutes: Say.minutes(from: day.now, to: e.start)))")
          } else {
            Text("Next at \(at)")
          }
        }
        .font(.headline)
        .widgetAccentable()
        if names { Text(e.title).privacySensitive() }
        if counting {
          Text(Say.span(e.start, e.end, day.calendar)).foregroundStyle(.secondary)
        } else if e.end > e.start {
          Text("Until \(Say.time(e.end, day.calendar))").foregroundStyle(.secondary)
        }
      case .done:
        Text("Nothing else today").font(.headline)
        if let line = tomorrowLine(day) { Text(line).foregroundStyle(.secondary) }
      case .clear(let allDay):
        Text(allDay.isEmpty ? "A clear day" : "No timed events").font(.headline)
        if let line = tomorrowLine(day) { Text(line).foregroundStyle(.secondary) }
      }
    }
    .font(.subheadline)
    .monospacedDigit()
    .lineLimit(1)
    .minimumScaleFactor(0.8)
    .frame(maxWidth: .infinity, alignment: .leading)
    .accessibilityElement(children: .combine)
  }
}

struct NextUpCircular: View {
  var day: WidgetDay

  var body: some View {
    switch day.focus {
    case .next(let e, false) where Say.counts(e.start, from: day.now):
      let m = Say.minutes(from: day.now, to: e.start)
      Gauge(value: Double(60 - m), in: 0...60) {
        Image(systemName: "calendar")
      } currentValueLabel: {
        VStack(spacing: -2) {
          Text("\(m)").font(.title3.weight(.semibold)).monospacedDigit()
          Text("min").font(.system(size: 9, weight: .semibold))
        }
      }
      .gaugeStyle(.accessoryCircularCapacity)
      .widgetAccentable()
      .accessibilityLabel("Next event in \(Say.durationPlain(minutes: m))")
    case .now(let e, _) where Say.counts(e.end, from: day.now):
      let total = max(e.end.timeIntervalSince(e.start), 60)
      Gauge(value: min(max(day.now.timeIntervalSince(e.start) / total, 0), 1)) {
        Image(systemName: "calendar")
      } currentValueLabel: {
        VStack(spacing: -2) {
          Text("\(Say.minutes(from: day.now, to: e.end))").font(.title3.weight(.semibold)).monospacedDigit()
          Text("left").font(.system(size: 9, weight: .semibold))
        }
      }
      .gaugeStyle(.accessoryCircularCapacity)
      .accessibilityLabel("Now, \(Say.durationPlain(minutes: Say.minutes(from: day.now, to: e.end))) left")
    case .next(let e, _), .now(let e, _):
      let at = day.focus.isNow ? e.end : e.start
      VStack(spacing: 0) {
        Image(systemName: "calendar").font(.system(size: 12, weight: .semibold))
        Text(Say.time(at, day.calendar))
          .font(.body.weight(.semibold))
          .monospacedDigit()
          .minimumScaleFactor(0.6)
          .lineLimit(1)
      }
      .padding(6)
      .accessibilityLabel(day.focus.isNow ? String(localized: "Now, until \(Say.time(at, day.calendar))") : String(localized: "Next event at \(Say.time(at, day.calendar))"))
    case .unknown:
      Image(systemName: "calendar").font(.title2)
    case .done, .clear:
      Image(systemName: "checkmark").font(.title2.weight(.semibold))
        .accessibilityLabel("Nothing else today")
    }
  }
}

struct NextUpInline: View {
  var day: WidgetDay
  var names: Bool

  var body: some View {
    switch day.focus {
    case .next(let e, let tomorrow):
      let at = Say.time(e.start, day.calendar)
      if names {
        Label { Text("\(at) \(e.title)").privacySensitive() } icon: { Image(systemName: "calendar") }
      } else if tomorrow {
        Label("Tomorrow at \(at)", systemImage: "calendar")
      } else if Say.counts(e.start, from: day.now) {
        Label("Next in \(Say.durationPlain(minutes: Say.minutes(from: day.now, to: e.start)))", systemImage: "calendar")
      } else {
        Label("Next at \(at)", systemImage: "calendar")
      }
    case .now(let e, _):
      if Say.counts(e.end, from: day.now) {
        Label("\(Say.durationPlain(minutes: Say.minutes(from: day.now, to: e.end))) left", systemImage: "calendar")
      } else {
        Label("Now until \(Say.time(e.end, day.calendar))", systemImage: "calendar")
      }
    case .done, .clear:
      Label("Nothing else today", systemImage: "calendar")
    case .unknown:
      Label("Tern", systemImage: "calendar")
    }
  }
}

// MARK: - Unread on each surface

struct UnreadFace: View {
  var day: WidgetDay
  var size: TernSize

  var body: some View {
    switch size {
    case .circular:
      ZStack {
        AccessoryWidgetBackground()
        VStack(spacing: 0) {
          Image(systemName: day.unread == 0 ? "envelope.open" : "envelope").font(.system(size: 13, weight: .semibold))
          if let n = day.unread, n > 0 {
            Text(Say.count(n)).font(.title3.weight(.semibold)).monospacedDigit().minimumScaleFactor(0.5).lineLimit(1)
          }
        }
        .padding(4)
      }
      .widgetAccentable()
      .accessibilityLabel(unreadLabel)
    case .inline:
      if let n = day.unread {
        Label(n == 0 ? "All Caught Up" : "\(Say.count(n)) unread", systemImage: "envelope")
      } else {
        Label("Inbox", systemImage: "envelope")
      }
    default:
      UnreadSmall(unread: day.unread, day: day)
    }
  }
}

extension UnreadFace {
  var unreadLabel: String {
    guard let n = day.unread else { return String(localized: "Inbox") }
    return n == 0 ? String(localized: "Inbox: all caught up") : String(localized: "Inbox: \(n) unread")
  }
}

#endif
