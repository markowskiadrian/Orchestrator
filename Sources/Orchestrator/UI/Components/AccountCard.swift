import SwiftUI

struct AccountCard: View {
    let account: CodexAccount
    let isActive: Bool
    let isWarming: Bool
    let emailText: String
    let palette: OrchestratorPalette
    let onSwitch: () -> Void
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

    var body: some View {
        VStack(alignment: .leading, spacing: isActive ? 16 : 12) {
            headerRow

            if let usage = account.cachedUsage {
                VStack(spacing: isActive ? 12 : 9) {
                    QuotaBar(
                        label: "Okno 5 godz.",
                        remainingPercent: primaryWindow?.remainingPercent,
                        resetText: primaryWindow?.resetCountdown(),
                        tint: palette.accent,
                        palette: palette,
                        compact: !isActive
                    )

                    if let secondaryWindow {
                        QuotaBar(
                            label: "Tydzień",
                            remainingPercent: secondaryWindow.remainingPercent,
                            resetText: secondaryWindow.resetCountdown(),
                            tint: palette.weekly,
                            palette: palette,
                            compact: !isActive
                        )
                    }

                    if !usage.additionalLimits.isEmpty && isActive {
                        DisclosureGroup(isExpanded: $showingAdditional) {
                            VStack(spacing: 8) {
                                ForEach(usage.additionalLimits) { limit in
                                    if let p = limit.primaryWindow {
                                        QuotaBar(
                                            label: limit.name,
                                            remainingPercent: p.remainingPercent,
                                            resetText: p.resetCountdown(),
                                            tint: palette.weekly,
                                            palette: palette,
                                            compact: true
                                        )
                                    }
                                }
                            }
                            .padding(.top, 8)
                        } label: {
                            Text("Dodatkowe limity")
                                .font(AppType.meta(.medium))
                                .foregroundStyle(palette.textMeta)
                        }
                        .tint(palette.textMeta)
                    }
                }
            } else {
                Text("Brak odczytu limitów — odśwież, aby pobrać stan.")
                    .font(AppType.meta())
                    .foregroundStyle(palette.textMeta)
            }

            if isActive || account.lastWarmupAt != nil {
                footerRow
            }
        }
        .padding(isActive ? 20 : 16)
        .surfaceCard(palette, radius: isActive ? 20 : 16)
        .contextMenu {
            Button("Zmień nazwę") {
                renameDraft = account.label
                showingRename = true
            }
            Button("Eksportuj auth.json") {
                onExport()
            }
            Divider()
            Button("Usuń konto", role: .destructive) {
                onDelete()
            }
        }
        .alert("Zmień nazwę konta", isPresented: $showingRename) {
            TextField("Nazwa", text: $renameDraft)
            Button("Anuluj", role: .cancel) {}
            Button("Zapisz") {
                onRename(renameDraft)
            }
        }
    }

    private var headerRow: some View {
        HStack(alignment: .top, spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 8) {
                    Text(account.label)
                        .font(isActive ? AppType.sectionTitle() : AppType.cardTitle())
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
                    }

                    if account.cachedUsage?.limitReached == true {
                        StatusPill(
                            text: "Limit",
                            tint: palette.danger,
                            background: palette.danger.opacity(0.14)
                        )
                    }
                }

                Text(emailText)
                    .font(AppType.meta())
                    .foregroundStyle(palette.textMeta)
                    .lineLimit(1)
            }

            Spacer(minLength: 8)

            HStack(spacing: 8) {
                if !isActive {
                    Button(action: onSwitch) {
                        Text("Przełącz")
                            .font(AppType.body(.semibold))
                            .foregroundStyle(palette.onAccent)
                            .padding(.horizontal, 14)
                            .padding(.vertical, 7)
                            .background(Capsule(style: .continuous).fill(palette.accent))
                    }
                    .buttonStyle(.plain)
                }

                Button(action: onWarmup) {
                    HStack(spacing: 5) {
                        if isWarming {
                            ProgressView()
                                .controlSize(.small)
                        } else {
                            Image(systemName: "flame")
                                .font(.system(size: 12, weight: .semibold))
                        }
                        if isActive {
                            Text(isWarming ? "Rozgrzewam" : "Rozgrzej")
                                .font(AppType.body(.semibold))
                        }
                    }
                    .foregroundStyle(palette.textPrimary)
                    .padding(.horizontal, isActive ? 12 : 9)
                    .padding(.vertical, 7)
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

    private var footerRow: some View {
        HStack(spacing: 12) {
            if let lastWarmup = account.lastWarmupAt {
                Text("Warm-up: \(lastWarmup.formatted(date: .omitted, time: .shortened))")
                    .font(AppType.meta())
                    .foregroundStyle(palette.textMeta)
                if let status = account.lastWarmupStatus {
                    Text(status)
                        .font(AppType.meta())
                        .foregroundStyle(status == "Rozgrzane" ? palette.accent : palette.textMeta)
                        .lineLimit(1)
                }
            }

            Spacer(minLength: 8)

            if let fetchedAt = account.cachedUsage?.fetchedAt {
                Text("Odczyt: \(fetchedAt.formatted(date: .omitted, time: .shortened))")
                    .font(AppType.meta().monospacedDigit())
                    .foregroundStyle(palette.textMeta)
            }
        }
    }
}
