import Foundation
import XCTest
@testable import Orchestrator

final class JWTParserTests: XCTestCase {
    private func makeSyntheticJWT(payload: [String: Any]) throws -> String {
        let headerData = try JSONSerialization.data(withJSONObject: ["alg": "none", "typ": "JWT"])
        let payloadData = try JSONSerialization.data(withJSONObject: payload)
        return "\(base64URL(headerData)).\(base64URL(payloadData)).sig"
    }

    private func base64URL(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    func testParsesOpenAIAuthClaims() throws {
        let token = try makeSyntheticJWT(payload: [
            "email": "user@example.test",
            "name": "Test User",
            "aud": ["client_synthetic_123"],
            "exp": 1_900_000_000,
            "https://api.openai.com/auth": [
                "chatgpt_account_id": "acct_001",
                "chatgpt_user_id": "usr_001",
                "chatgpt_plan_type": "plus",
                "chatgpt_subscription_active_until": "2027-01-15T12:00:00Z",
                "organizations": [
                    ["id": "org_1", "title": "Personal", "is_default": true]
                ]
            ]
        ])

        let meta = JWTParser.parseMetadata(from: token)
        XCTAssertEqual(meta.email, "user@example.test")
        XCTAssertEqual(meta.name, "Test User")
        XCTAssertEqual(meta.accountId, "acct_001")
        XCTAssertEqual(meta.userId, "usr_001")
        XCTAssertEqual(meta.planType, "plus")
        XCTAssertEqual(meta.organizationTitle, "Personal")
        XCTAssertEqual(meta.clientId, "client_synthetic_123")
        XCTAssertNotNil(meta.subscriptionUntil)
        XCTAssertNotNil(meta.expiresAt)
    }

    func testMalformedTokenReturnsEmptyMetadata() {
        let meta = JWTParser.parseMetadata(from: "not-a-jwt")
        XCTAssertNil(meta.email)
        XCTAssertNil(meta.accountId)
        XCTAssertNil(meta.planType)
    }
}
