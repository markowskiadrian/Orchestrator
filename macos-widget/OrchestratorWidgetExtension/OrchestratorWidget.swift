import AppIntents
import SwiftUI
import WidgetKit

enum ProviderFilterOption: String, AppEnum {
    case all
    case codex
    case claude
    case antigravity

    static var typeDisplayRepresentation = TypeDisplayRepresentation(name: "Provider")
    static var caseDisplayRepresentations: [ProviderFilterOption: DisplayRepresentation] = [
        .all: "All Providers",
        .codex: "Codex (CX)",
        .claude: "Claude (CC)",
        .antigravity: "Antigravity (AGY)"
    ]
}

struct OrchestratorWidgetIntent: WidgetConfigurationIntent {
    static var title: LocalizedStringResource = "Orchestrator Limits"
    static var description = IntentDescription("Choose which provider limits to show on your desktop.")

    @Parameter(title: "Provider", default: .all)
    var provider: ProviderFilterOption

    @Parameter(title: "Show 7d bar", default: true)
    var showWeekly: Bool
}

struct OrchestratorEntry: TimelineEntry {
    let date: Date
    let payload: WidgetSnapshotPayload?
    let filter: String
    let showWeekly: Bool
}

struct OrchestratorTimelineProvider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> OrchestratorEntry {
        OrchestratorEntry(date: Date(), payload: samplePayload(), filter: "all", showWeekly: true)
    }

    func snapshot(for configuration: OrchestratorWidgetIntent, in context: Context) async -> OrchestratorEntry {
        let payload = WidgetSnapshotStore.load() ?? (context.isPreview ? samplePayload() : nil)
        return OrchestratorEntry(
            date: Date(),
            payload: payload,
            filter: configuration.provider.rawValue,
            showWeekly: configuration.showWeekly
        )
    }

    func timeline(for configuration: OrchestratorWidgetIntent, in context: Context) async -> Timeline<OrchestratorEntry> {
        let now = Date()
        let payload = WidgetSnapshotStore.load()
        let filter = configuration.provider.rawValue
        var dates: [Date] = [now]

        if let payload {
            for item in WidgetSnapshotStore.filteredItems(payload, filter: filter) {
                if let r5 = WidgetSnapshotStore.parseISO(item.primaryResetAt), r5 > now {
                    dates.append(r5)
                }
                if let r7 = WidgetSnapshotStore.parseISO(item.weeklyResetAt), r7 > now {
                    dates.append(r7)
                }
            }
        }

        let uniqueDates = Array(Set(dates)).sorted().prefix(8)
        let entries = uniqueDates.map {
            OrchestratorEntry(date: $0, payload: payload, filter: filter, showWeekly: configuration.showWeekly)
        }
        let nextReload = Calendar.current.date(byAdding: .minute, value: 15, to: now) ?? now.addingTimeInterval(900)
        return Timeline(entries: entries, policy: .after(nextReload))
    }

    private func samplePayload() -> WidgetSnapshotPayload {
        WidgetSnapshotPayload(
            generatedAt: ISO8601DateFormatter().string(from: Date()),
            language: "en",
            theme: "dark",
            providerFilter: "all",
            compactTarget: WidgetSnapshotCompactTarget(
                id: "sample-1",
                provider: "codex",
                providerName: "Codex",
                title: "you@example.com",
                reason: "full",
                isActive: true,
                primaryPct: 100,
                primaryResetAt: ISO8601DateFormatter().string(from: Date().addingTimeInterval(4 * 3600)),
                weeklyPct: 68,
                weeklyResetAt: ISO8601DateFormatter().string(from: Date().addingTimeInterval(3 * 86400)),
                burnLabel: "~4×5h",
                burnAtRisk: false
            ),
            items: [
                WidgetSnapshotItem(
                    id: "sample-1",
                    provider: "codex",
                    providerName: "Codex",
                    title: "you@example.com",
                    isActive: true,
                    primaryPct: 100,
                    primaryResetAt: ISO8601DateFormatter().string(from: Date().addingTimeInterval(4 * 3600)),
                    weeklyPct: 68,
                    weeklyResetAt: ISO8601DateFormatter().string(from: Date().addingTimeInterval(3 * 86400)),
                    burnLabel: "~4×5h",
                    burnAtRisk: false
                ),
                WidgetSnapshotItem(
                    id: "sample-ag",
                    provider: "antigravity",
                    providerName: "Antigravity",
                    title: "Gemini",
                    isActive: false,
                    primaryPct: 82,
                    primaryResetAt: ISO8601DateFormatter().string(from: Date().addingTimeInterval(2 * 3600)),
                    weeklyPct: 75,
                    weeklyResetAt: ISO8601DateFormatter().string(from: Date().addingTimeInterval(5 * 86400)),
                    burnLabel: "~3×5h",
                    burnAtRisk: false
                )
            ],
            forecast: WidgetSnapshotForecast(
                status: "ok",
                prob24h: 42,
                prob48h: 64,
                likelihoodTier: "likely",
                estimatedNextStartAt: nil,
                isEstimatedOverdue: false
            )
        )
    }
}

private enum Palette {
    static let codex = Color(red: 0.32, green: 0.76, blue: 0.63)
    static let claude = Color(red: 0.89, green: 0.62, blue: 0.47)
    static let antigravity = Color(red: 0.69, green: 0.65, blue: 0.92)
    static let weekly = Color(red: 0.62, green: 0.68, blue: 0.96)
    static let warning = Color(red: 0.91, green: 0.63, blue: 0.42)
    static let danger = Color(red: 0.88, green: 0.42, blue: 0.35)

    static func providerColor(_ provider: String) -> Color {
        switch provider {
        case "claude": return claude
        case "antigravity": return antigravity
        default: return codex
        }
    }

    static func providerMonogram(_ provider: String) -> String {
        switch provider {
        case "claude": return "CC"
        case "antigravity": return "AGY"
        default: return "CX"
        }
    }

    static func barColor(pct: Int?, base: Color) -> Color {
        guard let pct else { return Color.secondary.opacity(0.25) }
        if pct <= 10 { return danger }
        if pct <= 25 { return warning }
        return base
    }

    static func tierColor(_ tier: String) -> Color {
        switch tier {
        case "veryLikely": return danger
        case "likely": return warning
        case "possible": return antigravity
        default: return .secondary
        }
    }

    static func tierLabel(_ tier: String, lang: String) -> String {
        if lang == "pl" {
            switch tier {
            case "veryLikely": return "Bardzo możliwy"
            case "likely": return "Całkiem możliwy"
            case "possible": return "Możliwy"
            default: return "Mało prawdopod."
            }
        }
        switch tier {
        case "veryLikely": return "Very likely"
        case "likely": return "Quite likely"
        case "possible": return "Possible"
        default: return "Unlikely soon"
        }
    }
}

struct OrchestratorWidgetEntryView: View {
    @Environment(\.widgetFamily) private var family
    let entry: OrchestratorEntry

    var body: some View {
        Group {
            if let payload = entry.payload {
                switch family {
                case .systemSmall:
                    smallView(payload)
                case .systemMedium:
                    mediumView(payload)
                default:
                    largeView(payload)
                }
            } else {
                emptyView
            }
        }
        .containerBackground(.fill.tertiary, for: .widget)
    }

    private var emptyView: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 5) {
                Image(systemName: "square.stack.3d.up.fill")
                    .font(.caption)
                    .foregroundStyle(Palette.codex)
                Text("Orchestrator")
                    .font(.caption.weight(.semibold))
            }
            Spacer()
            Text("Open Orchestrator to sync your limits.")
                .font(.caption2)
                .foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }

    private func smallView(_ payload: WidgetSnapshotPayload) -> some View {
        let selection = WidgetSnapshotStore.selectCompactItem(payload, filter: entry.filter, now: entry.date)
        return VStack(alignment: .leading, spacing: 7) {
            if let selection {
                let item = selection.item
                HStack(spacing: 4) {
                    ProviderPill(provider: item.provider, name: item.providerName, compact: true)
                    Spacer(minLength: 2)
                    ReasonIcon(reason: selection.reason)
                }

                Text(item.title)
                    .font(.system(size: 11.5, weight: .semibold))
                    .lineLimit(1)
                    .truncationMode(.middle)

                Spacer(minLength: 0)

                CompactMeter(
                    label: "5h",
                    pct: item.primaryPct,
                    resetISO: item.primaryResetAt,
                    color: Palette.providerColor(item.provider),
                    burnLabel: nil,
                    burnAtRisk: false
                )

                if entry.showWeekly {
                    CompactMeter(
                        label: "7d",
                        pct: item.weeklyPct,
                        resetISO: item.weeklyResetAt,
                        color: Palette.weekly,
                        burnLabel: item.burnLabel,
                        burnAtRisk: item.burnAtRisk
                    )
                }
            } else {
                Text("No items for filter")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }

    private func mediumView(_ payload: WidgetSnapshotPayload) -> some View {
        let selection = WidgetSnapshotStore.selectCompactItem(payload, filter: entry.filter, now: entry.date)
        let pl = payload.language == "pl"

        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                Text("Orchestrator")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                if let selection {
                    ReasonPill(reason: selection.reason, pl: pl)
                }
                Spacer()
                if payload.forecast.status == "ok", let p24 = payload.forecast.prob24h {
                    let c = Palette.tierColor(payload.forecast.likelihoodTier)
                    HStack(spacing: 3) {
                        Image(systemName: "flame.fill")
                            .font(.system(size: 8.5))
                        Text("\(p24)%")
                            .font(.system(size: 10, weight: .semibold).monospacedDigit())
                    }
                    .padding(.horizontal, 6)
                    .padding(.vertical, 2)
                    .background(c.opacity(0.18), in: Capsule())
                    .foregroundStyle(c)
                }
            }

            if let selection {
                let item = selection.item
                HStack(spacing: 6) {
                    ProviderPill(provider: item.provider, name: item.providerName, compact: false)
                    Text(item.title)
                        .font(.system(size: 12.5, weight: .semibold))
                        .lineLimit(1)
                        .truncationMode(.middle)
                    Spacer()
                }

                HStack(spacing: 12) {
                    CompactMeter(
                        label: "5h",
                        pct: item.primaryPct,
                        resetISO: item.primaryResetAt,
                        color: Palette.providerColor(item.provider),
                        burnLabel: nil,
                        burnAtRisk: false
                    )
                    if entry.showWeekly {
                        CompactMeter(
                            label: "7d",
                            pct: item.weeklyPct,
                            resetISO: item.weeklyResetAt,
                            color: Palette.weekly,
                            burnLabel: item.burnLabel,
                            burnAtRisk: item.burnAtRisk
                        )
                    }
                }
            } else {
                Text(pl ? "Brak pasujących kont" : "No matching accounts")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private func largeView(_ payload: WidgetSnapshotPayload) -> some View {
        let allItems = WidgetSnapshotStore.filteredItems(payload, filter: entry.filter)
        let maxVisible = allItems.count > 7 ? 6 : 7
        let items = Array(allItems.prefix(maxVisible))
        let overflowCount = max(0, allItems.count - items.count)
        let pl = payload.language == "pl"

        return VStack(alignment: .leading, spacing: 5) {
            HStack(spacing: 6) {
                Image(systemName: "square.stack.3d.up.fill")
                    .font(.caption2)
                    .foregroundStyle(Palette.codex)
                Text("Orchestrator")
                    .font(.system(size: 11.5, weight: .semibold))
                Spacer()
                if payload.forecast.status == "ok", let p24 = payload.forecast.prob24h {
                    let c = Palette.tierColor(payload.forecast.likelihoodTier)
                    Text("\(Palette.tierLabel(payload.forecast.likelihoodTier, lang: payload.language)) · \(p24)%")
                        .font(.system(size: 9, weight: .semibold).monospacedDigit())
                        .padding(.horizontal, 6)
                        .padding(.vertical, 1.5)
                        .background(c.opacity(0.16), in: Capsule())
                        .foregroundStyle(c)
                }
            }

            if items.isEmpty {
                Spacer()
                Text(pl ? "Brak kont dla wybranego filtra." : "No accounts match the selected filter.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                Spacer()
            } else {
                VStack(alignment: .leading, spacing: 4) {
                    ForEach(items) { item in
                        VStack(alignment: .leading, spacing: 2) {
                            HStack(spacing: 5) {
                                ProviderPill(provider: item.provider, name: item.providerName, compact: false)
                                    .fixedSize()
                                Text(item.title)
                                    .font(.system(size: 10.5, weight: .semibold))
                                    .lineLimit(1)
                                    .truncationMode(.middle)
                                Spacer(minLength: 4)
                                if let burn = item.burnLabel {
                                    Text(burn)
                                        .font(.system(size: 8.5, weight: .semibold).monospacedDigit())
                                        .padding(.horizontal, 4)
                                        .padding(.vertical, 1)
                                        .background((item.burnAtRisk ? Palette.warning : Color.secondary).opacity(0.15), in: Capsule())
                                        .foregroundStyle(item.burnAtRisk ? Palette.warning : .secondary)
                                }
                            }
                            HStack(spacing: 8) {
                                MiniBar(label: "5h", pct: item.primaryPct, color: Palette.providerColor(item.provider))
                                if entry.showWeekly {
                                    MiniBar(label: "7d", pct: item.weeklyPct, color: Palette.weekly)
                                }
                            }
                        }
                        .padding(.vertical, 1)
                        if item.id != items.last?.id {
                            Divider().opacity(0.3)
                        }
                    }
                }
                if overflowCount > 0 {
                    Text(pl ? "+\(overflowCount) więcej w aplikacji" : "+\(overflowCount) more in Orchestrator")
                        .font(.system(size: 9))
                        .foregroundStyle(.tertiary)
                }
            }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

private struct ProviderPill: View {
    let provider: String
    let name: String
    let compact: Bool

    var body: some View {
        let color = Palette.providerColor(provider)
        Text(compact ? Palette.providerMonogram(provider) : name)
            .font(.system(size: 9, weight: .bold))
            .padding(.horizontal, 5)
            .padding(.vertical, 1.5)
            .background(color.opacity(0.15), in: Capsule())
            .foregroundStyle(color)
    }
}

private struct ReasonIcon: View {
    let reason: String

    var body: some View {
        switch reason {
        case "full":
            Image(systemName: "bolt.fill")
                .font(.system(size: 10, weight: .bold))
                .foregroundStyle(Palette.codex)
        case "soonestReset":
            Image(systemName: "clock.arrow.circlepath")
                .font(.system(size: 10, weight: .semibold))
                .foregroundStyle(Palette.warning)
        default:
            Image(systemName: "checkmark.circle.fill")
                .font(.system(size: 10, weight: .semibold))
                .foregroundStyle(.secondary)
        }
    }
}

private struct ReasonPill: View {
    let reason: String
    let pl: Bool

    var body: some View {
        let (icon, label, color): (String, String, Color) = {
            switch reason {
            case "full": return ("bolt.fill", pl ? "Pełny limit" : "Full ready", Palette.codex)
            case "soonestReset": return ("clock.arrow.circlepath", pl ? "Najbliższy reset" : "Next reset", Palette.warning)
            default: return ("checkmark.circle.fill", pl ? "Aktywne" : "Active", .secondary)
            }
        }()

        HStack(spacing: 3) {
            Image(systemName: icon)
                .font(.system(size: 8.5, weight: .bold))
            Text(label)
                .font(.system(size: 9.5, weight: .semibold))
        }
        .padding(.horizontal, 6)
        .padding(.vertical, 2)
        .background(color.opacity(0.16), in: Capsule())
        .foregroundStyle(color)
    }
}

private struct CompactMeter: View {
    let label: String
    let pct: Int?
    let resetISO: String?
    let color: Color
    let burnLabel: String?
    let burnAtRisk: Bool

    var body: some View {
        let fill = Palette.barColor(pct: pct, base: color)
        VStack(alignment: .leading, spacing: 3) {
            HStack(spacing: 4) {
                Text(label)
                    .font(.system(size: 9.5, weight: .semibold))
                    .foregroundStyle(.secondary)
                if let resetDate = WidgetSnapshotStore.parseISO(resetISO), resetDate > Date() {
                    Text(resetDate, style: .relative)
                        .font(.system(size: 8.5).monospacedDigit())
                        .foregroundStyle(.tertiary)
                        .lineLimit(1)
                }
                Spacer(minLength: 2)
                if let burnLabel {
                    Text(burnLabel)
                        .font(.system(size: 8.5, weight: .semibold).monospacedDigit())
                        .foregroundStyle(burnAtRisk ? Palette.warning : .secondary)
                }
                Text(pct != nil ? "\(pct!)%" : "-")
                    .font(.system(size: 10, weight: .bold).monospacedDigit())
                    .foregroundStyle(fill)
            }

            GeometryReader { geo in
                ZStack(alignment: .leading) {
                    Capsule()
                        .fill(Color.secondary.opacity(0.22))
                    if let pct {
                        Capsule()
                            .fill(fill)
                            .frame(width: max(2, geo.size.width * CGFloat(max(0, min(100, pct))) / 100.0))
                    }
                }
            }
            .frame(height: 5)
        }
    }
}

private struct MiniBar: View {
    let label: String
    let pct: Int?
    let color: Color

    var body: some View {
        let fill = Palette.barColor(pct: pct, base: color)
        HStack(spacing: 4) {
            Text(label)
                .font(.system(size: 8.5, weight: .medium))
                .foregroundStyle(.secondary)
            GeometryReader { geo in
                ZStack(alignment: .leading) {
                    Capsule().fill(Color.secondary.opacity(0.2))
                    if let pct {
                        Capsule()
                            .fill(fill)
                            .frame(width: max(2, geo.size.width * CGFloat(max(0, min(100, pct))) / 100.0))
                    }
                }
            }
            .frame(height: 4)
            Text(pct != nil ? "\(pct!)%" : "-")
                .font(.system(size: 9, weight: .semibold).monospacedDigit())
                .foregroundStyle(fill)
                .frame(width: 28, alignment: .trailing)
        }
    }
}

@main
struct OrchestratorWidgetBundle: WidgetBundle {
    var body: some Widget {
        OrchestratorDesktopWidget()
    }
}

struct OrchestratorDesktopWidget: Widget {
    let kind: String = "OrchestratorDesktopWidget"

    var body: some WidgetConfiguration {
        AppIntentConfiguration(
            kind: kind,
            intent: OrchestratorWidgetIntent.self,
            provider: OrchestratorTimelineProvider()
        ) { entry in
            OrchestratorWidgetEntryView(entry: entry)
        }
        .configurationDisplayName("Orchestrator")
        .description("Track Codex, Claude, and Antigravity limits right on your desktop.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
    }
}
