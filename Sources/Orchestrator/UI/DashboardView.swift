import SwiftUI

struct DashboardView: View {
    @Bindable var state: AppState
    @Environment(\.colorScheme) private var colorScheme

    private var palette: OrchestratorPalette {
        OrchestratorPalette.current(for: colorScheme)
    }

    var body: some View {
        ZStack(alignment: .bottom) {
            palette.canvas.ignoresSafeArea()

            VStack(spacing: 0) {
                topBar
                    .padding(.horizontal, 24)
                    .padding(.top, 20)
                    .padding(.bottom, 16)

                ScrollView {
                    VStack(alignment: .leading, spacing: 20) {
                        if let error = state.errorMessage {
                            inlineBanner(text: error, tint: palette.danger, systemImage: "exclamationmark.triangle") {
                                state.errorMessage = nil
                            }
                        }

                        if state.filter == .all || state.filter == .codex {
                            codexSection
                        }

                        if state.filter == .all || state.filter == .antigravity {
                            antigravitySection
                        }
                    }
                    .padding(.horizontal, 24)
                    .padding(.bottom, 28)
                }
            }

            if let message = state.statusMessage {
                toast(message)
                    .padding(.bottom, 18)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .animation(.spring(response: 0.32, dampingFraction: 0.86), value: state.statusMessage)
        .animation(.spring(response: 0.3, dampingFraction: 0.88), value: state.filter)
        .sheet(isPresented: $state.showingAddSheet) {
            AddAccountSheet(state: state)
                .preferredColorScheme(colorScheme)
        }
        .sheet(isPresented: $state.showingSettingsSheet) {
            SettingsSheet(state: state)
                .preferredColorScheme(colorScheme)
        }
    }

    private var topBar: some View {
        VStack(spacing: 14) {
            HStack(alignment: .center, spacing: 12) {
                Text("Orchestrator")
                    .font(.system(size: 24, weight: .semibold))
                    .tracking(-0.5)
                    .foregroundStyle(palette.textPrimary)

                Spacer()

                HStack(spacing: 6) {
                    iconButton(
                        systemImage: state.settings.maskEmails ? "eye.slash" : "eye",
                        help: state.settings.maskEmails ? "Pokaż adresy e-mail" : "Ukryj adresy e-mail"
                    ) {
                        state.updateSettings { $0.maskEmails.toggle() }
                    }

                    iconButton(
                        systemImage: colorScheme == .dark ? "sun.max" : "moon",
                        help: colorScheme == .dark ? "Przełącz na motyw jasny" : "Przełącz na motyw ciemny"
                    ) {
                        state.updateSettings {
                            $0.theme = colorScheme == .dark ? .light : .dark
                        }
                    }

                    iconButton(systemImage: "slider.horizontal.3", help: "Ustawienia") {
                        state.showingSettingsSheet = true
                    }

                    Button {
                        Task { await state.refreshAll() }
                    } label: {
                        if state.isRefreshing {
                            ProgressView().controlSize(.small)
                        } else {
                            Image(systemName: "arrow.clockwise")
                                .font(.system(size: 13, weight: .medium))
                        }
                    }
                    .foregroundStyle(palette.textPrimary)
                    .frame(width: 32, height: 32)
                    .background(Circle().fill(palette.card))
                    .overlay(Circle().strokeBorder(palette.border, lineWidth: 1))
                    .buttonStyle(.plain)
                    .disabled(state.isRefreshing)
                    .help("Odśwież")
                    .accessibilityLabel("Odśwież limity")

                    Button {
                        state.showingAddSheet = true
                    } label: {
                        Text("Dodaj konto")
                            .font(AppType.body(.semibold))
                            .foregroundStyle(palette.onAccent)
                            .padding(.horizontal, 14)
                            .padding(.vertical, 7)
                            .background(Capsule(style: .continuous).fill(palette.accent))
                    }
                    .buttonStyle(.plain)
                    .padding(.leading, 4)
                }
            }

            HStack {
                filterBar
                Spacer()
            }
        }
    }

    private var filterBar: some View {
        HStack(spacing: 4) {
            ForEach(DashboardFilter.allCases) { item in
                let selected = state.filter == item
                Button {
                    state.filter = item
                } label: {
                    Text(item.title)
                        .font(AppType.meta(.semibold))
                        .foregroundStyle(selected ? palette.textPrimary : palette.textMeta)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 6)
                        .background {
                            if selected {
                                Capsule(style: .continuous)
                                    .fill(palette.raised)
                                    .overlay(Capsule(style: .continuous).strokeBorder(palette.border, lineWidth: 1))
                            }
                        }
                }
                .buttonStyle(.plain)
            }
        }
        .padding(3)
        .background(Capsule(style: .continuous).fill(palette.well))
        .overlay(Capsule(style: .continuous).strokeBorder(palette.border, lineWidth: 1))
    }

    private var codexSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            if state.accounts.isEmpty {
                emptyCodexState
            } else {
                if let active = state.activeAccount {
                    AccountCard(
                        account: active,
                        isActive: true,
                        isWarming: state.warmingAccountIds.contains(active.id),
                        emailText: state.formatEmail(for: active),
                        palette: palette,
                        onSwitch: {},
                        onWarmup: { Task { await state.warmup(active) } },
                        onRename: { state.rename(active, to: $0) },
                        onExport: { state.exportAuth(for: active) },
                        onDelete: { state.delete(active) }
                    )
                }

                if !state.inactiveAccounts.isEmpty {
                    VStack(spacing: 10) {
                        ForEach(state.inactiveAccounts) { account in
                            AccountCard(
                                account: account,
                                isActive: false,
                                isWarming: state.warmingAccountIds.contains(account.id),
                                emailText: state.formatEmail(for: account),
                                palette: palette,
                                onSwitch: { state.switchTo(account) },
                                onWarmup: { Task { await state.warmup(account) } },
                                onRename: { state.rename(account, to: $0) },
                                onExport: { state.exportAuth(for: account) },
                                onDelete: { state.delete(account) }
                            )
                        }
                    }
                }
            }
        }
    }

    private var emptyCodexState: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Brak zapisanych kont Codex")
                .font(AppType.cardTitle())
                .foregroundStyle(palette.textPrimary)

            Text("Zaimportuj bieżące logowanie z ~/.codex/auth.json albo zaloguj kolejne konto w izolowanej sesji.")
                .font(AppType.body())
                .foregroundStyle(palette.textMeta)

            HStack(spacing: 10) {
                Button("Dodaj konto") {
                    state.showingAddSheet = true
                }
                .font(AppType.body(.semibold))
                .foregroundStyle(palette.onAccent)
                .padding(.horizontal, 14)
                .padding(.vertical, 8)
                .background(Capsule(style: .continuous).fill(palette.accent))
                .buttonStyle(.plain)

                if state.liveAuthExists {
                    Button("Importuj bieżące") {
                        _ = state.importCurrentAuth()
                    }
                    .font(AppType.body(.semibold))
                    .foregroundStyle(palette.textPrimary)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 8)
                    .background(Capsule(style: .continuous).fill(palette.raised))
                    .overlay(Capsule(style: .continuous).strokeBorder(palette.border, lineWidth: 1))
                    .buttonStyle(.plain)
                }
            }
            .padding(.top, 4)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(20)
        .surfaceCard(palette, radius: 18)
    }

    private var antigravitySection: some View {
        AntigravityCard(
            snapshot: state.antigravity,
            isRefreshing: state.isRefreshingAntigravity,
            maskedEmail: state.formatEmail(state.antigravity.email),
            palette: palette,
            onRefresh: { Task { await state.refreshAntigravity() } },
            onSignIn: { state.openAntigravityLoginInTerminal() }
        )
    }

    private func iconButton(systemImage: String, help: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: systemImage)
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(palette.textPrimary)
                .frame(width: 32, height: 32)
                .background(Circle().fill(palette.card))
                .overlay(Circle().strokeBorder(palette.border, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .help(help)
        .accessibilityLabel(help)
    }

    private func inlineBanner(text: String, tint: Color, systemImage: String, onDismiss: @escaping () -> Void) -> some View {
        HStack(spacing: 10) {
            Image(systemName: systemImage)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(tint)
            Text(text)
                .font(AppType.meta(.medium))
                .foregroundStyle(palette.textPrimary)
                .frame(maxWidth: .infinity, alignment: .leading)
            Button(action: onDismiss) {
                Image(systemName: "xmark")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(palette.textMeta)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Zamknij komunikat")
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(tint.opacity(0.12)))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(tint.opacity(0.3), lineWidth: 1))
    }

    private func toast(_ message: String) -> some View {
        Text(message)
            .font(AppType.meta(.semibold))
            .foregroundStyle(palette.textPrimary)
            .padding(.horizontal, 14)
            .padding(.vertical, 8)
            .background(Capsule(style: .continuous).fill(palette.raised))
            .overlay(Capsule(style: .continuous).strokeBorder(palette.border, lineWidth: 1))
            .shadow(color: palette.shadow, radius: 12, x: 0, y: 4)
    }
}
