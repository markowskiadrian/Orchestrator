import Foundation

struct VaultData: Codable, Sendable, Equatable {
    var accounts: [CodexAccount]
    var settings: AppSettings

    static let empty = VaultData(accounts: [], settings: .default)
}

struct VaultStore: Sendable {
    let vaultURL: URL

    init(vaultURL: URL? = nil) {
        if let vaultURL {
            self.vaultURL = vaultURL
        } else {
            let appSupport = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
            self.vaultURL = appSupport
                .appendingPathComponent("Orchestrator", isDirectory: true)
                .appendingPathComponent("vault.json")
        }
    }

    func load() -> VaultData {
        guard let data = try? Data(contentsOf: vaultURL) else {
            return .empty
        }
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return (try? decoder.decode(VaultData.self, from: data)) ?? .empty
    }

    func save(_ vault: VaultData) throws {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        encoder.dateEncodingStrategy = .iso8601
        let data = try encoder.encode(vault)
        try SecureFileWriter.writeAtomically(data, to: vaultURL)
    }

    /// Parses auth.json and either updates an existing account's tokens (preserving custom label/warm-up toggle) or appends a new entry.
    func upsertAccount(
        from rawAuthJSON: Data,
        preferredLabel: String? = nil,
        into accounts: inout [CodexAccount]
    ) throws -> CodexAccount {
        let payload = try CodexAuthPayload.decode(from: rawAuthJSON)
        guard let tokens = payload.tokens,
              (tokens.accessToken != nil || tokens.idToken != nil) else {
            throw CodexAuthError.missingTokens
        }

        let meta = JWTParser.parseMetadata(from: tokens.idToken)
        let resolvedAccountId = tokens.accountId ?? meta.accountId ?? ""
        let resolvedEmail = meta.email ?? ""
        let resolvedPlan = meta.planType ?? ""

        if let index = accounts.firstIndex(where: { existing in
            if !resolvedAccountId.isEmpty && existing.accountId == resolvedAccountId {
                return true
            }
            if !resolvedEmail.isEmpty && existing.email.caseInsensitiveCompare(resolvedEmail) == .orderedSame {
                return true
            }
            return false
        }) {
            accounts[index].rawAuthJSON = rawAuthJSON
            if !resolvedAccountId.isEmpty {
                accounts[index].accountId = resolvedAccountId
            }
            if !resolvedEmail.isEmpty {
                accounts[index].email = resolvedEmail
            }
            if !resolvedPlan.isEmpty {
                accounts[index].planType = resolvedPlan
            }
            if let until = meta.subscriptionUntil {
                accounts[index].subscriptionUntil = until
            }
            if let preferredLabel, !preferredLabel.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                accounts[index].label = preferredLabel.trimmingCharacters(in: .whitespacesAndNewlines)
            }
            return accounts[index]
        }

        let defaultLabel: String
        if let preferredLabel, !preferredLabel.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            defaultLabel = preferredLabel.trimmingCharacters(in: .whitespacesAndNewlines)
        } else if let name = meta.name, !name.isEmpty {
            defaultLabel = name
        } else if let prefix = resolvedEmail.split(separator: "@").first {
            defaultLabel = String(prefix)
        } else {
            defaultLabel = "Konto \(accounts.count + 1)"
        }

        let newAccount = CodexAccount(
            id: UUID(),
            label: defaultLabel,
            email: resolvedEmail,
            accountId: resolvedAccountId,
            planType: resolvedPlan,
            subscriptionUntil: meta.subscriptionUntil,
            rawAuthJSON: rawAuthJSON,
            warmupEnabled: true,
            lastWarmupAt: nil,
            lastWarmupStatus: nil,
            cachedUsage: nil,
            addedAt: Date()
        )
        accounts.append(newAccount)
        return newAccount
    }
}
