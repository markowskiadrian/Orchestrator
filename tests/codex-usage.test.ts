import { describe, expect, it } from "vitest";
import { decodeCodexUsage } from "../electron/core/codex-usage";

describe("decodeCodexUsage", () => {
  it("decodes primary, secondary and additional windows", () => {
    const snapshot = decodeCodexUsage({
      plan_type: "pro",
      rate_limit: {
        allowed: true,
        limit_reached: false,
        primary_window: {
          used_percent: 28,
          limit_window_seconds: 18000,
          reset_after_seconds: 7200,
          reset_at: 1800000000
        },
        secondary_window: {
          used_percent: 65,
          limit_window_seconds: 604800,
          reset_after_seconds: 172800
        }
      },
      additional_rate_limits: [
        {
          limit_name: "Spark",
          rate_limit: {
            primary_window: { used_percent: 10, limit_window_seconds: 18000 }
          }
        }
      ]
    });

    expect(snapshot.planType).toBe("pro");
    expect(snapshot.limitReached).toBe(false);
    expect(snapshot.primaryWindow?.usedPercent).toBe(28);
    expect(snapshot.secondaryWindow?.usedPercent).toBe(65);
    expect(snapshot.additionalLimits[0]?.name).toBe("Spark");
  });
});
