import { describe, expect, it } from "vitest";
import {
  buildWakeScript,
  computeDaySlots,
  computeUpcomingSlots,
  formatPmsetDate,
  nextWarmupSlot
} from "../electron/core/warmup-wake";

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
});
