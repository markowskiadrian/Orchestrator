import { describe, expect, it } from "vitest";
import { addClaudePlaceholders, decodeClaudeUsage, upsertClaudeAccount } from "../electron/core/claude";

describe("claude provider helpers", () => {
  it("decodes five_hour and seven_day utilization windows", () => {
    const snap = decodeClaudeUsage({
      five_hour: { utilization: 37, resets_at: "2026-12-28T15:00:00Z" },
      seven_day: { utilization: 100, resets_at: "2027-01-03T10:00:00Z" }
    });
    expect(snap.primaryWindow?.usedPercent).toBe(37);
    expect(snap.primaryWindow?.resetAt).toBe("2026-12-28T15:00:00Z");
    expect(snap.secondaryWindow?.usedPercent).toBe(100);
    expect(snap.limitReached).toBe(true);
  });

  it("adds placeholders and links credentials without losing label", () => {
    const added = addClaudePlaceholders([], [{ label: "Studio", email: "studio@example.test" }]);
    expect(added.added).toBe(1);
    expect(added.accounts[0].rawCredentialsJson).toBeNull();

    const creds = JSON.stringify({
      claudeAiOauth: {
        accessToken: "sk-ant-oat01-synthetic-token",
        subscriptionType: "max",
        email: "studio@example.test"
      }
    });
    const linked = upsertClaudeAccount(added.accounts, creds, { targetSlotId: added.accounts[0].id });
    expect(linked.accounts).toHaveLength(1);
    expect(linked.account.label).toBe("Studio");
    expect(linked.account.planType).toBe("max");
  });
});
