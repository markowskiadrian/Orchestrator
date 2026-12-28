import AppKit
import SwiftUI

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    func applicationDidFinishLaunching(_ notification: Notification) {
        // Ensure the dashboard window comes to front when launched from Finder or Spotlight.
        DispatchQueue.main.async {
            NSApplication.shared.activate(ignoringOtherApps: true)
            if let window = NSApplication.shared.windows.first(where: { $0.canBecomeMain }) {
                window.makeKeyAndOrderFront(nil)
            }
        }
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag {
            if let window = sender.windows.first(where: { $0.canBecomeMain }) {
                window.makeKeyAndOrderFront(nil)
            }
        }
        sender.activate(ignoringOtherApps: true)
        return true
    }
}

@main
struct OrchestratorApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @State private var state = AppState()

    var body: some Scene {
        // Declaring Window before MenuBarExtra makes SwiftUI open the dashboard on launch.
        Window("Orchestrator", id: "main") {
            DashboardView(state: state)
                .preferredColorScheme(resolvedScheme)
                .frame(minWidth: 640, minHeight: 460)
                .onAppear {
                    state.applyDockVisibility()
                }
        }
        .defaultSize(width: 780, height: 600)
        .windowStyle(.titleBar)
        .windowResizability(.contentMinSize)

        MenuBarExtra {
            MenuBarView(state: state)
                .preferredColorScheme(resolvedScheme)
        } label: {
            MenuBarLabel(percentText: state.menuBarPercentText)
        }
        .menuBarExtraStyle(.window)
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
