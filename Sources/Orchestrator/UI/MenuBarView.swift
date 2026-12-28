import AppKit
import SwiftUI

struct MenuBarView: View {
    @Bindable var state: AppState
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.openWindow) private var openWindow

    private var palette: OrchestratorPalette {
        OrchestratorPalette.current(for: colorScheme)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            header

            if let active = state.activeAccount {
                activeSummary(active)
            } else {
                emptyCodexRow
            }

            if !state.inactiveAccounts.isEmpty {
                let nextId = state.recommendedNextId
                VStack(alignment: .leading, spacing: 6) {
                    Text("Przełącz konto")
                        .font(AppType.meta(.medium))
                        .foregroundStyle(palette.textMeta)
                        .padding(.horizontal, 2)

                    ForEach(state.inactiveAccounts) { account in
                        switchRow(account, isRecommendedNext: account.id == nextId)
                    }
                }
            }

            antigravityRow

            if let message = state.statusMessage {
                Text(message)
                    .font(AppType.meta(.medium))
                    .foregroundStyle(palette.accent)
                    .padding(.horizontal, 4)
            } else if let error = state.errorMessage {
                Text(error)
                    .font(AppType.meta())
                    .foregroundStyle(palette.danger)
                    .lineLimit(2)
                    .padding(.horizontal, 4)
            }

            Divider()
                .overlay(palette.border)

            footer
        }
        .padding(14)
        .frame(width: 368)
        .background(palette.canvas)
    }

    private var header: some View {
        HStack(spacing: 8) {
            Text("Orchestrator")
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(palette.textPrimary)

            Spacer()

            Button {
                Task { await state.refreshAll() }
            } label: {
                if state.isRefreshing {
                    ProgressView().controlSize(.small)
                } else {
                    Image(systemName: "arrow.clockwise")
                        .font(.system(size: 12, weight: .medium))
                }
            }
            .foregroundStyle(palette.textMeta)
            .buttonStyle(.plain)
            .disabled(state.isRefreshing)
            .help("Odśwież limity")
            .accessibilityLabel("Odśwież limity")
        }
    }

    private func activeSummary(_ account: CodexAccount) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Text(account.label)
                            .font(AppType.body(.semibold))
                            .foregroundStyle(palette.textPrimary)
                            .lineLimit(1)

                        StatusPill(text: account.displayPlan, tint: palette.textMeta, background: palette.well)
                    }
                    Text(state.formatEmail(for: account))
                        .font(AppType.meta())
                        .foregroundStyle(palette.textMeta)
                        .lineLimit(1)
                }

                Spacer()

                Button {
                    Task { await state.warmup(account) }
                } label: {
                    let warming = state.warmingAccountIds.contains(account.id)
                    Group {
                        if warming {
                            ProgressView().controlSize(.small)
                        } else {
                            Image(systemName: "flame")
                                .font(.system(size: 12, weight: .semibold))
                        }
                    }
                    .foregroundStyle(palette.accent)
                    .frame(width: 28, height: 28)
                    .background(Circle().fill(palette.accentSoft))
                }
                .buttonStyle(.plain)
                .disabled(state.warmingAccountIds.contains(account.id))
                .help("Rozgrzej aktywne konto")
                .accessibilityLabel("Rozgrzej \(account.label)")
            }

            QuotaBar(
                label: "Okno 5 godz.",
                remainingPercent: account.cachedUsage?.primaryWindow?.remainingPercent,
                resetText: account.cachedUsage?.primaryWindow?.resetCountdown(),
                tint: palette.accent,
                palette: palette,
                compact: true
            )

            if let weekly = account.cachedUsage?.secondaryWindow {
                QuotaBar(
                    label: "Tydzień",
                    remainingPercent: weekly.remainingPercent,
                    resetText: weekly.resetCountdown(),
                    tint: palette.weekly,
                    palette: palette,
                    compact: true
                )
            }
        }
        .padding(12)
        .surfaceCard(palette, radius: 14)
    }

    private var emptyCodexRow: some View {
        HStack {
            Text("Brak aktywnego konta Codex")
                .font(AppType.meta())
                .foregroundStyle(palette.textMeta)
            Spacer()
            Button("Dodaj") {
                openMainWindow()
                state.showingAddSheet = true
            }
            .font(AppType.meta(.semibold))
            .foregroundStyle(palette.accent)
            .buttonStyle(.plain)
        }
        .padding(12)
        .surfaceCard(palette, radius: 14)
    }

    private func switchRow(_ account: CodexAccount, isRecommendedNext: Bool) -> some View {
        Button {
            state.switchTo(account)
        } label: {
            HStack(spacing: 10) {
                if isRecommendedNext {
                    Circle()
                        .fill(palette.accent)
                        .frame(width: 6, height: 6)
                }

                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Text(account.label)
                            .font(AppType.body(.medium))
                            .foregroundStyle(palette.textPrimary)
                            .lineLimit(1)
                        if isRecommendedNext {
                            Text("Następne")
                                .font(.system(size: 10, weight: .semibold))
                                .foregroundStyle(palette.accent)
                        }
                    }
                    Text(account.displayPlan)
                        .font(.system(size: 11))
                        .foregroundStyle(palette.textMeta)
                }

                Spacer()

                if let remaining = account.cachedUsage?.primaryWindow?.remainingPercent {
                    Text("\(Int(remaining.rounded()))%")
                        .font(.system(size: 12, weight: .semibold).monospacedDigit())
                        .foregroundStyle(palette.quotaColor(remaining: remaining, base: palette.accent))
                } else {
                    Text("—")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(palette.textMeta)
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(palette.card))
            .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(palette.border, lineWidth: 1))
        }
        .buttonStyle(.plain)
    }

    private var antigravityRow: some View {
        HStack(spacing: 8) {
            Circle()
                .fill(state.antigravity.status == .connected ? palette.antigravity : palette.warning)
                .frame(width: 7, height: 7)

            Text("Antigravity")
                .font(AppType.body(.medium))
                .foregroundStyle(palette.textPrimary)

            Spacer()

            switch state.antigravity.status {
            case .connected:
                if let first = state.antigravity.buckets.first?.effectiveRemainingPercent {
                    Text("\(Int(first.rounded()))%")
                        .font(.system(size: 12, weight: .semibold).monospacedDigit())
                        .foregroundStyle(palette.antigravity)
                } else {
                    Text("Połączone")
                        .font(AppType.meta())
                        .foregroundStyle(palette.textMeta)
                }
            case .signedOut:
                Text("Wylogowane")
                    .font(AppType.meta())
                    .foregroundStyle(palette.textMeta)
            case .cliMissing:
                Text("Brak CLI")
                    .font(AppType.meta())
                    .foregroundStyle(palette.textMeta)
            case .error:
                Text("Błąd odczytu")
                    .font(AppType.meta())
                    .foregroundStyle(palette.danger)
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 9)
        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(palette.card))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(palette.border, lineWidth: 1))
    }

    private var footer: some View {
        HStack(spacing: 10) {
            Button("Otwórz okno") {
                openMainWindow()
            }
            .font(AppType.meta(.semibold))
            .foregroundStyle(palette.textPrimary)
            .buttonStyle(.plain)

            Spacer()

            Button("Zakończ") {
                NSApplication.shared.terminate(nil)
            }
            .font(AppType.meta(.medium))
            .foregroundStyle(palette.textMeta)
            .buttonStyle(.plain)
        }
        .padding(.horizontal, 2)
    }

    private func openMainWindow() {
        openWindow(id: "main")
        NSApp.activate(ignoringOtherApps: true)
    }
}
