import { describe, expect, it } from "vitest";
import {
  classifyForecastLikelihood,
  computeEstimatedNextWindow,
  decodeCodexResetForecast,
  evaluateBurnReminder
} from "../electron/core/codex-reset-forecast";
import type { CodexAccount } from "../electron/core/types";

describe("codex-reset forecast", () => {
  const now = new Date("2026-12-28T12:00:00Z");

  it("decodes forecast payload and computes probabilities", () => {
    const snap = decodeCodexResetForecast({
      mode: "model",
      updated_at: "2026-12-28T11:55:00Z",
      probabilities: { rounded_24h: 42, rounded_48h: 71 },
      confidence: "medium",
      last_reset_at: "2026-12-25T16:00:00Z",
      cadence: { recent_median_days: 3, accelerating: true },
      time_window: { start_hour: 15, end_hour: 18, label: "15:00-18:00 UTC" }
    }, now);

    expect(snap.status).toBe("ok");
    expect(snap.probability24h).toBe(42);
    expect(snap.probability48h).toBe(71);
    expect(snap.accelerating).toBe(true);
    expect(snap.estimatedNextStartAt).toBeTruthy();
  });

  it("marks overdue reset window accurately", () => {
    const est = computeEstimatedNextWindow(
      "2026-12-20T12:00:00Z",
      3,
      { startHourUtc: 15, endHourUtc: 18, label: "15:00-18:00 UTC" },
      now.getTime()
    );
    expect(est.isOverdue).toBe(true);
    expect(est.startAt).not.toBeNull();
  });

  it("evaluates burnNow when active signal or high probability is present", () => {
    const forecast = decodeCodexResetForecast({
      probabilities: { rounded_24h: 65, rounded_48h: 85 },
      confidence: "high"
    }, now);
    const acc: CodexAccount = {
      id: "1",
      label: "Work",
      email: "w@example.test",
      accountId: "a1",
      userId: "u1",
      planType: "team",
      subscriptionUntil: null,
      rawAuthJson: "{}",
      warmupEnabled: true,
      lastWarmupAt: null,
      lastWarmupStatus: null,
      cachedUsage: {
        planType: "team",
        allowed: true,
        limitReached: false,
        additionalLimits: [],
        fetchedAt: now.toISOString(),
        primaryWindow: { usedPercent: 0, limitWindowSeconds: 18000, resetAfterSeconds: null, resetAt: null },
        secondaryWindow: { usedPercent: 20, limitWindowSeconds: 604800, resetAfterSeconds: null, resetAt: null }
      },
      addedAt: now.toISOString()
    };

    const summary = evaluateBurnReminder(forecast, [acc], "1", {
      resetForecastEnabled: true,
      resetBurnThresholdPct: 35
    }, now.getTime());

    expect(summary.level).toBe("burnNow");
    expect(summary.likelihoodTier).toBe("veryLikely");
    expect(summary.accountsWithHeadroom).toBe(1);
    expect(summary.bestCandidate?.accountId).toBe("1");
    expect(summary.bestCandidate?.label).toBe("w@example.test");
  });

  it("classifies likelihood tiers cleanly across probability thresholds", () => {
    expect(classifyForecastLikelihood(11, 20, false)).toBe("unlikely");
    expect(classifyForecastLikelihood(26, 30, false)).toBe("possible");
    expect(classifyForecastLikelihood(15, 45, false)).toBe("possible");
    expect(classifyForecastLikelihood(42, 50, false)).toBe("likely");
    expect(classifyForecastLikelihood(20, 62, false)).toBe("likely");
    expect(classifyForecastLikelihood(65, 80, false)).toBe("veryLikely");
    expect(classifyForecastLikelihood(10, 15, true)).toBe("veryLikely");
  });
});
