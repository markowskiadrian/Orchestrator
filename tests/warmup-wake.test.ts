import { describe, expect, it } from "vitest";
import {
  buildWakeScript,
  computeDaySlots,
  computeUpcomingSlots,
  computeWakePollDelayMs,
  formatPmsetDate,
  mostRecentWarmupSlot,
  needsWarmupWakeSync,
  nextDailyAnchor,
  nextWarmupSlot,
  resolveWarmupTarget,
  shouldDeferAfterResetWarmup,
  shouldHoldAwakeForSlot
} from "../electron/core/warmup-wake";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const hm = (d: Date) => `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;

describe("warmup-wake", () => {
  it("chains 5h windows from the anchor within a day", () => {
    const slots = computeDaySlots(new Date(2026, 11, 29, 3), 7, 15).map(hm);
    expect(slots).toEqual(["7:15", "12:15", "17:15", "22:15"]);
  });

  it("finds next slot, rolling over to the next day", () => {
    expect(hm(nextWarmupSlot(new Date(2026, 11, 29, 13, 39), 7, 15))).toBe("17:15");
    const next = nextWarmupSlot(new Date(2026, 11, 29, 23, 0), 7, 15);
    expect(next.getDate()).toBe(30);
    expect(hm(next)).toBe("7:15");
  });

  it("finds the most recent slot, rolling back across midnight", () => {
    expect(hm(mostRecentWarmupSlot(new Date(2026, 11, 30, 6, 15, 5), 6, 15))).toBe("6:15");
    const prev = mostRecentWarmupSlot(new Date(2026, 11, 30, 0, 5), 6, 15);
    expect(prev.getDate()).toBe(29);
    expect(hm(prev)).toBe("21:15");
  });

  it("catches up a just-passed slot within grace window instead of skipping 5h", () => {
    const lateWake = new Date(2026, 11, 30, 6, 15, 4);
    const res = resolveWarmupTarget(lateWake, 6, 15, 0);
    expect(res.dueNow).toBe(true);
    expect(hm(res.slot)).toBe("6:15");

    // Once that slot ran, it advances to the next 5h window.
    const afterRun = resolveWarmupTarget(lateWake, 6, 15, res.slot.getTime());
    expect(afterRun.dueNow).toBe(false);
    expect(hm(afterRun.slot)).toBe("11:15");

    // Past the 15-minute grace window it skips to the next slot.
    const wayLate = new Date(2026, 11, 30, 6, 35);
    const skipped = resolveWarmupTarget(wayLate, 6, 15, 0);
    expect(skipped.dueNow).toBe(false);
    expect(hm(skipped.slot)).toBe("11:15");
  });

  it("holds the Mac awake only when close to the next slot", () => {
    const slot = new Date(2026, 11, 30, 6, 15, 0);
    expect(shouldHoldAwakeForSlot(new Date(2026, 11, 30, 6, 13, 30), slot)).toBe(true);
    expect(shouldHoldAwakeForSlot(new Date(2026, 11, 30, 6, 10, 0), slot)).toBe(false);
  });

  it("schedules wakes shortly before each upcoming slot", () => {
    const now = new Date(2026, 11, 29, 13, 39);
    const slots = computeUpcomingSlots(now, 7, 15, 2);
    expect(slots.map(hm)).toEqual(["17:15", "22:15", "7:15", "12:15", "17:15", "22:15"]);
    expect(formatPmsetDate(slots[0])).toBe("12/29/26 17:13:30");
  });

  it("builds a script that cancels old wakes and schedules new", () => {
    const s = buildWakeScript(["12/29/26 17:13:30"], ["12/30/26 07:13:30"]);
    expect(s).toContain('pmset schedule cancel wake "12/29/26 17:13:30"');
    expect(s).toContain('pmset schedule wake "12/30/26 07:13:30"');
  });

  it("polls fast (<=10s) when within 5 minutes of a slot so DarkWake grabs caffeinate before sleep", () => {
    expect(computeWakePollDelayMs(10 * 60_000, false)).toBe(60_000);
    expect(computeWakePollDelayMs(4 * 60_000, false)).toBe(10_000);
    expect(computeWakePollDelayMs(3_500, false)).toBe(3_500);
    expect(computeWakePollDelayMs(500, false)).toBe(1_000);
    expect(computeWakePollDelayMs(30_000, true)).toBe(1_000);
  });

  it("detects when saved pmset wake coverage is missing, stale, or mismatched", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orchestrator-wake-test-"));
    const stateFile = path.join(dir, "warmup-wake.json");
    const nowMs = Date.UTC(2026, 11, 30, 10, 0, 0);

    try {
      expect(needsWarmupWakeSync(true, 6, 15, stateFile, nowMs)).toBe(true);
      expect(needsWarmupWakeSync(false, 6, 15, stateFile, nowMs)).toBe(false);

      fs.writeFileSync(
        stateFile,
        JSON.stringify({ dates: ["12/31/26 06:13:30"], anchor: "6:15", until: nowMs + 4 * 24 * 60 * 60_000 })
      );
      expect(needsWarmupWakeSync(true, 6, 15, stateFile, nowMs)).toBe(false);
      expect(needsWarmupWakeSync(true, 7, 0, stateFile, nowMs)).toBe(true);
      expect(needsWarmupWakeSync(false, 6, 15, stateFile, nowMs)).toBe(true);

      fs.writeFileSync(
        stateFile,
        JSON.stringify({ dates: ["12/31/26 06:13:30"], anchor: "6:15", until: nowMs + 24 * 60 * 60_000 })
      );
      expect(needsWarmupWakeSync(true, 6, 15, stateFile, nowMs)).toBe(true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("defers after-reset warmups during the 5h pre-anchor quiet window so all accounts align at the morning anchor", () => {
    const anchor = nextDailyAnchor(new Date(2026, 11, 31, 2, 15), 6, 15);
    expect(anchor.getDate()).toBe(31);
    expect(hm(anchor)).toBe("6:15");

    // 02:15, 04:43, 05:23 are all within 5h before 06:15 -> MUST defer to 06:15.
    for (const [h, m] of [[1, 16], [2, 15], [4, 43], [5, 23], [6, 14]] as const) {
      const res = shouldDeferAfterResetWarmup(new Date(2026, 11, 31, h, m), 6, 15);
      expect(res.defer).toBe(true);
      expect(res.reason).toBe("pre-anchor-quiet");
      expect(hm(res.nextSlot)).toBe("6:15");
    }

    // 10:21 is 54 min before 11:15 -> snaps to 11:15 instead of drifting all day.
    const preSlot = shouldDeferAfterResetWarmup(new Date(2026, 11, 31, 10, 21), 6, 15);
    expect(preSlot.defer).toBe(true);
    expect(preSlot.reason).toBe("pre-slot-snap");
    expect(hm(preSlot.nextSlot)).toBe("11:15");

    // Mid-window daytime resets (>60 min before next slot and >5h before tomorrow's 06:15) run immediately.
    for (const [h, m] of [[7, 30], [12, 16], [17, 10], [22, 30], [0, 30]] as const) {
      const res = shouldDeferAfterResetWarmup(new Date(2026, 11, 31, h, m), 6, 15);
      expect(res.defer).toBe(false);
      expect(res.reason).toBeNull();
    }
  });
});
