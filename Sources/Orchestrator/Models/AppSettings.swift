import Foundation

enum AppTheme: String, Codable, CaseIterable, Identifiable, Sendable {
    case dark
    case light
    case system

    var id: String { rawValue }

    var title: String {
        switch self {
        case .dark: return "Ciemny"
        case .light: return "Jasny"
        case .system: return "Systemowy"
        }
    }
}

enum RefreshPolicy: String, Codable, CaseIterable, Identifiable, Sendable {
    case onReset
    case manual

    var id: String { rawValue }

    var title: String {
        switch self {
        case .onReset: return "Przy resecie (zalecane)"
        case .manual: return "Tylko ręcznie"
        }
    }
}

enum AccountSortMode: String, Codable, CaseIterable, Identifiable, Sendable {
    case recommended
    case soonestReset

    var id: String { rawValue }

    var title: String {
        switch self {
        case .recommended: return "Zalecane"
        case .soonestReset: return "Najbliższy reset"
        }
    }
}

enum WarmupScheduleMode: String, Codable, CaseIterable, Identifiable, Sendable {
    case off
    case afterFiveHourReset
    case dailyTime
    case both

    var id: String { rawValue }

    var title: String {
        switch self {
        case .off: return "Wyłączony"
        case .afterFiveHourReset: return "Po resecie okna 5 godz."
        case .dailyTime: return "Codziennie o godzinie"
        case .both: return "Po resecie i codziennie"
        }
    }

    var triggersAfterReset: Bool {
        self == .afterFiveHourReset || self == .both
    }

    var triggersDaily: Bool {
        self == .dailyTime || self == .both
    }
}

struct AppSettings: Codable, Sendable, Equatable {
    var theme: AppTheme
    var refreshPolicy: RefreshPolicy
    var sortMode: AccountSortMode
    var warmupMode: WarmupScheduleMode
    var dailyWarmupHour: Int
    var dailyWarmupMinute: Int
    var maskEmails: Bool
    var showInDock: Bool

    static let `default` = AppSettings(
        theme: .dark,
        refreshPolicy: .onReset,
        sortMode: .recommended,
        warmupMode: .off,
        dailyWarmupHour: 7,
        dailyWarmupMinute: 30,
        maskEmails: false,
        showInDock: true
    )

    private enum CodingKeys: String, CodingKey {
        case theme
        case refreshPolicy
        case legacyRefreshInterval = "refreshInterval"
        case sortMode
        case warmupMode
        case dailyWarmupHour
        case dailyWarmupMinute
        case maskEmails
        case showInDock
    }

    init(
        theme: AppTheme,
        refreshPolicy: RefreshPolicy,
        sortMode: AccountSortMode,
        warmupMode: WarmupScheduleMode,
        dailyWarmupHour: Int,
        dailyWarmupMinute: Int,
        maskEmails: Bool,
        showInDock: Bool
    ) {
        self.theme = theme
        self.refreshPolicy = refreshPolicy
        self.sortMode = sortMode
        self.warmupMode = warmupMode
        self.dailyWarmupHour = dailyWarmupHour
        self.dailyWarmupMinute = dailyWarmupMinute
        self.maskEmails = maskEmails
        self.showInDock = showInDock
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        theme = try container.decodeIfPresent(AppTheme.self, forKey: .theme) ?? .dark

        if let policy = try container.decodeIfPresent(RefreshPolicy.self, forKey: .refreshPolicy) {
            refreshPolicy = policy
        } else if let legacy = try container.decodeIfPresent(String.self, forKey: .legacyRefreshInterval) {
            // Migrate legacy polling intervals so idle accounts are only checked on reset or manually.
            refreshPolicy = legacy == "manual" ? .manual : .onReset
        } else {
            refreshPolicy = .onReset
        }

        sortMode = try container.decodeIfPresent(AccountSortMode.self, forKey: .sortMode) ?? .recommended
        warmupMode = try container.decodeIfPresent(WarmupScheduleMode.self, forKey: .warmupMode) ?? .off
        dailyWarmupHour = try container.decodeIfPresent(Int.self, forKey: .dailyWarmupHour) ?? 7
        dailyWarmupMinute = try container.decodeIfPresent(Int.self, forKey: .dailyWarmupMinute) ?? 30
        maskEmails = try container.decodeIfPresent(Bool.self, forKey: .maskEmails) ?? false
        showInDock = try container.decodeIfPresent(Bool.self, forKey: .showInDock) ?? true
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(theme, forKey: .theme)
        try container.encode(refreshPolicy, forKey: .refreshPolicy)
        try container.encode(sortMode, forKey: .sortMode)
        try container.encode(warmupMode, forKey: .warmupMode)
        try container.encode(dailyWarmupHour, forKey: .dailyWarmupHour)
        try container.encode(dailyWarmupMinute, forKey: .dailyWarmupMinute)
        try container.encode(maskEmails, forKey: .maskEmails)
        try container.encode(showInDock, forKey: .showInDock)
    }
}
