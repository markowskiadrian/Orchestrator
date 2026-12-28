import { describe, expect, it } from "vitest";
import { parseJwtMetadata } from "../electron/core/jwt";

function makeSyntheticJwt(payload: Record<string, unknown>): string {
  const b64url = (obj: unknown) =>
    Buffer.from(JSON.stringify(obj))
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
  return `${b64url({ alg: "none", typ: "JWT" })}.${b64url(payload)}.sig`;
}

describe("parseJwtMetadata", () => {
  it("extracts OpenAI auth claims from id_token", () => {
    const token = makeSyntheticJwt({
      email: "user@example.test",
      name: "Test User",
      aud: ["client_synthetic_123"],
      exp: 1900000000,
      "https://api.openai.com/auth": {
        chatgpt_account_id: "acct_001",
        chatgpt_user_id: "usr_001",
        chatgpt_plan_type: "plus",
        chatgpt_subscription_active_until: "2027-01-15T12:00:00Z",
        organizations: [{ id: "org_1", title: "Personal", is_default: true }]
      }
    });

    const meta = parseJwtMetadata(token);
    expect(meta.email).toBe("user@example.test");
    expect(meta.name).toBe("Test User");
    expect(meta.accountId).toBe("acct_001");
    expect(meta.planType).toBe("plus");
    expect(meta.clientId).toBe("client_synthetic_123");
    expect(meta.organizationTitle).toBe("Personal");
  });

  it("handles malformed tokens cleanly", () => {
    const meta = parseJwtMetadata("not-a-jwt");
    expect(meta.email).toBeNull();
    expect(meta.accountId).toBeNull();
  });
});
