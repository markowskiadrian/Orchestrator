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
                    .padding(.top, 16)
                    .padding(.bottom, 14)

                TimelineView(.periodic(from: .now, by: 60)) { context in
                    ScrollView {
                        VStack(alignment: .leading, spacing: 14) {
                            if let error = state.errorMessage {
                                inlineBanner(text: error, tint: palette.danger, systemImage: "exclamationmark.triangle") {
                                    state.errorMessage = nil
                                }
                            }

                            if state.filter == .all || state.filter == .codex {
                                codexSection(now: context.date)
                            }

                            if state.filter == .all || state.filter == .antigravity {
                                antigravitySection
                            }
                        }
                        .padding(.horizontal, 24)
                        .padding(.bottom, 26)
                    }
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
        .animation(.spring(response: 0.3, dampingFraction: 0.88), value: state.settings.sortMode)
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
        VStack(spacing: 12) {
            HStack(alignment: .center, spacing: 12) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text("Orchestrator")
                        .font(.system(size: 24, weight: .semibold))
                        .tracking(-0.5)
                        .foregroundStyle(palette.textPrimary)

                    if !state.accounts.isEmpty {
                        Text("\(state.accounts.count)")
                            .font(.system(size: 12, weight: .semibold).monospacedDigit())
                            .foregroundStyle(palette.textMeta)
                            .padding(.horizontal, 7)
                            .padding(.vertical, 2)
                            .background(Capsule(style: .continuous).fill(palette.well))
                    }
                }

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
                    .help("Odśwież wszystkie konta teraz")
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

            HStack(spacing: 12) {
                filterBar
                Spacer()
                if state.accounts.count > 1 && state.filter != .antigravity {
                    sortBar
                }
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
                        .padding(.vertical, 5)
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

    private var sortBar: some View {
        HStack(spacing: 4) {
            ForEach(AccountSortMode.allCases) { mode in
                let selected = state.settings.sortMode == mode
                Button {
                    state.updateSettings { $0.sortMode = mode }
                } label: {
                    Text(mode.title)
                        .font(AppType.meta(.medium))
                        .foregroundStyle(selected ? palette.textPrimary : palette.textMeta)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 5)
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

    private func codexSection(now: Date) -> some View {
        let ordered = AccountOrdering.orderedAccounts(
            state.accounts,
            activeId: state.activeAccountId,
            mode: state.settings.sortMode,
            now: now
        )
        let nextId = AccountOrdering.recommendedNextAccountId(in: ordered, activeId: state.activeAccountId)

        return VStack(alignment: .leading, spacing: 10) {
            if ordered.isEmpty {
                emptyCodexState
            } else {
                ForEach(ordered) { account in
                    AccountCard(
                        account: account,
                        isActive: account.id == state.activeAccountId,
                        isRecommendedNext: account.id == nextId,
                        isRefreshing: state.refreshingAccountIds.contains(account.id),
                        isWarming: state.warmingAccountIds.contains(account.id),
                        emailText: state.formatEmail(for: account),
                        now: now,
                        palette: palette,
                        onSwitch: { state.switchTo(account) },
                        onRefresh: { Task { await state.refreshAccount(account) } },
                        onWarmup: { Task { await state.warmup(account) } },
                        onRename: { state.rename(account, to: $0) },
                        onExport: { state.exportAuth(for: account) },
                        onDelete: { state.delete(account) }
                    )
                }

                if ordered.count == 1 {
                    addMoreAccountsNote
                }
            }
        }
    }

    private var addMoreAccountsNote: some View {
        HStack(spacing: 14) {
            VStack(alignment: .leading, spacing: 3) {
                Text("Dodaj pozostałe konta Codex")
                    .font(AppType.body(.semibold))
                    .foregroundStyle(palette.textPrimary)
                Text("Codex przechowuje lokalnie tylko jedną aktywną sesję w ~/.codex/auth.json. Zaloguj tu pozostałe konta raz — potem zobaczysz wszystkie obok siebie w kolejności użycia.")
                    .font(AppType.meta())
                    .foregroundStyle(palette.textMeta)
                    .fixedSize(horizontal: false, vertical: true)
            }

            Spacer(minLength: 8)

            Button("Dodaj kolejne") {
                state.showingAddSheet = true
            }
            .font(AppType.meta(.semibold))
            .foregroundStyle(palette.onAccent)
            .padding(.horizontal, 12)
            .padding(.vertical, 7)
            .background(Capsule(style: .continuous).fill(palette.accent))
            .buttonStyle(.plain)
        }
        .padding(14)
        .surfaceCard(palette, radius: 14)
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
