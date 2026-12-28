import { describe, expect, it } from "vitest";
import {
  accountsNeedingStartupRefresh,
  nextScheduledResetCheck,
  orderAccounts,
  recommendedNextAccountId
} from "../electron/core/ordering";
import type { CodexAccount } from "../electron/core/types";

function makeAccount(overrides: Partial<CodexAccount> & { label: string }): CodexAccount {
  return {
    id: overrides.id ?? overrides.label,
    label: overrides.label,
    email: overrides.email ?? `${overrides.label.toLowerCase()}@example.test`,
    accountId: overrides.accountId ?? `acct_${overrides.label}`,
    userId: overrides.userId ?? `user_${overrides.label}`,
    planType: overrides.planType ?? "plus",
    subscriptionUntil: null,
    rawAuthJson: "rawAuthJson" in overrides ? (overrides.rawAuthJson ?? null) : "{}",
    warmupEnabled: true,
    lastWarmupAt: null,
    lastWarmupStatus: null,
    cachedUsage: overrides.cachedUsage ?? null,
    addedAt: new Date(1800000000000).toISOString()
  };
}

describe("orderAccounts & reset scheduler", () => {
  const nowMs = 1800000000000;
  const iso = (offsetSec: number) => new Date(nowMs + offsetSec * 1000).toISOString();

  it("pins active, then ready, linked-no-usage, unlinked slot, exhausted", () => {
    const active = makeAccount({
      label: "Active",
      cachedUsage: {
        planType: "plus", allowed: true, limitReached: false, additionalLimits: [], fetchedAt: iso(0),
        primaryWindow: { usedPercent: 80, limitWindowSeconds: 18000, resetAfterSeconds: null, resetAt: iso(3600) },
        secondaryWindow: null
      }
    });
    const ready = makeAccount({
      label: "Ready",
      cachedUsage: {
        planType: "plus", allowed: true, limitReached: false, additionalLimits: [], fetchedAt: iso(0),
        primaryWindow: { usedPercent: 10, limitWindowSeconds: 18000, resetAfterSeconds: null, resetAt: iso(7200) },
        secondaryWindow: null
      }
    });
    const unknown = makeAccount({ label: "Unknown", cachedUsage: null });
    const slot = makeAccount({ label: "Slot", rawAuthJson: null, cachedUsage: null });
    const exhaustedSoon = makeAccount({
      label: "ExhaustedSoon",
      cachedUsage: {
        planType: "plus", allowed: false, limitReached: true, additionalLimits: [], fetchedAt: iso(0),
        primaryWindow: { usedPercent: 100, limitWindowSeconds: 18000, resetAfterSeconds: null, resetAt: iso(900) },
        secondaryWindow: null
      }
    });

    const ordered = orderAccounts([exhaustedSoon, slot, unknown, ready, active], active.id, "recommended", nowMs);
    expect(ordered.map((a) => a.label)).toEqual(["Active", "Ready", "Unknown", "Slot", "ExhaustedSoon"]);
    expect(recommendedNextAccountId(ordered, active.id)).toBe(ready.id);
  });

  it("schedules single earliest reset check and skips manual policy", () => {
    const a = makeAccount({
      label: "A",
      cachedUsage: {
        planType: "plus", allowed: false, limitReached: true, additionalLimits: [], fetchedAt: iso(0),
        primaryWindow: { usedPercent: 100, limitWindowSeconds: 18000, resetAfterSeconds: null, resetAt: iso(1800) },
        secondaryWindow: null
      }
    });
    const b = makeAccount({
      label: "B",
      cachedUsage: {
        planType: "plus", allowed: true, limitReached: false, additionalLimits: [], fetchedAt: iso(0),
        primaryWindow: { usedPercent: 50, limitWindowSeconds: 18000, resetAfterSeconds: null, resetAt: iso(1810) },
        secondaryWindow: null
      }
    });
    const slot = makeAccount({ label: "Slot", rawAuthJson: null, cachedUsage: null });

    expect(nextScheduledResetCheck([a, b, slot], "manual", nowMs)).toBeNull();
    const next = nextScheduledResetCheck([a, b, slot], "onReset", nowMs);
    expect(next?.accountIds).toEqual(["A", "B"]);
    expect(Date.parse(next!.date)).toBe(nowMs + 1810 * 1000);
  });

  it("skips idle fresh accounts and unlinked slots on startup", () => {
    const activeStale = makeAccount({
      label: "ActiveStale",
      cachedUsage: {
        planType: "plus", allowed: true, limitReached: false, additionalLimits: [], fetchedAt: iso(-600),
        primaryWindow: { usedPercent: 20, limitWindowSeconds: 18000, resetAfterSeconds: null, resetAt: iso(3600) },
        secondaryWindow: null
      }
    });
    const idleFresh = makeAccount({
      label: "IdleFresh",
      cachedUsage: {
        planType: "plus", allowed: false, limitReached: true, additionalLimits: [], fetchedAt: iso(-1200),
        primaryWindow: { usedPercent: 100, limitWindowSeconds: 18000, resetAfterSeconds: null, resetAt: iso(3600) },
        secondaryWindow: null
      }
    });
    const idlePassed = makeAccount({
      label: "IdlePassed",
      cachedUsage: {
        planType: "plus", allowed: false, limitReached: true, additionalLimits: [], fetchedAt: iso(-1200),
        primaryWindow: { usedPercent: 100, limitWindowSeconds: 18000, resetAfterSeconds: null, resetAt: iso(-120) },
        secondaryWindow: null
      }
    });
    const slot = makeAccount({ label: "Slot", rawAuthJson: null });

    const needed = accountsNeedingStartupRefresh([activeStale, idleFresh, idlePassed, slot], activeStale.id, "onReset", nowMs);
    expect(needed.sort()).toEqual(["ActiveStale", "IdlePassed"]);
  });
});
