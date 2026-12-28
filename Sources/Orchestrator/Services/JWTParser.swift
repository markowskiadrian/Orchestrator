import Foundation

enum JWTParser {
    private static let openAIAuthClaim = "https://api.openai.com/auth"

    static func parseMetadata(from idToken: String?) -> JWTMetadata {
        guard let idToken, let payload = decodePayload(idToken) else {
            return JWTMetadata()
        }

        let auth = payload[openAIAuthClaim] as? [String: Any]
        let orgs = auth?["organizations"] as? [[String: Any]]
        let defaultOrg = orgs?.first(where: { ($0["is_default"] as? Bool) == true }) ?? orgs?.first

        let clientId: String?
        if let audString = payload["aud"] as? String {
            clientId = audString
        } else if let audList = payload["aud"] as? [String] {
            clientId = audList.first
        } else {
            clientId = nil
        }

        let expiresAt: Date?
        if let exp = payload["exp"] as? TimeInterval {
            expiresAt = Date(timeIntervalSince1970: exp)
        } else if let expInt = payload["exp"] as? Int {
            expiresAt = Date(timeIntervalSince1970: TimeInterval(expInt))
        } else {
            expiresAt = nil
        }

        let subscriptionUntil: Date?
        if let rawUntil = auth?["chatgpt_subscription_active_until"] as? String {
            subscriptionUntil = DateParser.parseISO8601(rawUntil)
        } else {
            subscriptionUntil = nil
        }

        return JWTMetadata(
            email: payload["email"] as? String,
            name: payload["name"] as? String,
            accountId: auth?["chatgpt_account_id"] as? String,
            userId: auth?["chatgpt_user_id"] as? String ?? auth?["user_id"] as? String,
            planType: auth?["chatgpt_plan_type"] as? String,
            subscriptionUntil: subscriptionUntil,
            organizationTitle: defaultOrg?["title"] as? String,
            clientId: clientId,
            expiresAt: expiresAt
        )
    }

    static func decodePayload(_ jwt: String) -> [String: Any]? {
        let segments = jwt.split(separator: ".", omittingEmptySubsequences: false)
        guard segments.count >= 2 else { return nil }

        guard let data = decodeBase64URL(String(segments[1])) else { return nil }
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    }

    private static func decodeBase64URL(_ input: String) -> Data? {
        var base64 = input
            .replacingOccurrences(of: "-", with: "+")
            .replacingOccurrences(of: "_", with: "/")

        let remainder = base64.count % 4
        if remainder > 0 {
            base64.append(String(repeating: "=", count: 4 - remainder))
        }

        return Data(base64Encoded: base64)
    }
}
