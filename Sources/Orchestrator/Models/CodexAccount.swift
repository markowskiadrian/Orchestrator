import Foundation

struct CodexAuthTokens: Codable, Sendable, Equatable {
    var idToken: String?
    var accessToken: String?
    var refreshToken: String?
    var accountId: String?

    enum CodingKeys: String, CodingKey {
        case idToken = "id_token"
        case accessToken = "access_token"
        case refreshToken = "refresh_token"
        case accountId = "account_id"
    }
}

struct CodexAuthPayload: Codable, Sendable, Equatable {
    var authMode: String?
    var openAIAPIKey: String?
    var tokens: CodexAuthTokens?
    var lastRefresh: String?

    enum CodingKeys: String, CodingKey {
        case authMode = "auth_mode"
        case openAIAPIKey = "OPENAI_API_KEY"
        case tokens
        case lastRefresh = "last_refresh"
    }

    static func decode(from data: Data) throws -> CodexAuthPayload {
        try JSONDecoder().decode(CodexAuthPayload.self, from: data)
    }

    /// Updates token fields inside the original JSON dictionary so unknown keys written by Codex CLI stay intact.
    static func updatingTokens(
        in rawJSON: Data,
        accessToken: String?,
        refreshToken: String?,
        idToken: String?,
        lastRefresh: Date = Date()
    ) throws -> Data {
        guard var root = try JSONSerialization.jsonObject(with: rawJSON) as? [String: Any] else {
            throw CodexAuthError.invalidJSON
        }

        var tokens = (root["tokens"] as? [String: Any]) ?? [:]
        if let accessToken, !accessToken.isEmpty {
            tokens["access_token"] = accessToken
        }
        if let refreshToken, !refreshToken.isEmpty {
            tokens["refresh_token"] = refreshToken
        }
        if let idToken, !idToken.isEmpty {
            tokens["id_token"] = idToken
        }
        root["tokens"] = tokens

        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        root["last_refresh"] = formatter.string(from: lastRefresh)

        return try JSONSerialization.data(withJSONObject: root, options: [.prettyPrinted, .sortedKeys])
    }
}

struct JWTMetadata: Sendable, Equatable {
    var email: String?
    var name: String?
    var accountId: String?
    var userId: String?
    var planType: String?
    var subscriptionUntil: Date?
    var organizationTitle: String?
    var clientId: String?
    var expiresAt: Date?
}

struct CodexAccount: Codable, Identifiable, Sendable, Equatable {
    var id: UUID
    var label: String
    var email: String
    var accountId: String
    var planType: String
    var subscriptionUntil: Date?
    var rawAuthJSON: Data
    var warmupEnabled: Bool
    var lastWarmupAt: Date?
    var lastWarmupStatus: String?
    var cachedUsage: CodexUsageSnapshot?
    var addedAt: Date

    var displayEmail: String {
        email.isEmpty ? "Brak e-maila" : email
    }

    var maskedEmail: String {
        guard let atIndex = email.firstIndex(of: "@") else {
            return email.isEmpty ? "Ukryte konto" : "••••"
        }
        let local = email[..<atIndex]
        let domain = email[atIndex...]
        let visiblePrefix = local.prefix(2)
        return "\(visiblePrefix)•••\(domain)"
    }

    var displayPlan: String {
        switch planType.lowercased() {
        case "plus": return "Plus"
        case "pro": return "Pro"
        case "prolite": return "Pro Lite"
        case "team": return "Team"
        case "enterprise": return "Enterprise"
        case "free": return "Free"
        case "": return "Plan nieznany"
        default: return planType.capitalized
        }
    }

    var parsedPayload: CodexAuthPayload? {
        try? CodexAuthPayload.decode(from: rawAuthJSON)
    }

    var lastRefreshDate: Date? {
        guard let raw = parsedPayload?.lastRefresh else { return nil }
        return DateParser.parseISO8601(raw)
    }
}

enum CodexAuthError: LocalizedError, Sendable {
    case invalidJSON
    case missingTokens
    case missingRefreshToken
    case fileNotFound(String)
    case permissionFailure(String)
    case networkFailure(String)
    case unauthorized(String)

    var errorDescription: String? {
        switch self {
        case .invalidJSON:
            return "Plik auth.json ma nieprawidłowy format JSON."
        case .missingTokens:
            return "Plik auth.json nie zawiera tokenów logowania."
        case .missingRefreshToken:
            return "Brak refresh_token — zaloguj się ponownie."
        case .fileNotFound(let path):
            return "Nie znaleziono pliku: \(path)"
        case .permissionFailure(let path):
            return "Nie udało się ustawić uprawnień 0600 dla: \(path)"
        case .networkFailure(let message):
            return message
        case .unauthorized(let message):
            return message
        }
    }
}

enum DateParser {
    static func parseISO8601(_ value: String) -> Date? {
        let withFractions = ISO8601DateFormatter()
        withFractions.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = withFractions.date(from: value) {
            return date
        }

        let plain = ISO8601DateFormatter()
        plain.formatOptions = [.withInternetDateTime]
        return plain.date(from: value)
    }
}
