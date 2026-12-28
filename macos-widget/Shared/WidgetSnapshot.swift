import Foundation

struct WidgetSnapshotPayload: Codable {
    let generatedAt: String
    let language: String
    let theme: String
    let providerFilter: String
    let compactTarget: WidgetSnapshotCompactTarget?
    let items: [WidgetSnapshotItem]
    let forecast: WidgetSnapshotForecast
}

struct WidgetSnapshotItem: Codable, Identifiable {
    let id: String
    let provider: String
    let providerName: String
    let title: String
    let isActive: Bool
    let primaryPct: Int?
    let primaryResetAt: String?
    let weeklyPct: Int?
    let weeklyResetAt: String?
    let burnLabel: String?
    let burnAtRisk: Bool
}

struct WidgetSnapshotCompactTarget: Codable, Identifiable {
    let id: String
    let provider: String
    let providerName: String
    let title: String
    let reason: String
    let isActive: Bool
    let primaryPct: Int?
    let primaryResetAt: String?
    let weeklyPct: Int?
    let weeklyResetAt: String?
    let burnLabel: String?
    let burnAtRisk: Bool

    var asItem: WidgetSnapshotItem {
        WidgetSnapshotItem(
            id: id,
            provider: provider,
            providerName: providerName,
            title: title,
            isActive: isActive,
            primaryPct: primaryPct,
            primaryResetAt: primaryResetAt,
            weeklyPct: weeklyPct,
            weeklyResetAt: weeklyResetAt,
            burnLabel: burnLabel,
            burnAtRisk: burnAtRisk
        )
    }
}

struct WidgetSnapshotForecast: Codable {
    let status: String
    let prob24h: Int?
    let prob48h: Int?
    let likelihoodTier: String
    let estimatedNextStartAt: String?
    let isEstimatedOverdue: Bool
}

enum WidgetSnapshotStore {
    static let extensionBundleId = "app.orchestrator.widgets.extension"

    /// Resolves the snapshot file inside the sandboxed extension's own Application Support container.
    static func snapshotURL() -> URL {
        let fm = FileManager.default
        if let appSupport = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask).first {
            return appSupport
                .appendingPathComponent("Orchestrator", isDirectory: true)
                .appendingPathComponent("widget-snapshot.json")
        }
        return URL(fileURLWithPath: NSHomeDirectory())
            .appendingPathComponent("Library/Application Support/Orchestrator/widget-snapshot.json")
    }

    /// Host app path pointing directly at the widget extension's sandbox container snapshot.
    static func hostSnapshotURL() -> URL {
        let home = realHomeDirectory()
        return home
            .appendingPathComponent("Library/Containers/\(extensionBundleId)/Data/Library/Application Support/Orchestrator/widget-snapshot.json")
    }

    static func fallbackHostSnapshotURL() -> URL {
        realHomeDirectory()
            .appendingPathComponent("Library/Application Support/Orchestrator/widget-snapshot.json")
    }

    static func realHomeDirectory() -> URL {
        if let pw = getpwuid(getuid()), let dir = pw.pointee.pw_dir {
            return URL(fileURLWithPath: String(cString: dir), isDirectory: true)
        }
        return URL(fileURLWithPath: NSHomeDirectory(), isDirectory: true)
    }

    static func load() -> WidgetSnapshotPayload? {
        let decoder = JSONDecoder()
        let candidates = [snapshotURL(), hostSnapshotURL(), fallbackHostSnapshotURL()]
        for url in candidates {
            if let data = try? Data(contentsOf: url),
               let payload = try? decoder.decode(WidgetSnapshotPayload.self, from: data) {
                return payload
            }
        }
        return nil
    }

    static func parseISO(_ iso: String?) -> Date? {
        guard let iso, !iso.isEmpty else { return nil }
        let withFrac = ISO8601DateFormatter()
        withFrac.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = withFrac.date(from: iso) { return date }
        let plain = ISO8601DateFormatter()
        plain.formatOptions = [.withInternetDateTime]
        return plain.date(from: iso)
    }

    static func filteredItems(_ payload: WidgetSnapshotPayload, filter: String) -> [WidgetSnapshotItem] {
        guard filter != "all" else { return payload.items }
        return payload.items.filter { $0.provider == filter }
    }

    static func selectCompactItem(_ payload: WidgetSnapshotPayload, filter: String, now: Date = Date()) -> (item: WidgetSnapshotItem, reason: String)? {
        if filter == "all" || filter == payload.providerFilter, let compact = payload.compactTarget {
            return (compact.asItem, compact.reason)
        }

        let pool = filteredItems(payload, filter: filter)
        guard !pool.isEmpty else { return nil }

        let fullOnes = pool.filter { ($0.primaryPct ?? -1) >= 99 && ($0.weeklyPct ?? 1) > 0 }
        if let bestFull = fullOnes.sorted(by: { ($0.weeklyPct ?? 0) > ($1.weeklyPct ?? 0) }).first {
            return (bestFull, "full")
        }

        let withResets: [(WidgetSnapshotItem, Date)] = pool.compactMap { item in
            let dates = [parseISO(item.primaryResetAt), parseISO(item.weeklyResetAt)]
                .compactMap { $0 }
                .filter { $0 > now.addingTimeInterval(-60) }
            guard let soonest = dates.min() else { return nil }
            return (item, soonest)
        }.sorted(by: { $0.1 < $1.1 })

        if let next = withResets.first {
            return (next.0, "soonestReset")
        }

        if let active = pool.first(where: { $0.isActive }) {
            return (active, "active")
        }
        return (pool[0], "active")
    }
}
