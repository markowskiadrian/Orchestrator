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

enum RefreshInterval: String, Codable, CaseIterable, Identifiable, Sendable {
    case twoMinutes
    case fiveMinutes
    case fifteenMinutes
    case manual

    var id: String { rawValue }

    var title: String {
        switch self {
        case .twoMinutes: return "Co 2 min"
        case .fiveMinutes: return "Co 5 min"
        case .fifteenMinutes: return "Co 15 min"
        case .manual: return "Ręcznie"
        }
    }

    var seconds: TimeInterval? {
        switch self {
        case .twoMinutes: return 120
        case .fiveMinutes: return 300
        case .fifteenMinutes: return 900
        case .manual: return nil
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
    var refreshInterval: RefreshInterval
    var warmupMode: WarmupScheduleMode
    var dailyWarmupHour: Int
    var dailyWarmupMinute: Int
    var maskEmails: Bool
    var showInDock: Bool

    static let `default` = AppSettings(
        theme: .dark,
        refreshInterval: .fiveMinutes,
        warmupMode: .off,
        dailyWarmupHour: 7,
        dailyWarmupMinute: 30,
        maskEmails: false,
        showInDock: true
    )
}
