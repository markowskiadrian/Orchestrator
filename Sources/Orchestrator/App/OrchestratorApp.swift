import AppKit
import SwiftUI

@main
struct OrchestratorApp: App {
    @State private var state = AppState()

    var body: some Scene {
        MenuBarExtra {
            MenuBarView(state: state)
                .preferredColorScheme(resolvedScheme)
        } label: {
            MenuBarLabel(percentText: state.menuBarPercentText)
        }
        .menuBarExtraStyle(.window)

        Window("Orchestrator", id: "main") {
            DashboardView(state: state)
                .preferredColorScheme(resolvedScheme)
                .frame(minWidth: 640, minHeight: 460)
        }
        .defaultSize(width: 780, height: 600)
        .windowStyle(.hiddenTitleBar)
        .windowResizability(.contentMinSize)
    }

    private var resolvedScheme: ColorScheme? {
        switch state.settings.theme {
        case .dark: return .dark
        case .light: return .light
        case .system: return nil
        }
    }
}

private struct MenuBarLabel: View {
    let percentText: String?

    var body: some View {
        HStack(spacing: 4) {
            Image(systemName: "square.stack.3d.up.fill")
                .symbolRenderingMode(.hierarchical)
            if let percentText {
                Text(percentText)
                    .font(.system(size: 12, weight: .medium).monospacedDigit())
            }
        }
    }
}
