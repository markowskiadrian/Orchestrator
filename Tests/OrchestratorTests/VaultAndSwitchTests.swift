import Foundation
import XCTest
@testable import Orchestrator

final class VaultAndSwitchTests: XCTestCase {
    private func makeTempDir() throws -> URL {
        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("orchestrator-tests-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    private func makeAuthJSON(accountId: String, email: String, plan: String, access: String, lastRefresh: String) throws -> Data {
        let header = Data("{\"alg\":\"none\"}".utf8).base64EncodedString()
            .replacingOccurrences(of: "=", with: "")
        let payloadObj: [String: Any] = [
            "email": email,
            "https://api.openai.com/auth": [
                "chatgpt_account_id": accountId,
                "chatgpt_plan_type": plan
            ]
        ]
        let payloadData = try JSONSerialization.data(withJSONObject: payloadObj)
        let payload = payloadData.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
        let syntheticID = "\(header).\(payload).sig"

        let root: [String: Any] = [
            "auth_mode": "chatgpt",
            "last_refresh": lastRefresh,
            "custom_flag": true,
            "tokens": [
                "account_id": accountId,
                "id_token": syntheticID,
                "access_token": access,
                "refresh_token": "rt_\(accountId)"
            ]
        ]
        return try JSONSerialization.data(withJSONObject: root, options: [.sortedKeys])
    }

    func testVaultPersistsWith0600AndDeduplicates() throws {
        let tempDir = try makeTempDir()
        defer { try? FileManager.default.removeItem(at: tempDir) }

        let vaultURL = tempDir.appendingPathComponent("vault.json")
        let store = VaultStore(vaultURL: vaultURL)

        var accounts: [CodexAccount] = []
        let firstData = try makeAuthJSON(
            accountId: "acct_a",
            email: "a@example.test",
            plan: "plus",
            access: "at_v1",
            lastRefresh: "2026-12-01T10:00:00Z"
        )
        let added = try store.upsertAccount(from: firstData, preferredLabel: "Praca", into: &accounts)
        XCTAssertEqual(accounts.count, 1)
        XCTAssertEqual(added.label, "Praca")

        let secondData = try makeAuthJSON(
            accountId: "acct_a",
            email: "a@example.test",
            plan: "pro",
            access: "at_v2",
            lastRefresh: "2026-12-02T10:00:00Z"
        )
        _ = try store.upsertAccount(from: secondData, into: &accounts)
        XCTAssertEqual(accounts.count, 1)
        XCTAssertEqual(accounts[0].label, "Praca")
        XCTAssertEqual(accounts[0].planType, "pro")
        XCTAssertEqual(accounts[0].parsedPayload?.tokens?.accessToken, "at_v2")

        try store.save(VaultData(accounts: accounts, settings: .default))
        let attrs = try FileManager.default.attributesOfItem(atPath: vaultURL.path)
        let perms = (attrs[.posixPermissions] as? NSNumber)?.intValue
        XCTAssertEqual(perms, 0o600)

        let reloaded = store.load()
        XCTAssertEqual(reloaded.accounts.count, 1)
        XCTAssertEqual(reloaded.accounts[0].label, "Praca")
    }

    func testSwitchSyncsRotatedLiveTokensBeforeReplacing() throws {
        let tempDir = try makeTempDir()
        defer { try? FileManager.default.removeItem(at: tempDir) }

        let authURL = tempDir.appendingPathComponent("auth.json")
        let switcher = CodexSwitchService(authFileURL: authURL)
        let store = VaultStore(vaultURL: tempDir.appendingPathComponent("vault.json"))

        let oldA = try makeAuthJSON(
            accountId: "acct_a",
            email: "a@example.test",
            plan: "plus",
            access: "at_old",
            lastRefresh: "2026-12-01T10:00:00Z"
        )
        let rotatedA = try makeAuthJSON(
            accountId: "acct_a",
            email: "a@example.test",
            plan: "plus",
            access: "at_rotated",
            lastRefresh: "2026-12-03T10:00:00Z"
        )
        let dataB = try makeAuthJSON(
            accountId: "acct_b",
            email: "b@example.test",
            plan: "pro",
            access: "at_b",
            lastRefresh: "2026-12-02T10:00:00Z"
        )

        var accounts: [CodexAccount] = []
        _ = try store.upsertAccount(from: oldA, preferredLabel: "A", into: &accounts)
        let accountB = try store.upsertAccount(from: dataB, preferredLabel: "B", into: &accounts)

        try SecureFileWriter.writeAtomically(rotatedA, to: authURL)
        try switcher.switchTo(account: accountB, vaultAccounts: &accounts)

        XCTAssertEqual(accounts[0].parsedPayload?.tokens?.accessToken, "at_rotated")
        XCTAssertEqual(switcher.detectActiveIdentifier().accountId, "acct_b")

        let attrs = try FileManager.default.attributesOfItem(atPath: authURL.path)
        let perms = (attrs[.posixPermissions] as? NSNumber)?.intValue
        XCTAssertEqual(perms, 0o600)
    }

    func testUpdatingTokensPreservesUnknownKeys() throws {
        let initial = try makeAuthJSON(
            accountId: "acct_x",
            email: "x@example.test",
            plan: "plus",
            access: "old_access",
            lastRefresh: "2026-12-01T10:00:00Z"
        )
        let updated = try CodexAuthPayload.updatingTokens(
            in: initial,
            accessToken: "new_access",
            refreshToken: nil,
            idToken: nil
        )
        let obj = try XCTUnwrap(JSONSerialization.jsonObject(with: updated) as? [String: Any])
        XCTAssertEqual(obj["custom_flag"] as? Bool, true)
        let tokens = try XCTUnwrap(obj["tokens"] as? [String: Any])
        XCTAssertEqual(tokens["access_token"] as? String, "new_access")
        XCTAssertEqual(tokens["refresh_token"] as? String, "rt_acct_x")
    }
}
