import SwiftUI

struct AntigravityCard: View {
    let snapshot: AntigravitySnapshot
    let isRefreshing: Bool
    let maskedEmail: String?
    let palette: OrchestratorPalette
    let onRefresh: () -> Void
    let onSignIn: () -> Void

    @State private var showingRaw = false

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .top, spacing: 12) {
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 8) {
                        Text("Antigravity")
                            .font(AppType.cardTitle())
                            .foregroundStyle(palette.textPrimary)

                        statusPill

                        if let plan = snapshot.plan, !plan.isEmpty {
                            StatusPill(text: plan, tint: palette.textMeta, background: palette.well)
                        }
                    }

                    if let maskedEmail {
                        Text(maskedEmail)
                            .font(AppType.meta())
                            .foregroundStyle(palette.textMeta)
                    } else if let subtitle = statusSubtitle {
                        Text(subtitle)
                            .font(AppType.meta())
                            .foregroundStyle(palette.textMeta)
                    }
                }

                Spacer(minLength: 8)

                HStack(spacing: 8) {
                    if snapshot.status == .signedOut {
                        Button(action: onSignIn) {
                            Text("Zaloguj w terminalu")
                                .font(AppType.body(.semibold))
                                .foregroundStyle(palette.onAccent)
                                .padding(.horizontal, 12)
                                .padding(.vertical, 6)
                                .background(Capsule(style: .continuous).fill(palette.antigravity))
                        }
                        .buttonStyle(.plain)
                    }

                    Button(action: onRefresh) {
                        if isRefreshing {
                            ProgressView().controlSize(.small)
                        } else {
                            Image(systemName: "arrow.clockwise")
                                .font(.system(size: 12, weight: .semibold))
                        }
                    }
                    .foregroundStyle(palette.textPrimary)
                    .frame(width: 30, height: 30)
                    .background(Circle().fill(palette.raised))
                    .overlay(Circle().strokeBorder(palette.border, lineWidth: 1))
                    .buttonStyle(.plain)
                    .disabled(isRefreshing)
                    .accessibilityLabel("Sprawdź limity Antigravity")
                }
            }

            if snapshot.status == .connected {
                if let credits = snapshot.creditsSummary, !credits.isEmpty {
                    HStack {
                        Text("Kredyty AI")
                            .font(AppType.meta(.medium))
                            .foregroundStyle(palette.textMeta)
                        Spacer()
                        Text(credits)
                            .font(AppType.body(.semibold).monospacedDigit())
                            .foregroundStyle(palette.textPrimary)
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(palette.well))
                }

                if !snapshot.buckets.isEmpty {
                    VStack(spacing: 10) {
                        ForEach(snapshot.buckets) { bucket in
                            QuotaBar(
                                label: bucket.label,
                                remainingPercent: bucket.effectiveRemainingPercent,
                                resetText: bucket.resetCountdown(),
                                tint: palette.antigravity,
                                palette: palette,
                                compact: true
                            )
                        }
                    }
                } else {
                    Text("Połączono z CLI agy — brak sparsowanych pasków limitu.")
                        .font(AppType.meta())
                        .foregroundStyle(palette.textMeta)
                }
            }

            if let raw = snapshot.rawOutput, !raw.isEmpty {
                DisclosureGroup(isExpanded: $showingRaw) {
                    ScrollView {
                        Text(raw)
                            .font(.system(size: 11, design: .monospaced))
                            .foregroundStyle(palette.textMeta)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .textSelection(.enabled)
                    }
                    .frame(maxHeight: 120)
                    .padding(10)
                    .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(palette.well))
                    .padding(.top, 6)
                } label: {
                    Text("Szczegóły odczytu")
                        .font(AppType.meta(.medium))
                        .foregroundStyle(palette.textMeta)
                }
                .tint(palette.textMeta)
            }
        }
        .padding(16)
        .surfaceCard(palette, radius: 16)
    }

    @ViewBuilder
    private var statusPill: some View {
        switch snapshot.status {
        case .connected:
            StatusPill(text: "Połączone", tint: palette.antigravity, background: palette.antigravity.opacity(0.14))
        case .signedOut:
            StatusPill(text: "Wylogowane", tint: palette.warning, background: palette.warning.opacity(0.14))
        case .cliMissing:
            StatusPill(text: "Brak CLI", tint: palette.danger, background: palette.danger.opacity(0.14))
        case .error:
            StatusPill(text: "Błąd", tint: palette.danger, background: palette.danger.opacity(0.14))
        }
    }

    private var statusSubtitle: String? {
        switch snapshot.status {
        case .connected:
            return nil
        case .signedOut:
            return "Uruchom agy login, aby odczytywać limity."
        case .cliMissing:
            return "Nie znaleziono polecenia agy w systemie."
        case .error(let message):
            return message
        }
    }
}
