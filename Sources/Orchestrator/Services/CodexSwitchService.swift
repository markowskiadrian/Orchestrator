import Foundation

struct CodexSwitchService: Sendable {
    let authFileURL: URL

    init(authFileURL: URL? = nil) {
        if let authFileURL {
            self.authFileURL = authFileURL
        } else {
            self.authFileURL = FileManager.default.homeDirectoryForCurrentUser
                .appendingPathComponent(".codex", isDirectory: true)
                .appendingPathComponent("auth.json")
        }
    }

    var authFileExists: Bool {
        FileManager.default.fileExists(atPath: authFileURL.path)
    }

    func readActiveAuthData() -> Data? {
        try? Data(contentsOf: authFileURL)
    }

    func detectActiveIdentifier() -> (accountId: String?, email: String?) {
        guard let data = readActiveAuthData(),
              let payload = try? CodexAuthPayload.decode(from: data) else {
            return (nil, nil)
        }
        let meta = JWTParser.parseMetadata(from: payload.tokens?.idToken)
        return (payload.tokens?.accountId ?? meta.accountId, meta.email)
    }

    func matches(account: CodexAccount, active: (accountId: String?, email: String?)) -> Bool {
        if let activeId = active.accountId, !activeId.isEmpty, activeId == account.accountId {
            return true
        }
        if let activeEmail = active.email, !activeEmail.isEmpty,
           activeEmail.caseInsensitiveCompare(account.email) == .orderedSame {
            return true
        }
        return false
    }

    /// Saves rotated tokens from the live ~/.codex/auth.json back into the matching vault entry before overwriting it.
    @discardableResult
    func syncActiveTokensBack(into accounts: inout [CodexAccount]) -> Bool {
        guard let activeData = readActiveAuthData(),
              let activePayload = try? CodexAuthPayload.decode(from: activeData) else {
            return false
        }

        let meta = JWTParser.parseMetadata(from: activePayload.tokens?.idToken)
        let identifier = (activePayload.tokens?.accountId ?? meta.accountId, meta.email)

        guard let index = accounts.firstIndex(where: { matches(account: $0, active: identifier) }) else {
            return false
        }

        guard activeData != accounts[index].rawAuthJSON else {
            return false
        }

        let liveDate = activePayload.lastRefresh.flatMap(DateParser.parseISO8601) ?? .distantPast
        let storedDate = accounts[index].lastRefreshDate ?? .distantPast
        guard liveDate >= storedDate else {
            return false
        }

        accounts[index].rawAuthJSON = activeData
        if let plan = meta.planType, !plan.isEmpty {
            accounts[index].planType = plan
        }
        if let until = meta.subscriptionUntil {
            accounts[index].subscriptionUntil = until
        }
        return true
    }

    func switchTo(account: CodexAccount, vaultAccounts: inout [CodexAccount]) throws {
        syncActiveTokensBack(into: &vaultAccounts)
        guard let target = vaultAccounts.first(where: { $0.id == account.id }) else {
            throw CodexAuthError.fileNotFound(account.label)
        }
        try SecureFileWriter.writeAtomically(target.rawAuthJSON, to: authFileURL)
    }
}
