import SwiftUI

struct SettingsSheet: View {
    @Bindable var state: AppState
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var colorScheme

    private var palette: OrchestratorPalette {
        OrchestratorPalette.current(for: colorScheme)
    }

    private var dailyTimeBinding: Binding<Date> {
        Binding(
            get: {
                Calendar.current.date(
                    from: DateComponents(hour: state.settings.dailyWarmupHour, minute: state.settings.dailyWarmupMinute)
                ) ?? Date()
            },
            set: { newDate in
                let comps = Calendar.current.dateComponents([.hour, .minute], from: newDate)
                state.updateSettings {
                    $0.dailyWarmupHour = comps.hour ?? 7
                    $0.dailyWarmupMinute = comps.minute ?? 30
                }
            }
        )
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack {
                Text("Ustawienia")
                    .font(AppType.sectionTitle())
                    .foregroundStyle(palette.textPrimary)
                Spacer()
                Button {
                    dismiss()
                } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(palette.textMeta)
                        .frame(width: 28, height: 28)
                        .background(Circle().fill(palette.raised))
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Zamknij ustawienia")
            }

            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    settingsGroup("Odświeżanie i wygląd") {
                        VStack(alignment: .leading, spacing: 6) {
                            HStack {
                                Text("Automatyczne sprawdzanie limitów")
                                    .font(AppType.body())
                                    .foregroundStyle(palette.textPrimary)
                                Spacer()
                                Picker("", selection: Binding(
                                    get: { state.settings.refreshPolicy },
                                    set: { value in state.updateSettings { $0.refreshPolicy = value } }
                                )) {
                                    ForEach(RefreshPolicy.allCases) { policy in
                                        Text(policy.title).tag(policy)
                                    }
                                }
                                .labelsHidden()
                                .frame(width: 195)
                            }
                            Text("Następne sprawdzenie: \(state.nextScheduledRefreshSummary)")
                                .font(AppType.meta().monospacedDigit())
                                .foregroundStyle(palette.textMeta)
                        }

                        Divider().overlay(palette.border)

                        HStack {
                            Text("Motyw")
                                .font(AppType.body())
                                .foregroundStyle(palette.textPrimary)
                            Spacer()
                            Picker("", selection: Binding(
                                get: { state.settings.theme },
                                set: { value in state.updateSettings { $0.theme = value } }
                            )) {
                                ForEach(AppTheme.allCases) { theme in
                                    Text(theme.title).tag(theme)
                                }
                            }
                            .labelsHidden()
                            .pickerStyle(.segmented)
                            .frame(width: 220)
                        }

                        Divider().overlay(palette.border)

                        Toggle("Ukrywaj adresy e-mail", isOn: Binding(
                            get: { state.settings.maskEmails },
                            set: { value in state.updateSettings { $0.maskEmails = value } }
                        ))
                        .font(AppType.body())
                        .tint(palette.accent)

                        Toggle("Pokazuj ikonę w Docku", isOn: Binding(
                            get: { state.settings.showInDock },
                            set: { value in state.updateSettings { $0.showInDock = value } }
                        ))
                        .font(AppType.body())
                        .tint(palette.accent)
                    }

                    settingsGroup("Harmonogram warm-upów") {
                        HStack {
                            Text("Tryb")
                                .font(AppType.body())
                                .foregroundStyle(palette.textPrimary)
                            Spacer()
                            Picker("", selection: Binding(
                                get: { state.settings.warmupMode },
                                set: { value in state.updateSettings { $0.warmupMode = value } }
                            )) {
                                ForEach(WarmupScheduleMode.allCases) { mode in
                                    Text(mode.title).tag(mode)
                                }
                            }
                            .labelsHidden()
                            .frame(width: 210)
                        }

                        if state.settings.warmupMode.triggersDaily {
                            Divider().overlay(palette.border)
                            DatePicker("Godzina codziennego warm-upu", selection: dailyTimeBinding, displayedComponents: .hourAndMinute)
                                .font(AppType.body())
                        }

                        if !state.accounts.isEmpty {
                            Divider().overlay(palette.border)
                            ForEach(state.accounts) { account in
                                Toggle(account.label, isOn: Binding(
                                    get: { account.warmupEnabled },
                                    set: { state.setWarmupEnabled($0, for: account) }
                                ))
                                .font(AppType.body())
                                .tint(palette.accent)
                            }
                        }
                    }

                    settingsGroup("Diagnostyka lokalna") {
                        diagnosticRow("Codex CLI", value: state.codexCLIPath ?? "Nie znaleziono", ok: state.codexCLIPath != nil)
                        Divider().overlay(palette.border)
                        diagnosticRow("Antigravity CLI", value: state.agyCLIPath ?? "Nie znaleziono", ok: state.agyCLIPath != nil)
                        Divider().overlay(palette.border)
                        diagnosticRow("Plik aktywnej sesji", value: state.liveAuthPath, ok: state.liveAuthExists)
                    }
                }
                .padding(.bottom, 4)
            }
        }
        .padding(22)
        .frame(width: 500, height: 480)
        .background(palette.canvas)
    }

    private func settingsGroup<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title)
                .font(AppType.meta(.semibold))
                .foregroundStyle(palette.textMeta)
                .padding(.horizontal, 4)

            VStack(alignment: .leading, spacing: 12) {
                content()
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .surfaceCard(palette, radius: 14)
        }
    }

    private func diagnosticRow(_ label: String, value: String, ok: Bool) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Circle()
                .fill(ok ? palette.accent : palette.warning)
                .frame(width: 7, height: 7)
                .padding(.top, 5)
            VStack(alignment: .leading, spacing: 2) {
                Text(label)
                    .font(AppType.body(.medium))
                    .foregroundStyle(palette.textPrimary)
                Text(value)
                    .font(.system(size: 11, design: .monospaced))
                    .foregroundStyle(palette.textMeta)
                    .textSelection(.enabled)
            }
            Spacer()
        }
    }
}
