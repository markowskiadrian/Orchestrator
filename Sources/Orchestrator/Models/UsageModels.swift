import Foundation

struct RateLimitWindow: Codable, Sendable, Equatable {
    var usedPercent: Double
    var limitWindowSeconds: Int
    var resetAfterSeconds: Int?
    var resetAt: Date?

    var remainingPercent: Double {
        max(0, min(100, 100 - usedPercent))
    }

    var isFiveHourWindow: Bool {
        limitWindowSeconds > 0 && limitWindowSeconds <= 21_600
    }

    var isWeeklyWindow: Bool {
        limitWindowSeconds >= 500_000
    }

    func resetCountdown(relativeTo now: Date = Date()) -> String? {
        let seconds: Int
        if let resetAt {
            seconds = Int(resetAt.timeIntervalSince(now))
        } else if let resetAfterSeconds {
            seconds = resetAfterSeconds
        } else {
            return nil
        }

        return CountdownFormatter.format(seconds: seconds)
    }

    func resolvedResetDate(fetchedAt: Date) -> Date? {
        if let resetAt { return resetAt }
        guard let resetAfterSeconds else { return nil }
        return fetchedAt.addingTimeInterval(TimeInterval(resetAfterSeconds))
    }
}

struct AdditionalRateLimit: Codable, Sendable, Equatable, Identifiable {
    var id: String { name }
    var name: String
    var primaryWindow: RateLimitWindow?
    var secondaryWindow: RateLimitWindow?
}

struct CodexUsageSnapshot: Codable, Sendable, Equatable {
    var planType: String?
    var allowed: Bool
    var limitReached: Bool
    var primaryWindow: RateLimitWindow?
    var secondaryWindow: RateLimitWindow?
    var additionalLimits: [AdditionalRateLimit]
    var fetchedAt: Date

    var isStale: Bool {
        Date().timeIntervalSince(fetchedAt) > 900
    }
}

struct AntigravityQuotaBucket: Codable, Sendable, Equatable, Identifiable {
    var id: String
    var label: String
    var usedPercent: Double?
    var remainingPercent: Double?
    var detailText: String?
    var resetAt: Date?
    var resetLabel: String?

    var effectiveRemainingPercent: Double? {
        if let remainingPercent {
            return max(0, min(100, remainingPercent))
        }
        if let usedPercent {
            return max(0, min(100, 100 - usedPercent))
        }
        return nil
    }

    func resetCountdown(relativeTo now: Date = Date()) -> String? {
        if let resetAt {
            return CountdownFormatter.format(seconds: Int(resetAt.timeIntervalSince(now)))
        }
        return resetLabel
    }
}

enum AntigravityStatus: Sendable, Equatable {
    case connected
    case signedOut
    case cliMissing
    case error(String)
}

struct AntigravitySnapshot: Sendable, Equatable {
    var status: AntigravityStatus
    var email: String?
    var plan: String?
    var creditsSummary: String?
    var buckets: [AntigravityQuotaBucket]
    var rawOutput: String?
    var fetchedAt: Date

    static func placeholder(_ status: AntigravityStatus = .signedOut) -> AntigravitySnapshot {
        AntigravitySnapshot(
            status: status,
            email: nil,
            plan: nil,
            creditsSummary: nil,
            buckets: [],
            rawOutput: nil,
            fetchedAt: Date()
        )
    }
}

enum CountdownFormatter {
    static func format(seconds rawSeconds: Int) -> String {
        if rawSeconds <= 0 {
            return "teraz"
        }

        let minutesTotal = max(1, (rawSeconds + 59) / 60)
        let days = minutesTotal / (24 * 60)
        let hours = (minutesTotal % (24 * 60)) / 60
        let minutes = minutesTotal % 60

        if days > 0 {
            let dayWord = days == 1 ? "dzień" : "dni"
            return hours > 0 ? "\(days) \(dayWord) \(hours) godz." : "\(days) \(dayWord)"
        }
        if hours > 0 {
            return minutes > 0 ? "\(hours) godz. \(minutes) min" : "\(hours) godz."
        }
        return "\(minutes) min"
    }
}
