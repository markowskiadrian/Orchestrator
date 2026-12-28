import SwiftUI
import WidgetKit

@main
struct OrchestratorWidgetsApp: App {
    init() {
        if CommandLine.arguments.contains("--reload-widgets") {
            WidgetCenter.shared.reloadAllTimelines()
            exit(0)
        }
    }

    var body: some Scene {
        WindowGroup("Orchestrator Widgets") {
            HelperContentView()
                .frame(minWidth: 380, minHeight: 240)
        }
        .windowResizability(.contentSize)
    }
}

private struct HelperContentView: View {
    @State private var snapshot: WidgetSnapshotPayload? = WidgetSnapshotStore.load()
    @State private var refreshedAt: Date? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 10) {
                Image(systemName: "rectangle.grid.2x2.fill")
                    .font(.system(size: 20, weight: .semibold))
                    .foregroundStyle(Color.accentColor)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Orchestrator Desktop Widgets")
                        .font(.headline)
                    Text(statusLine)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                Spacer()
            }

            Divider()

            VStack(alignment: .leading, spacing: 6) {
                Label("Right-click your macOS Desktop and choose Edit Widgets.", systemImage: "1.circle.fill")
                Label("Search for Orchestrator and pick Small, Medium, or Large.", systemImage: "2.circle.fill")
                Label("Right-click the added widget to filter by Codex, Claude, or Antigravity.", systemImage: "3.circle.fill")
            }
            .font(.callout)
            .foregroundStyle(.primary)

            Spacer()

            HStack {
                if let refreshedAt {
                    Text("Refreshed \(refreshedAt.formatted(date: .omitted, time: .shortened))")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                }
                Spacer()
                Button("Refresh Widgets") {
                    snapshot = WidgetSnapshotStore.load()
                    WidgetCenter.shared.reloadAllTimelines()
                    refreshedAt = Date()
                }
                .buttonStyle(.borderedProminent)
            }
        }
        .padding(20)
        .onAppear {
            snapshot = WidgetSnapshotStore.load()
            WidgetCenter.shared.reloadAllTimelines()
        }
    }

    private var statusLine: String {
        guard let snapshot else {
            return "Waiting for data from Orchestrator.app"
        }
        return "\(snapshot.items.count) tracked quota item(s) synced"
    }
}
