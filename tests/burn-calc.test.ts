import { describe, expect, it } from "vitest";
import {
  computePoolBurnWindows,
  computeTotalBurnedWindows,
  computeWeeklyBurnWindows,
  getAntigravityPctPerFiveHour
} from "../electron/core/burn-calc";
import type { AntigravitySnapshot, CodexAccount } from "../electron/core/types";

describe("burn-calc", () => {
  const nowMs = Date.UTC(2026, 11, 28, 12, 0, 0);

  it("estimates 5h windows needed and available cleanly", () => {
    const res = computeWeeklyBurnWindows({
      weeklyRemainingPct: 80,
      weeklyResetAt: new Date(nowMs + 50 * 3_600_000).toISOString(),
      weeklyPctPerFiveHour: 16,
      nowMs
    });
    expect(res?.windowsNeeded).toBe(5);
    expect(res?.windowsAvailable).toBe(10);
    expect(res?.atRisk).toBe(false);
    expect(res?.label).toBe("~5×5h");
  });

  it("flags atRisk when needed windows exceed remaining 5h cycles", () => {
    const res = computeWeeklyBurnWindows({
      weeklyRemainingPct: 80,
      weeklyResetAt: new Date(nowMs + 12 * 3_600_000).toISOString(),
      weeklyPctPerFiveHour: 16,
      nowMs
    });
    expect(res?.windowsAvailable).toBe(2);
    expect(res?.atRisk).toBe(true);
  });

  it("returns null when weekly remaining is zero or missing", () => {
    expect(computeWeeklyBurnWindows({ weeklyRemainingPct: 0, weeklyResetAt: null, weeklyPctPerFiveHour: 16, nowMs })).toBeNull();
    expect(computeWeeklyBurnWindows({ weeklyRemainingPct: null, weeklyResetAt: null, weeklyPctPerFiveHour: 16, nowMs })).toBeNull();
  });

  it("aggregates pool burn windows across linked accounts", () => {
    const make = (id: string, weeklyUsed: number): CodexAccount => ({
      id,
      label: id,
      email: `${id}@example.test`,
      accountId: id,
      userId: id,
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
        fetchedAt: new Date(nowMs).toISOString(),
        primaryWindow: null,
        secondaryWindow: {
          usedPercent: weeklyUsed,
          limitWindowSeconds: 604800,
          resetAfterSeconds: null,
          resetAt: new Date(nowMs + 100 * 3_600_000).toISOString()
        }
      },
      addedAt: new Date(nowMs).toISOString()
    });

    const pool = computePoolBurnWindows([make("a", 20), make("b", 52)], 16, nowMs);
    expect(pool.accountCount).toBe(2);
    expect(pool.totalNeeded).toBe(8);
  });

  it("computes Antigravity burn windows for Gemini (25%) and Claude / GPT (50%)", () => {
    const agSettings = {
      antigravityGeminiPctPerFiveHour: 25,
      antigravityClaudePctPerFiveHour: 50
    };
    expect(getAntigravityPctPerFiveHour("Gemini", agSettings)).toBe(25);
    expect(getAntigravityPctPerFiveHour("Claude / GPT", agSettings)).toBe(50);

    const gemini = computeWeeklyBurnWindows({
      weeklyRemainingPct: 100,
      weeklyResetAt: new Date(nowMs + 100 * 3_600_000).toISOString(),
      weeklyPctPerFiveHour: getAntigravityPctPerFiveHour("Gemini", agSettings),
      nowMs
    });
    expect(gemini?.windowsNeeded).toBe(4);
    expect(gemini?.label).toBe("~4×5h");

    const claudeGpt = computeWeeklyBurnWindows({
      weeklyRemainingPct: 100,
      weeklyResetAt: new Date(nowMs + 100 * 3_600_000).toISOString(),
      weeklyPctPerFiveHour: getAntigravityPctPerFiveHour("Claude / GPT", agSettings),
      nowMs
    });
    expect(claudeGpt?.windowsNeeded).toBe(2);
    expect(claudeGpt?.label).toBe("~2×5h");
  });

  it("computes total burned 5h windows across Codex, Claude, and Antigravity", () => {
    const codexAcc: CodexAccount = {
      id: "cx1",
      label: "cx",
      email: "cx@example.test",
      accountId: "ws",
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
        fetchedAt: new Date(nowMs).toISOString(),
        primaryWindow: null,
        secondaryWindow: { usedPercent: 32, limitWindowSeconds: 604800, resetAfterSeconds: null, resetAt: null }
      },
      addedAt: new Date(nowMs).toISOString()
    };

    const antigravity: AntigravitySnapshot = {
      status: "connected",
      description: null,
      groups: [
        {
          name: "Gemini",
          description: null,
          buckets: [{ id: "g7", label: "7d", window: "weekly", remainingPercent: 50, resetAt: null, resetLabel: null, description: null }]
        },
        {
          name: "Claude / GPT",
          description: null,
          buckets: [{ id: "c7", label: "7d", window: "weekly", remainingPercent: 50, resetAt: null, resetLabel: null, description: null }]
        }
      ],
      rawOutput: null,
      errorMessage: null,
      fetchedAt: new Date(nowMs).toISOString()
    };

    const res = computeTotalBurnedWindows({
      accounts: [codexAcc],
      claudeAccounts: [],
      antigravity,
      settings: {
        weeklyPctPerFiveHour: 16,
        antigravityGeminiPctPerFiveHour: 25,
        antigravityClaudePctPerFiveHour: 50
      }
    });
    // 32/16 = 2.0 (Codex) + 50/25 = 2.0 (Gemini) + 50/50 = 1.0 (Claude / GPT) = 5.0
    expect(res.sampleCount).toBe(3);
    expect(res.totalBurned).toBe(5);
    expect(res.label).toBe("5");

    // 42/16 = 2.625 + 50/25 = 2.0 = 4.625 -> rounds to integer 5
    const rounded = computeTotalBurnedWindows({
      accounts: [{
        ...codexAcc,
        cachedUsage: {
          ...codexAcc.cachedUsage!,
          secondaryWindow: { usedPercent: 42, limitWindowSeconds: 604800, resetAfterSeconds: null, resetAt: null }
        }
      }],
      claudeAccounts: [],
      antigravity: {
        ...antigravity,
        groups: [antigravity.groups[0]]
      },
      settings: {
        weeklyPctPerFiveHour: 16,
        antigravityGeminiPctPerFiveHour: 25,
        antigravityClaudePctPerFiveHour: 50
      }
    });
    expect(rounded.totalBurned).toBe(5);
    expect(rounded.label).toBe("5");
  });
});
