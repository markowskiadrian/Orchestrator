import { describe, expect, it } from "vitest";
import {
  accountsNeedingStartupRefresh,
  nextScheduledResetCheck,
  orderAccounts,
  selectAfterResetWarmupIds
} from "../electron/core/ordering";
import type { CodexAccount } from "../electron/core/types";

function makeAccount(overrides: Partial<CodexAccount> & { label: string }): CodexAccount {
  return {
    id: overrides.id ?? overrides.label,
    label: overrides.label,
    email: overrides.email ?? `${overrides.label.toLowerCase()}@example.test`,
    accountId: overrides.accountId ?? `acct_${overrides.label}`,
    userId: overrides.userId ?? `usr_${overrides.label}`,
    planType: overrides.planType ?? "plus",
    subscriptionUntil: null,
    rawAuthJson: "rawAuthJson" in overrides ? (overrides.rawAuthJson ?? null) : "{}",
    warmupEnabled: overrides.warmupEnabled ?? true,
    lastWarmupAt: overrides.lastWarmupAt ?? null,
    lastWarmupStatus: null,
    cachedUsage: overrides.cachedUsage ?? null,
    addedAt: new Date(1800000000000).toISOString()
  };
}

describe("orderAccounts & reset scheduler", () => {
  const nowMs = 1800000000000;
  const iso = (offsetSec: number) => new Date(nowMs + offsetSec * 1000).toISOString();

  it("sorts by soonest reset without hoisting the active account", () => {
    const beta = makeAccount({
      label: "Beta",
      cachedUsage: {
        planType: "plus", allowed: true, limitReached: false, additionalLimits: [], fetchedAt: iso(0),
        primaryWindow: { usedPercent: 80, limitWindowSeconds: 18000, resetAfterSeconds: null, resetAt: iso(7200) },
        secondaryWindow: null
      }
    });
    const alpha = makeAccount({
      label: "Alpha",
      cachedUsage: {
        planType: "plus", allowed: false, limitReached: true, additionalLimits: [], fetchedAt: iso(0),
        primaryWindow: { usedPercent: 100, limitWindowSeconds: 18000, resetAfterSeconds: null, resetAt: iso(900) },
        secondaryWindow: null
      }
    });
    const gamma = makeAccount({ label: "Gamma", rawAuthJson: null, cachedUsage: null });

    const ordered = orderAccounts([gamma, beta, alpha], "soonestReset", nowMs);
    expect(ordered.map((a) => a.label)).toEqual(["Alpha", "Beta", "Gamma"]);
  });

  it("sorts alphabetically strictly A-Z by email", () => {
    const zEmail = makeAccount({ label: "Alpha Label", email: "zebra@example.test" });
    const aEmail = makeAccount({ label: "Zebra Label", email: "alpha@example.test" });
    const mEmail = makeAccount({ label: "Middle Label", email: "mid@example.test" });

    expect(orderAccounts([zEmail, mEmail, aEmail], "alphabetical", nowMs).map((x) => x.email)).toEqual([
      "alpha@example.test",
      "mid@example.test",
      "zebra@example.test"
    ]);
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
    const candidates = [a, b, slot].map((x) => ({
      id: x.id,
      label: x.label,
      isLinked: Boolean(x.rawAuthJson),
      cachedUsage: x.cachedUsage
    }));

    expect(nextScheduledResetCheck(candidates, "manual", nowMs)).toBeNull();
    const next = nextScheduledResetCheck(candidates, "onReset", nowMs);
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
    const candidates = [activeStale, idleFresh, idlePassed, slot].map((x) => ({
      id: x.id,
      isLinked: Boolean(x.rawAuthJson),
      cachedUsage: x.cachedUsage
    }));

    const needed = accountsNeedingStartupRefresh(candidates, activeStale.id, "onReset", nowMs);
    expect(needed.sort()).toEqual(["ActiveStale", "IdlePassed"]);
  });

  it("selects only linked, enabled, cooled-down accounts at 0% used for post-reset warmup", () => {
    const usage = (usedPercent: number) => ({
      planType: "plus", allowed: true, limitReached: false, additionalLimits: [], fetchedAt: iso(0),
      primaryWindow: { usedPercent, limitWindowSeconds: 18000, resetAfterSeconds: null, resetAt: iso(18000) },
      secondaryWindow: null
    });

    const ready = makeAccount({ label: "Ready", cachedUsage: usage(0) });
    const readyCoolingDone = makeAccount({
      label: "CooledDown",
      lastWarmupAt: iso(-3600),
      cachedUsage: usage(0)
    });
    const cooling = makeAccount({
      label: "Cooling",
      lastWarmupAt: iso(-300),
      cachedUsage: usage(0)
    });
    const disabled = makeAccount({
      label: "Disabled",
      warmupEnabled: false,
      cachedUsage: usage(0)
    });
    const active = makeAccount({ label: "AlreadyUsed", cachedUsage: usage(15) });
    const unlinked = makeAccount({ label: "Unlinked", rawAuthJson: null, cachedUsage: usage(0) });

    const all = [ready, readyCoolingDone, cooling, disabled, active, unlinked];
    expect(
      selectAfterResetWarmupIds(all, { cooldownMs: 30 * 60_000, nowMs })
    ).toEqual(["Ready", "CooledDown"]);

    expect(
      selectAfterResetWarmupIds(all, { cooldownMs: 30 * 60_000, filterIds: ["Ready"], nowMs })
    ).toEqual(["Ready"]);
  });
});
