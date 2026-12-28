import SwiftUI

struct AccountCard: View {
    let account: CodexAccount
    let isActive: Bool
    let isRecommendedNext: Bool
    let isRefreshing: Bool
    let isWarming: Bool
    let emailText: String
    let now: Date
    let palette: OrchestratorPalette
    let onSwitch: () -> Void
    let onRefresh: () -> Void
    let onWarmup: () -> Void
    let onRename: (String) -> Void
    let onExport: () -> Void
    let onDelete: () -> Void

    @State private var showingRename = false
    @State private var renameDraft = ""
    @State private var showingAdditional = false

    private var primaryWindow: RateLimitWindow? {
        account.cachedUsage?.primaryWindow
    }

    private var secondaryWindow: RateLimitWindow? {
        account.cachedUsage?.secondaryWindow
    }

    private var isExhausted: Bool {
        AccountOrdering.isExhausted(account)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 11) {
            headerRow

            if let usage = account.cachedUsage {
                HStack(spacing: 16) {
                    QuotaBar(
                        label: "Okno 5 godz.",
                        remainingPercent: primaryWindow?.remainingPercent,
                        resetText: primaryWindow?.resetCountdown(relativeTo: now),
                        tint: palette.accent,
                        palette: palette,
                        compact: true
                    )

                    if let secondaryWindow {
                        QuotaBar(
                            label: "Tydzień",
                            remainingPercent: secondaryWindow.remainingPercent,
                            resetText: secondaryWindow.resetCountdown(relativeTo: now),
                            tint: palette.weekly,
                            palette: palette,
                            compact: true
                        )
                    } else {
                        QuotaBar(
                            label: "Tydzień",
                            remainingPercent: nil,
                            resetText: nil,
                            tint: palette.weekly,
                            palette: palette,
                            compact: true
                        )
                    }
                }

                if !usage.additionalLimits.isEmpty && isActive {
                    DisclosureGroup(isExpanded: $showingAdditional) {
                        VStack(spacing: 8) {
                            ForEach(usage.additionalLimits) { limit in
                                if let p = limit.primaryWindow {
                                    QuotaBar(
                                        label: limit.name,
                                        remainingPercent: p.remainingPercent,
                                        resetText: p.resetCountdown(relativeTo: now),
                                        tint: palette.weekly,
                                        palette: palette,
                                        compact: true
                                    )
                                }
                            }
                        }
                        .padding(.top, 6)
                    } label: {
                        Text("Dodatkowe limity")
                            .font(AppType.meta(.medium))
                            .foregroundStyle(palette.textMeta)
                    }
                    .tint(palette.textMeta)
                }
            } else {
                Text("Brak odczytu limitów — odśwież to konto, aby pobrać stan.")
                    .font(AppType.meta())
                    .foregroundStyle(palette.textMeta)
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, isActive ? 15 : 13)
        .surfaceCard(palette, radius: isActive ? 18 : 14)
        .overlay {
            if isActive {
                RoundedRectangle(cornerRadius: 18, style: .continuous)
                    .strokeBorder(palette.accent.opacity(0.35), lineWidth: 1)
            }
        }
        .contextMenu {
            Button("Odśwież limity") { onRefresh() }
            Button("Zmień nazwę") {
                renameDraft = account.label
                showingRename = true
            }
            Button("Eksportuj auth.json") { onExport() }
            Divider()
            Button("Usuń konto", role: .destructive) { onDelete() }
        }
        .alert("Zmień nazwę konta", isPresented: $showingRename) {
            TextField("Nazwa", text: $renameDraft)
            Button("Anuluj", role: .cancel) {}
            Button("Zapisz") { onRename(renameDraft) }
        }
    }

    private var headerRow: some View {
        HStack(alignment: .center, spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(account.label)
                        .font(AppType.cardTitle())
                        .foregroundStyle(palette.textPrimary)
                        .lineLimit(1)

                    StatusPill(
                        text: account.displayPlan,
                        tint: palette.textMeta,
                        background: palette.well
                    )

                    if isActive {
                        StatusPill(
                            text: "Aktywne",
                            tint: palette.accent,
                            background: palette.accentSoft
                        )
                    } else if isRecommendedNext {
                        StatusPill(
                            text: "Następne",
                            tint: palette.accent,
                            background: palette.accentSoft
                        )
                    }

                    if isExhausted {
                        let resetText = primaryWindow?.resetCountdown(relativeTo: now)
                        StatusPill(
                            text: resetText.map { "Limit · za \($0)" } ?? "Limit",
                            tint: palette.danger,
                            background: palette.danger.opacity(0.14)
                        )
                    }
                }

                HStack(spacing: 8) {
                    Text(emailText)
                        .font(AppType.meta())
                        .foregroundStyle(palette.textMeta)
                        .lineLimit(1)

                    if let fetchedAt = account.cachedUsage?.fetchedAt {
                        Text("· odczyt \(fetchedAt.formatted(date: .omitted, time: .shortened))")
                            .font(.system(size: 11).monospacedDigit())
                            .foregroundStyle(palette.textMeta.opacity(0.8))
                    }

                    if let lastWarmup = account.lastWarmupAt {
                        Text("· warm-up \(lastWarmup.formatted(date: .omitted, time: .shortened))")
                            .font(.system(size: 11).monospacedDigit())
                            .foregroundStyle(palette.textMeta.opacity(0.8))
                    }
                }
            }

            Spacer(minLength: 8)

            HStack(spacing: 6) {
                if !isActive {
                    Button(action: onSwitch) {
                        Text("Przełącz")
                            .font(AppType.meta(.semibold))
                            .foregroundStyle(isExhausted ? palette.textPrimary : palette.onAccent)
                            .padding(.horizontal, 12)
                            .padding(.vertical, 6)
                            .background(Capsule(style: .continuous).fill(isExhausted ? palette.raised : palette.accent))
                            .overlay(
                                Capsule(style: .continuous)
                                    .strokeBorder(isExhausted ? palette.border : .clear, lineWidth: 1)
                            )
                    }
                    .buttonStyle(.plain)
                }

                Button(action: onRefresh) {
                    if isRefreshing {
                        ProgressView().controlSize(.small)
                    } else {
                        Image(systemName: "arrow.clockwise")
                            .font(.system(size: 11, weight: .semibold))
                    }
                }
                .foregroundStyle(palette.textMeta)
                .frame(width: 28, height: 28)
                .background(Circle().fill(palette.raised))
                .overlay(Circle().strokeBorder(palette.border, lineWidth: 1))
                .buttonStyle(.plain)
                .disabled(isRefreshing)
                .help("Odśwież limity tego konta")
                .accessibilityLabel("Odśwież konto \(account.label)")

                Button(action: onWarmup) {
                    HStack(spacing: 4) {
                        if isWarming {
                            ProgressView().controlSize(.small)
                        } else {
                            Image(systemName: "flame")
                                .font(.system(size: 11, weight: .semibold))
                        }
                        if isActive {
                            Text(isWarming ? "Rozgrzewam" : "Rozgrzej")
                                .font(AppType.meta(.semibold))
                        }
                    }
                    .foregroundStyle(palette.textPrimary)
                    .padding(.horizontal, isActive ? 10 : 8)
                    .frame(height: 28)
                    .background(Capsule(style: .continuous).fill(palette.raised))
                    .overlay(Capsule(style: .continuous).strokeBorder(palette.border, lineWidth: 1))
                }
                .buttonStyle(.plain)
                .disabled(isWarming)
                .help("Wyślij minimalne zapytanie rozgrzewające")
                .accessibilityLabel("Rozgrzej konto \(account.label)")
            }
        }
    }
}
