import Foundation

struct CodexUsageFetchResult: Sendable {
    var snapshot: CodexUsageSnapshot
    var updatedAuthJSON: Data?
}

struct CodexUsageService: Sendable {
    private static let usageURL = URL(string: "https://chatgpt.com/backend-api/wham/usage")!
    private static let oauthTokenURL = URL(string: "https://auth.openai.com/oauth/token")!
    private static let fallbackClientID = "app_EMoamEEZ73f0CkXaXp7hrann"

    private let session: URLSession

    init(session: URLSession = .shared) {
        self.session = session
    }

    func fetchUsage(for account: CodexAccount) async throws -> CodexUsageFetchResult {
        var currentJSON = account.rawAuthJSON
        var payload = try CodexAuthPayload.decode(from: currentJSON)
        guard let accessToken = payload.tokens?.accessToken, !accessToken.isEmpty else {
            throw CodexAuthError.missingTokens
        }

        let meta = JWTParser.parseMetadata(from: payload.tokens?.idToken)
        let accountId = payload.tokens?.accountId ?? meta.accountId ?? account.accountId

        let (data, status) = try await requestUsage(accessToken: accessToken, accountId: accountId)
        if status == 401 {
            // Retry once after refreshing the rotated OAuth token.
            let refreshed = try await refreshTokens(rawAuthJSON: currentJSON, payload: payload, meta: meta)
            currentJSON = refreshed
            payload = try CodexAuthPayload.decode(from: currentJSON)
            guard let newAccess = payload.tokens?.accessToken, !newAccess.isEmpty else {
                throw CodexAuthError.missingTokens
            }
            let (retryData, retryStatus) = try await requestUsage(accessToken: newAccess, accountId: accountId)
            guard (200...299).contains(retryStatus) else {
                throw CodexAuthError.unauthorized("Sesja wygasła (HTTP \(retryStatus)). Zaloguj konto ponownie.")
            }
            let snapshot = try Self.decodeUsageResponse(retryData)
            return CodexUsageFetchResult(snapshot: snapshot, updatedAuthJSON: currentJSON)
        }

        guard (200...299).contains(status) else {
            throw CodexAuthError.networkFailure("Nie udało się pobrać limitów Codex (HTTP \(status)).")
        }

        let snapshot = try Self.decodeUsageResponse(data)
        return CodexUsageFetchResult(snapshot: snapshot, updatedAuthJSON: nil)
    }

    private func requestUsage(accessToken: String, accountId: String) async throws -> (Data, Int) {
        var request = URLRequest(url: Self.usageURL)
        request.httpMethod = "GET"
        request.timeoutInterval = 20
        request.setValue("Bearer \(accessToken)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue("codex-cli/0.165.0", forHTTPHeaderField: "User-Agent")
        if !accountId.isEmpty {
            request.setValue(accountId, forHTTPHeaderField: "ChatGPT-Account-Id")
        }

        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else {
            throw CodexAuthError.networkFailure("Nieprawidłowa odpowiedź serwera.")
        }
        return (data, http.statusCode)
    }

    private func refreshTokens(rawAuthJSON: Data, payload: CodexAuthPayload, meta: JWTMetadata) async throws -> Data {
        guard let refreshToken = payload.tokens?.refreshToken, !refreshToken.isEmpty else {
            throw CodexAuthError.missingRefreshToken
        }

        let clientId = meta.clientId ?? Self.fallbackClientID
        var request = URLRequest(url: Self.oauthTokenURL)
        request.httpMethod = "POST"
        request.timeoutInterval = 20
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")

        var components = URLComponents()
        components.queryItems = [
            URLQueryItem(name: "grant_type", value: "refresh_token"),
            URLQueryItem(name: "refresh_token", value: refreshToken),
            URLQueryItem(name: "client_id", value: clientId)
        ]
        request.httpBody = components.percentEncodedQuery?.data(using: .utf8)

        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode) else {
            let code = (response as? HTTPURLResponse)?.statusCode ?? 0
            throw CodexAuthError.unauthorized("Nie udało się odświeżyć tokenu (HTTP \(code)).")
        }

        guard let json = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw CodexAuthError.invalidJSON
        }

        return try CodexAuthPayload.updatingTokens(
            in: rawAuthJSON,
            accessToken: json["access_token"] as? String,
            refreshToken: json["refresh_token"] as? String,
            idToken: json["id_token"] as? String
        )
    }

    static func decodeUsageResponse(_ data: Data, fetchedAt: Date = Date()) throws -> CodexUsageSnapshot {
        guard let root = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw CodexAuthError.invalidJSON
        }

        let planType = root["plan_type"] as? String
        let rateLimit = root["rate_limit"] as? [String: Any] ?? [:]
        let allowed = (rateLimit["allowed"] as? Bool) ?? true
        let limitReached = (rateLimit["limit_reached"] as? Bool) ?? false

        let primary = parseWindow(rateLimit["primary_window"] as? [String: Any])
        let secondary = parseWindow(rateLimit["secondary_window"] as? [String: Any])

        var additional: [AdditionalRateLimit] = []
        if let list = root["additional_rate_limits"] as? [[String: Any]] {
            for item in list {
                let name = (item["limit_name"] as? String)
                    ?? (item["name"] as? String)
                    ?? (item["metered_feature"] as? String)
                    ?? "Dodatkowy limit"
                let nested = (item["rate_limit"] as? [String: Any]) ?? item
                let p = parseWindow(nested["primary_window"] as? [String: Any])
                let s = parseWindow(nested["secondary_window"] as? [String: Any])
                if p != nil || s != nil {
                    additional.append(AdditionalRateLimit(name: name, primaryWindow: p, secondaryWindow: s))
                }
            }
        }

        return CodexUsageSnapshot(
            planType: planType,
            allowed: allowed,
            limitReached: limitReached,
            primaryWindow: primary,
            secondaryWindow: secondary,
            additionalLimits: additional,
            fetchedAt: fetchedAt
        )
    }

    private static func parseWindow(_ dict: [String: Any]?) -> RateLimitWindow? {
        guard let dict else { return nil }

        let usedPercent: Double
        if let value = dict["used_percent"] as? Double {
            usedPercent = value
        } else if let value = dict["used_percent"] as? Int {
            usedPercent = Double(value)
        } else if let value = dict["used_percent"] as? NSNumber {
            usedPercent = value.doubleValue
        } else {
            return nil
        }

        let windowSeconds = (dict["limit_window_seconds"] as? Int)
            ?? (dict["limit_window_seconds"] as? NSNumber)?.intValue
            ?? 0
        let resetAfter = (dict["reset_after_seconds"] as? Int)
            ?? (dict["reset_after_seconds"] as? NSNumber)?.intValue

        let resetAt: Date?
        if let ts = dict["reset_at"] as? TimeInterval {
            resetAt = Date(timeIntervalSince1970: ts)
        } else if let ts = dict["reset_at"] as? Int {
            resetAt = Date(timeIntervalSince1970: TimeInterval(ts))
        } else if let raw = dict["reset_at"] as? String {
            resetAt = DateParser.parseISO8601(raw)
        } else {
            resetAt = nil
        }

        return RateLimitWindow(
            usedPercent: usedPercent,
            limitWindowSeconds: windowSeconds,
            resetAfterSeconds: resetAfter,
            resetAt: resetAt
        )
    }
}
