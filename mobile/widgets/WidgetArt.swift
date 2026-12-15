import SwiftUI

/**
 * The tern at rest at the water's edge, from mobile/assets/zero-unread/tern-*.svg, drawn as paths rather than
 * shipped as pictures: it stays sharp at every size, and in tinted and clear Home Screens it becomes one quiet shape
 * in the system's tint instead of a washed-out photo.
 */
struct TernArt: View {
  /** Draws the low sun behind the bird, as the app's zero-unread moment does. */
  var sun = false
  /** The horizon and the ripples under the bird. */
  var water = true

  @Environment(\.colorScheme) private var scheme
  @Environment(\.ternMonochrome) private var mono

  /** The SVG's view box: 40 44 170 70. */
  static let box = CGRect(x: 40, y: 44, width: 170, height: 70)
  static let aspect = box.width / box.height

  var body: some View {
    Canvas { ctx, size in
      let s = min(size.width / Self.box.width, size.height / Self.box.height)
      let dx = (size.width - Self.box.width * s) / 2 - Self.box.minX * s
      let dy = (size.height - Self.box.height * s) / 2 - Self.box.minY * s
      let t = CGAffineTransform(translationX: dx, y: dy).scaledBy(x: s, y: s)
      let p = mono ? Palette.mono : (scheme == .dark ? Palette.dark : Palette.light)
      func path(_ d: String, _ extra: CGAffineTransform = .identity) -> Path { SVGPath.parse(d).applying(extra.concatenating(t)) }
      func stroke(_ d: String, _ c: Color, _ w: CGFloat) {
        ctx.stroke(path(d), with: .color(c), style: StrokeStyle(lineWidth: w * s, lineCap: .round, lineJoin: .round))
      }

      if sun {
        var sky = ctx
        sky.clip(to: Path(CGRect(x: 0, y: 0, width: size.width, height: 97.4 * s + dy)))
        sky.fill(Path(ellipseIn: CGRect(x: 102 - 38, y: 97.4 - 38, width: 76, height: 76)).applying(t), with: .color(p.sun))
      }
      if water {
        let y = 97.4 * s + dy
        let line = Path(CGRect(x: 44 * s + dx, y: y - 0.4 * s, width: 162 * s, height: max(0.8 * s, 0.5)))
        ctx.fill(line, with: .linearGradient(
          Gradient(stops: [.init(color: p.water.opacity(0), location: 0), .init(color: p.water, location: 0.2), .init(color: p.water, location: 0.8), .init(color: p.water.opacity(0), location: 1)]),
          startPoint: CGPoint(x: 44 * s + dx, y: y), endPoint: CGPoint(x: 206 * s + dx, y: y)))
        for d in ["M92 101 H134", "M100 104.2 H122", "M106 107.4 H116"] { stroke(d, p.water, 0.8) }
      }
      stroke("M107.4 91.2 L107 97.1 M113.4 91 L113.6 97.1", p.beak, 1.5)
      stroke("M104.8 97.2 H107.8 M111 97.2 H114", p.beak, 1.2)

      let up = CGAffineTransform(translationX: 0, y: -2)
      ctx.fill(path("M150 81 L172 85.4 L152 84 Z", up), with: .color(p.wing))
      let body = path(Self.body, up)
      ctx.fill(body, with: .color(p.belly))
      var lit = ctx
      lit.clip(to: body)
      lit.fill(path(Self.body, CGAffineTransform(translationX: 1.4, y: -3.4).concatenating(up)), with: .color(p.white))
      let wing = path("M97 64 C102 60.6 107.5 61.2 111.5 63 C126 65 141 71 155 80 C159 82 163 83.6 167 85 C156 85.8 144 85.6 132 84.6 C118 83.4 106.5 79.6 101 73.6 C98.6 71 96.6 66.8 97 64 Z", up)
      ctx.fill(wing, with: .color(p.wing))
      ctx.fill(path("M141 75.4 C151 79 159.5 82 167 85 C158 85.7 149 85.6 140 84.8 C144 82.4 144 78.2 141 75.4 Z", up), with: .color(p.tip))
      let cap = path("M80 69 C80.5 59.5 88 54 96 55 C104 56 107.6 61 111 63.4 C103 63.4 95 65 88 67.8 C85.6 68.8 82.6 69.8 80.2 70.4 Z", up)
      ctx.fill(cap, with: .color(p.cap))
      ctx.stroke(path("M86.2 61.4 Q88.6 63.5 91 61.4", up), with: .color(p.eye), style: StrokeStyle(lineWidth: 0.9 * s, lineCap: .round))
      ctx.fill(path("M80.8 66.4 C75 67.2 70 68.2 62.8 70.2 C70 70.6 75 70.9 80.8 71.2 Z", up), with: .color(p.beak))
    }
    .aspectRatio(Self.aspect, contentMode: .fit)
    .accessibilityHidden(true)
  }

  static let body = "M80 69 C80 59 88 54 96 55 C104 56 107.5 61 111.5 63 C126 65 141 71 155 80 C143 86.5 131 92 116 93.6 C99 95 86 90 82.4 81.5 C80.4 77 79.6 73 80 69 Z"

  struct Palette {
    var white, belly, wing, tip, cap, eye, beak, water, sun: Color
    static let light = Palette(white: .init(hex: 0xFFFFFF), belly: .init(hex: 0xEBE6DD), wing: .init(hex: 0xC9CED2), tip: .init(hex: 0xA2A8AD), cap: .init(hex: 0x222426), eye: .init(hex: 0x8A8F93), beak: .init(hex: 0xD4553A), water: .init(hex: 0xE2DED6), sun: .init(hex: 0xF4E7D2))
    static let dark = Palette(white: .init(hex: 0xE6E4DE), belly: .init(hex: 0xC2BEB5), wing: .init(hex: 0x959CA1), tip: .init(hex: 0x71787D), cap: .init(hex: 0x2A2B2D), eye: .init(hex: 0x9A9EA2), beak: .init(hex: 0xDC6443), water: .init(hex: 0x3A352E), sun: .init(hex: 0x4A3A27))
    /** Tinted and clear Home Screens, and the Lock Screen: one ink at a few strengths, so the bird reads as a shape. */
    static let mono = Palette(white: .white.opacity(0.9), belly: .white.opacity(0.62), wing: .white.opacity(0.42), tip: .white.opacity(0.3), cap: .white.opacity(1), eye: .black.opacity(0.0), beak: .white.opacity(0.75), water: .white.opacity(0.3), sun: .white.opacity(0.12))
  }
}

/** Absolute M, L, H, V, C, Q and Z, which is all the tern's SVG uses. */
enum SVGPath {
  static func parse(_ d: String) -> Path {
    var path = Path()
    var tokens: [String] = []
    var current = ""
    for ch in d {
      if ch.isLetter {
        if !current.isEmpty { tokens.append(current); current = "" }
        tokens.append(String(ch))
      } else if ch == " " || ch == "," {
        if !current.isEmpty { tokens.append(current); current = "" }
      } else if ch == "-" && !current.isEmpty && current.last != "e" {
        tokens.append(current); current = "-"
      } else {
        current.append(ch)
      }
    }
    if !current.isEmpty { tokens.append(current) }

    var i = 0
    var cmd = "M"
    var pt = CGPoint.zero
    func num() -> CGFloat {
      defer { i += 1 }
      return i < tokens.count ? CGFloat(Double(tokens[i]) ?? 0) : 0
    }
    while i < tokens.count {
      if let c = tokens[i].first, c.isLetter { cmd = String(c); i += 1; if cmd == "Z" { path.closeSubpath(); continue } }
      switch cmd {
      case "M": pt = CGPoint(x: num(), y: num()); path.move(to: pt); cmd = "L"
      case "L": pt = CGPoint(x: num(), y: num()); path.addLine(to: pt)
      case "H": pt.x = num(); path.addLine(to: pt)
      case "V": pt.y = num(); path.addLine(to: pt)
      case "C":
        let c1 = CGPoint(x: num(), y: num()), c2 = CGPoint(x: num(), y: num())
        pt = CGPoint(x: num(), y: num())
        path.addCurve(to: pt, control1: c1, control2: c2)
      case "Q":
        let c1 = CGPoint(x: num(), y: num())
        pt = CGPoint(x: num(), y: num())
        path.addQuadCurve(to: pt, control: c1)
      default: i += 1
      }
    }
    return path
  }
}

extension Color {
  init(hex: UInt32, opacity: Double = 1) {
    self.init(.sRGB, red: Double((hex >> 16) & 0xFF) / 255, green: Double((hex >> 8) & 0xFF) / 255, blue: Double(hex & 0xFF) / 255, opacity: opacity)
  }

  /** A calendar's #rrggbb, or nil for anything else. */
  init?(css: String?) {
    guard var s = css?.trimmingCharacters(in: .whitespaces), s.hasPrefix("#") else { return nil }
    s.removeFirst()
    if s.count == 3 { s = s.map { "\($0)\($0)" }.joined() }
    guard s.count == 6, let v = UInt32(s, radix: 16) else { return nil }
    self.init(hex: v)
  }
}
