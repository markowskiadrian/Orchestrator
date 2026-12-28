import SwiftUI

struct OrchestratorPalette {
    let canvas: Color
    let card: Color
    let raised: Color
    let well: Color
    let track: Color
    let textPrimary: Color
    let textMeta: Color
    let border: Color
    let accent: Color
    let accentSoft: Color
    let weekly: Color
    let antigravity: Color
    let warning: Color
    let danger: Color
    let shadow: Color
    let highlight: Color
    let onAccent: Color

    static let dark = OrchestratorPalette(
        canvas: Color(hex: 0x121315),
        card: Color(hex: 0x1B1D20),
        raised: Color(hex: 0x24272B),
        well: Color(hex: 0x15171A),
        track: Color(hex: 0x2E3238),
        textPrimary: Color(hex: 0xE7E9EB),
        textMeta: Color(hex: 0x98A0A8),
        border: Color.white.opacity(0.08),
        accent: Color(hex: 0x52C1A0),
        accentSoft: Color(hex: 0x1A2F2A),
        weekly: Color(hex: 0x9FAEF5),
        antigravity: Color(hex: 0xB1A5EB),
        warning: Color(hex: 0xE8A16C),
        danger: Color(hex: 0xE06C5A),
        shadow: Color.black.opacity(0.32),
        highlight: Color.white.opacity(0.05),
        onAccent: Color(hex: 0x0E1614)
    )

    static let light = OrchestratorPalette(
        canvas: Color(hex: 0xF2F5F8),
        card: Color(hex: 0xFFFFFF),
        raised: Color(hex: 0xF6F7F9),
        well: Color(hex: 0xE9EEF2),
        track: Color(hex: 0xDCE3E8),
        textPrimary: Color(hex: 0x12232C),
        textMeta: Color(hex: 0x54625A),
        border: Color(hex: 0x12232C).opacity(0.09),
        accent: Color(hex: 0x157A42),
        accentSoft: Color(hex: 0xDCF3E5),
        weekly: Color(hex: 0x6F6FE3),
        antigravity: Color(hex: 0x16A89B),
        warning: Color(hex: 0xC67312),
        danger: Color(hex: 0xD14334),
        shadow: Color(hex: 0x12232C).opacity(0.08),
        highlight: Color.white.opacity(0.9),
        onAccent: Color.white
    )

    static func current(for scheme: ColorScheme) -> OrchestratorPalette {
        scheme == .dark ? .dark : .light
    }

    func quotaColor(remaining: Double, base: Color) -> Color {
        if remaining <= 10 { return danger }
        if remaining <= 25 { return warning }
        return base
    }
}

extension Color {
    init(hex: UInt32, opacity: Double = 1.0) {
        let r = Double((hex >> 16) & 0xFF) / 255.0
        let g = Double((hex >> 8) & 0xFF) / 255.0
        let b = Double(hex & 0xFF) / 255.0
        self.init(.sRGB, red: r, green: g, blue: b, opacity: opacity)
    }
}

enum AppType {
    static func heroNumber() -> Font {
        .system(size: 32, weight: .semibold, design: .rounded).monospacedDigit()
    }

    static func sectionTitle() -> Font {
        .system(size: 20, weight: .semibold)
    }

    static func cardTitle() -> Font {
        .system(size: 16, weight: .semibold)
    }

    static func body(_ weight: Font.Weight = .regular) -> Font {
        .system(size: 13, weight: weight)
    }

    static func meta(_ weight: Font.Weight = .regular) -> Font {
        .system(size: 12, weight: weight)
    }

    static func badge() -> Font {
        .system(size: 11, weight: .semibold)
    }
}

struct SurfaceCardModifier: ViewModifier {
    let palette: OrchestratorPalette
    var cornerRadius: CGFloat = 18
    var isElevated: Bool = false

    func body(content: Content) -> some View {
        content
            .background(
                RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                    .fill(isElevated ? palette.raised : palette.card)
                    .shadow(color: palette.shadow, radius: 12, x: 0, y: 4)
            )
            .overlay(
                RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                    .strokeBorder(palette.border, lineWidth: 1)
            )
            .overlay(
                RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                    .strokeBorder(
                        LinearGradient(
                            colors: [palette.highlight, .clear],
                            startPoint: .topLeading,
                            endPoint: .center
                        ),
                        lineWidth: 1
                    )
            )
    }
}

extension View {
    func surfaceCard(_ palette: OrchestratorPalette, radius: CGFloat = 18, elevated: Bool = false) -> some View {
        modifier(SurfaceCardModifier(palette: palette, cornerRadius: radius, isElevated: elevated))
    }
}

struct StatusPill: View {
    let text: String
    let tint: Color
    let background: Color

    var body: some View {
        Text(text)
            .font(AppType.badge())
            .foregroundStyle(tint)
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(Capsule(style: .continuous).fill(background))
    }
}
