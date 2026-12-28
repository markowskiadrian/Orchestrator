import SwiftUI
import UniformTypeIdentifiers

struct AddAccountSheet: View {
    @Bindable var state: AppState
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var colorScheme

    @State private var labelDraft = ""
    @State private var showingFilePicker = false
    @State private var lastAddedMessage: String?

    private var palette: OrchestratorPalette {
        OrchestratorPalette.current(for: colorScheme)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Dodaj konto Codex")
                        .font(AppType.sectionTitle())
                        .foregroundStyle(palette.textPrimary)
                    Text("Zapisane konta: \(state.accounts.count)")
                        .font(AppType.meta().monospacedDigit())
                        .foregroundStyle(palette.textMeta)
                }
                Spacer()
                Button {
                    state.cancelOAuthLogin()
                    dismiss()
                } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(palette.textMeta)
                        .frame(width: 28, height: 28)
                        .background(Circle().fill(palette.raised))
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Zamknij")
            }

            if let lastAddedMessage {
                HStack(spacing: 8) {
                    Image(systemName: "checkmark.circle.fill")
                        .foregroundStyle(palette.accent)
                    Text(lastAddedMessage)
                        .font(AppType.meta(.medium))
                        .foregroundStyle(palette.textPrimary)
                    Spacer()
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(palette.accentSoft))
            }

            VStack(alignment: .leading, spacing: 6) {
                Text("Własna nazwa (opcjonalnie)")
                    .font(AppType.meta(.medium))
                    .foregroundStyle(palette.textMeta)
                TextField("Np. Prywatne, Praca, Konto 2", text: $labelDraft)
                    .textFieldStyle(.plain)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 9)
                    .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(palette.well))
                    .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(palette.border, lineWidth: 1))
                    .foregroundStyle(palette.textPrimary)
            }

            VStack(spacing: 10) {
                methodCard(
                    title: "Zaloguj nowe konto (OAuth)",
                    subtitle: state.isLoggingInNewAccount
                        ? "Oczekuję na zakończenie logowania w przeglądarce..."
                        : "Uruchamia codex login w izolowanym katalogu — aktywne konto pozostaje bez zmian.",
                    systemImage: "person.badge.plus",
                    actionTitle: state.isLoggingInNewAccount ? "Anuluj" : "Zaloguj",
                    accent: true,
                    isLoading: state.isLoggingInNewAccount,
                    disabled: state.codexCLIPath == nil && !state.isLoggingInNewAccount
                ) {
                    if state.isLoggingInNewAccount {
                        state.cancelOAuthLogin()
                    } else {
                        let label = optionalLabel
                        state.startOAuthLogin(preferredLabel: label) {
                            markAdded(label ?? "nowe konto")
                        }
                    }
                }

                methodCard(
                    title: "Wybierz plik auth.json",
                    subtitle: "Wczytaj zapisaną wcześniej kopię poświadczeń z dysku.",
                    systemImage: "doc",
                    actionTitle: "Wybierz plik",
                    accent: false,
                    disabled: state.isLoggingInNewAccount
                ) {
                    showingFilePicker = true
                }

                methodCard(
                    title: "Zaimportuj bieżące konto",
                    subtitle: state.liveAuthExists ? "Odczytuje ~/.codex/auth.json bez nadpisywania sesji." : "Nie wykryto pliku ~/.codex/auth.json.",
                    systemImage: "tray.and.arrow.down",
                    actionTitle: "Importuj",
                    accent: false,
                    disabled: !state.liveAuthExists || state.isLoggingInNewAccount
                ) {
                    let label = optionalLabel
                    if state.importCurrentAuth(preferredLabel: label) {
                        markAdded(label ?? "bieżące konto")
                    }
                }
            }

            if let error = state.errorMessage {
                Text(error)
                    .font(AppType.meta())
                    .foregroundStyle(palette.danger)
            }

            HStack {
                Spacer()
                Button("Gotowe") {
                    state.cancelOAuthLogin()
                    dismiss()
                }
                .font(AppType.body(.semibold))
                .foregroundStyle(palette.textPrimary)
                .padding(.horizontal, 16)
                .padding(.vertical, 7)
                .background(Capsule(style: .continuous).fill(palette.raised))
                .overlay(Capsule(style: .continuous).strokeBorder(palette.border, lineWidth: 1))
                .buttonStyle(.plain)
            }
        }
        .padding(22)
        .frame(width: 470)
        .background(palette.canvas)
        .fileImporter(
            isPresented: $showingFilePicker,
            allowedContentTypes: [.json],
            allowsMultipleSelection: false
        ) { result in
            guard case .success(let urls) = result, let url = urls.first else { return }
            let access = url.startAccessingSecurityScopedResource()
            defer { if access { url.stopAccessingSecurityScopedResource() } }
            guard let data = try? Data(contentsOf: url) else {
                state.errorMessage = "Nie udało się odczytać wybranego pliku."
                return
            }
            let label = optionalLabel
            if state.importAuthData(data, preferredLabel: label) {
                markAdded(label ?? url.deletingPathExtension().lastPathComponent)
            }
        }
    }

    private func markAdded(_ name: String) {
        lastAddedMessage = "Zapisano: \(name). Możesz dodać kolejne konto."
        labelDraft = ""
    }

    private var optionalLabel: String? {
        let trimmed = labelDraft.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }

    private func methodCard(
        title: String,
        subtitle: String,
        systemImage: String,
        actionTitle: String,
        accent: Bool,
        isLoading: Bool = false,
        disabled: Bool,
        action: @escaping () -> Void
    ) -> some View {
        HStack(spacing: 12) {
            Group {
                if isLoading {
                    ProgressView().controlSize(.small)
                } else {
                    Image(systemName: systemImage)
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(accent ? palette.accent : palette.textPrimary)
                }
            }
            .frame(width: 34, height: 34)
            .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(accent ? palette.accentSoft : palette.raised))

            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(AppType.body(.semibold))
                    .foregroundStyle(palette.textPrimary)
                Text(subtitle)
                    .font(AppType.meta())
                    .foregroundStyle(palette.textMeta)
                    .fixedSize(horizontal: false, vertical: true)
            }

            Spacer(minLength: 8)

            Button(action: action) {
                Text(actionTitle)
                    .font(AppType.meta(.semibold))
                    .foregroundStyle(accent ? palette.onAccent : palette.textPrimary)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 6)
                    .background(Capsule(style: .continuous).fill(accent ? palette.accent : palette.raised))
                    .overlay(
                        Capsule(style: .continuous)
                            .strokeBorder(accent ? .clear : palette.border, lineWidth: 1)
                    )
            }
            .buttonStyle(.plain)
            .disabled(disabled)
            .opacity(disabled ? 0.5 : 1)
        }
        .padding(14)
        .surfaceCard(palette, radius: 14)
    }
}
