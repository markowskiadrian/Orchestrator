import { execFile } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

export const WINDOW_MS = 5 * 60 * 60_000;
export const WAKE_LEAD_MS = 90_000;
export const WAKE_HORIZON_DAYS = 7;
export const CATCH_UP_GRACE_MS = 15 * 60_000;
export const HOLD_AWAKE_LEAD_MS = WAKE_LEAD_MS + 30_000;
export const PRE_SLOT_SNAP_MS = 60 * 60_000;
export const POLL_FAST_THRESHOLD_MS = 5 * 60_000;
export const POLL_FAST_INTERVAL_MS = 10_000;
export const POLL_NORMAL_INTERVAL_MS = 60_000;

/** Start times of consecutive 5h windows on one calendar day, beginning at the anchor time. */
export function computeDaySlots(day: Date, anchorHour: number, anchorMinute: number): Date[] {
  const first = new Date(day);
  first.setHours(Math.min(23, Math.max(0, Math.floor(anchorHour))), Math.min(59, Math.max(0, Math.floor(anchorMinute))), 0, 0);
  const slots: Date[] = [];
  for (let t = first.getTime(); new Date(t).getDate() === first.getDate(); t += WINDOW_MS) {
    slots.push(new Date(t));
  }
  return slots;
}

/** Next window start strictly after `from`. */
export function nextWarmupSlot(from: Date, anchorHour: number, anchorMinute: number): Date {
  for (let d = 0; d <= 2; d++) {
    const day = new Date(from);
    day.setDate(day.getDate() + d);
    const hit = computeDaySlots(day, anchorHour, anchorMinute).find((s) => s.getTime() > from.getTime());
    if (hit) return hit;
  }
  throw new Error("no warmup slot found");
}

/** Most recent window start at or before `from`. */
export function mostRecentWarmupSlot(from: Date, anchorHour: number, anchorMinute: number): Date {
  const fromMs = from.getTime();
  let best: Date | null = null;
  for (let d = 0; d >= -2; d--) {
    const day = new Date(from);
    day.setDate(day.getDate() + d);
    for (const s of computeDaySlots(day, anchorHour, anchorMinute)) {
      if (s.getTime() <= fromMs && (!best || s.getTime() > best.getTime())) {
        best = s;
      }
    }
  }
  if (!best) throw new Error("no previous warmup slot found");
  return best;
}

/**
 * Resolves the slot to target right now: returns the just-passed slot when still inside the
 * catch-up grace window (so waking up slightly after the exact minute never skips a window),
 * otherwise returns the next upcoming slot.
 */
export function resolveWarmupTarget(
  from: Date,
  anchorHour: number,
  anchorMinute: number,
  lastWarmupSlotMs: number,
  graceMs: number = CATCH_UP_GRACE_MS
): { slot: Date; dueNow: boolean } {
  const prev = mostRecentWarmupSlot(from, anchorHour, anchorMinute);
  const elapsed = from.getTime() - prev.getTime();
  if (elapsed >= 0 && elapsed <= graceMs && prev.getTime() !== lastWarmupSlotMs) {
    return { slot: prev, dueNow: true };
  }
  return { slot: nextWarmupSlot(from, anchorHour, anchorMinute), dueNow: false };
}

/** Returns true when the next scheduled slot is close enough that the Mac should stay awake. */
export function shouldHoldAwakeForSlot(
  from: Date,
  slot: Date,
  holdLeadMs: number = HOLD_AWAKE_LEAD_MS
): boolean {
  const remaining = slot.getTime() - from.getTime();
  return remaining <= holdLeadMs;
}

/** Next occurrence of the daily anchor (first slot of the day) strictly after `from`. */
export function nextDailyAnchor(from: Date, anchorHour: number, anchorMinute: number): Date {
  const h = Math.min(23, Math.max(0, Math.floor(anchorHour)));
  const m = Math.min(59, Math.max(0, Math.floor(anchorMinute)));
  const today = new Date(from);
  today.setHours(h, m, 0, 0);
  if (today.getTime() > from.getTime()) return today;
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);
  return tomorrow;
}

/**
 * Returns true when an automatic `afterFiveHourReset` warmup should be deferred to the
 * upcoming scheduled daily slot so accounts stay aligned to the user's 5h grid:
 * 1. Inside the 5h pre-anchor quiet window `[nextDailyAnchor - 5h, nextDailyAnchor)` —
 *    warming an account here makes it impossible for Codex to open a fresh 5h window at
 *    the daily anchor (e.g. warming at 04:43 locks the account out of 06:15).
 * 2. Within `preSlotSnapMs` (default 60 min) of any upcoming daily 5h slot so slightly
 *    drifted accounts snap back onto the scheduled grid instead of drifting all day.
 */
export function shouldDeferAfterResetWarmup(
  from: Date,
  anchorHour: number,
  anchorMinute: number,
  preSlotSnapMs: number = PRE_SLOT_SNAP_MS
): { defer: boolean; reason: "pre-anchor-quiet" | "pre-slot-snap" | null; nextSlot: Date } {
  const anchor = nextDailyAnchor(from, anchorHour, anchorMinute);
  const untilAnchor = anchor.getTime() - from.getTime();
  if (untilAnchor > 0 && untilAnchor <= WINDOW_MS) {
    return { defer: true, reason: "pre-anchor-quiet", nextSlot: anchor };
  }

  const nextSlot = nextWarmupSlot(from, anchorHour, anchorMinute);
  const untilSlot = nextSlot.getTime() - from.getTime();
  if (preSlotSnapMs > 0 && untilSlot > 0 && untilSlot <= preSlotSnapMs) {
    return { defer: true, reason: "pre-slot-snap", nextSlot };
  }

  return { defer: false, reason: null, nextSlot };
}

/**
 * Computes a wall-clock-safe poll delay. Polls every <=10s within 5 minutes of a target
 * so a DarkWake without a powerMonitor resume event still acquires caffeinate before macOS sleeps.
 */
export function computeWakePollDelayMs(remainingMs: number, dueNow: boolean = false): number {
  if (dueNow) return 1_000;
  const clamped = Math.max(1_000, remainingMs);
  if (clamped <= POLL_FAST_THRESHOLD_MS) {
    return Math.min(POLL_FAST_INTERVAL_MS, clamped);
  }
  return Math.min(POLL_NORMAL_INTERVAL_MS, clamped);
}

/** Window starts from `from` over the next `days` days (inclusive of today's remaining slots). */
export function computeUpcomingSlots(from: Date, anchorHour: number, anchorMinute: number, days = WAKE_HORIZON_DAYS): Date[] {
  const out: Date[] = [];
  for (let d = 0; d < days; d++) {
    const day = new Date(from);
    day.setDate(day.getDate() + d);
    for (const s of computeDaySlots(day, anchorHour, anchorMinute)) {
      if (s.getTime() - WAKE_LEAD_MS > from.getTime()) out.push(s);
    }
  }
  return out;
}

/** pmset date format: MM/DD/YY HH:MM:SS, wake happens WAKE_LEAD_MS before the slot. */
export function formatPmsetDate(slot: Date): string {
  const w = new Date(slot.getTime() - WAKE_LEAD_MS);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(w.getMonth() + 1)}/${p(w.getDate())}/${p(w.getFullYear() % 100)} ${p(w.getHours())}:${p(w.getMinutes())}:${p(w.getSeconds())}`;
}

/** Shell script: cancel previously scheduled wakes, drop legacy repeat entry, schedule new ones. */
export function buildWakeScript(previous: string[], next: string[]): string {
  const lines = ["pmset repeat cancel || true"];
  for (const d of previous) lines.push(`pmset schedule cancel wake "${d}" || true`);
  for (const d of next) lines.push(`pmset schedule wake "${d}"`);
  return lines.join("; ");
}

interface WakeState {
  dates: string[];
  anchor: string;
  until: number;
}

function readState(file: string): WakeState | null {
  try {
    if (!existsSync(file)) return null;
    return JSON.parse(readFileSync(file, "utf8")) as WakeState;
  } catch {
    return null;
  }
}

let syncWakeInFlight: Promise<boolean> | null = null;
let lastPromptDeniedAtMs = 0;
const PROMPT_RETRY_BACKOFF_MS = 6 * 60 * 60_000;

/** Returns true when the saved pmset schedule is missing, mismatched, or within 2 days of expiring. */
export function needsWarmupWakeSync(
  enabled: boolean,
  hour: number,
  minute: number,
  stateFile: string,
  nowMs: number = Date.now()
): boolean {
  const state = readState(stateFile);
  if (!enabled) return Boolean(state && state.dates.length > 0);
  const anchor = `${hour}:${minute}`;
  if (!state || state.anchor !== anchor) return true;
  return state.until - nowMs <= 2 * 24 * 60 * 60_000;
}

/**
 * Syncs one-time macOS wake events (pmset schedule) with the 5h warm-up windows.
 * Shows a native administrator prompt, so with `force=false` it only runs when coverage
 * is about to expire or the anchor changed.
 */
export function syncMacosWarmupWake(
  enabled: boolean,
  hour: number,
  minute: number,
  stateFile: string,
  force: boolean
): Promise<boolean> {
  if (process.platform !== "darwin") return Promise.resolve(false);
  if (syncWakeInFlight && !force) return syncWakeInFlight;
  const state = readState(stateFile);
  const anchor = `${hour}:${minute}`;
  const now = new Date();

  if (!enabled && !state) return Promise.resolve(true);
  if (!force && !needsWarmupWakeSync(enabled, hour, minute, stateFile, now.getTime())) {
    return Promise.resolve(true);
  }
  if (!force && lastPromptDeniedAtMs > 0 && now.getTime() - lastPromptDeniedAtMs < PROMPT_RETRY_BACKOFF_MS) {
    return Promise.resolve(false);
  }

  const slots = enabled ? computeUpcomingSlots(now, hour, minute) : [];
  const dates = slots.map(formatPmsetDate);
  const script = buildWakeScript(state?.dates ?? [], dates);
  const osa = `do shell script "${script.replace(/"/g, '\\"')}" with administrator privileges`;
  const pending = new Promise<boolean>((resolve) => {
    execFile("osascript", ["-e", osa], (error) => {
      if (error) {
        console.warn("[warmup-wake] Failed to update pmset schedule:", error.message);
        lastPromptDeniedAtMs = Date.now();
        resolve(false);
        return;
      }
      lastPromptDeniedAtMs = 0;
      const until = slots.length ? slots[slots.length - 1].getTime() : 0;
      try {
        writeFileSync(stateFile, JSON.stringify({ dates, anchor, until } satisfies WakeState));
      } catch {
        /* state is best-effort */
      }
      resolve(true);
    });
  }).finally(() => {
    if (syncWakeInFlight === pending) syncWakeInFlight = null;
  });

  syncWakeInFlight = pending;
  return pending;
}
