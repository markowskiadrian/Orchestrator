import SwiftUI

struct QuotaBar: View {
    let label: String
    let remainingPercent: Double?
    let resetText: String?
    let tint: Color
    let palette: OrchestratorPalette
    var compact: Bool = false

    var body: some View {
        VStack(alignment: .leading, spacing: compact ? 5 : 6) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(label)
                    .font(compact ? AppType.meta(.medium) : AppType.body(.medium))
                    .foregroundStyle(palette.textPrimary)

                if let resetText, !resetText.isEmpty {
                    Text("reset: \(resetText)")
                        .font(AppType.meta())
                        .foregroundStyle(palette.textMeta)
                        .lineLimit(1)
                }

                Spacer(minLength: 8)

                if let remainingPercent {
                    Text("\(Int(remainingPercent.rounded()))%")
                        .font(.system(size: compact ? 12 : 13, weight: .semibold).monospacedDigit())
                        .foregroundStyle(palette.quotaColor(remaining: remainingPercent, base: palette.textPrimary))
                } else {
                    Text("—")
                        .font(.system(size: compact ? 12 : 13, weight: .semibold))
                        .foregroundStyle(palette.textMeta)
                }
            }

            GeometryReader { geometry in
                let height: CGFloat = compact ? 6 : 8
                let fillFraction = remainingPercent.map { max(0, min(1, $0 / 100.0)) } ?? 0
                let activeTint = remainingPercent.map { palette.quotaColor(remaining: $0, base: tint) } ?? palette.track

                ZStack(alignment: .leading) {
                    Capsule(style: .continuous)
                        .fill(palette.track)
                        .frame(height: height)

                    if remainingPercent != nil {
                        Capsule(style: .continuous)
                            .fill(activeTint)
                            .frame(width: max(fillFraction > 0 ? height : 0, geometry.size.width * fillFraction), height: height)
                            .animation(.spring(response: 0.38, dampingFraction: 0.85), value: fillFraction)
                    } else {
                        // Dashed divider distinguishes missing data from a depleted 0% quota.
                        Rectangle()
                            .fill(palette.textMeta.opacity(0.35))
                            .frame(width: 24, height: 2)
                            .padding(.leading, 8)
                    }
                }
            }
            .frame(height: compact ? 6 : 8)
        }
        .accessibilityElement(children: .combine)
    }
}
