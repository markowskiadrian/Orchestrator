import { describe, expect, it } from "vitest";
import { computeWeeklyPacing } from "../src/lib/format";

describe("computeWeeklyPacing", () => {
  const weekSec = 604_800;
  const nowMs = Date.UTC(2026, 11, 28, 12, 0, 0);

  it("reports positive delta when burning faster than linear weekly pace", () => {
    // 50% of week elapsed (3.5 days remaining), 70% used (30% remaining) => +20%
    const resetAt = new Date(nowMs + (weekSec / 2) * 1000).toISOString();
    const pacing = computeWeeklyPacing(30, resetAt, null, weekSec, nowMs);
    expect(pacing).not.toBeNull();
    expect(pacing?.elapsedPct).toBe(50);
    expect(pacing?.usedPct).toBe(70);
    expect(pacing?.deltaPct).toBe(20);
    expect(pacing?.expectedRemainingPct).toBeCloseTo(50, 1);
  });

  it("reports negative delta when ahead of weekly budget", () => {
    // 50% elapsed, 30% used (70% remaining) => -20%
    const resetAt = new Date(nowMs + (weekSec / 2) * 1000).toISOString();
    const pacing = computeWeeklyPacing(70, resetAt, null, weekSec, nowMs);
    expect(pacing?.deltaPct).toBe(-20);
  });

  it("returns null when reset date or remaining percent is missing", () => {
    expect(computeWeeklyPacing(null, new Date(nowMs + 86_400_000).toISOString(), null, weekSec, nowMs)).toBeNull();
    expect(computeWeeklyPacing(50, null, null, weekSec, nowMs)).toBeNull();
  });
});
