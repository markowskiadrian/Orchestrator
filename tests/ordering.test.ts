import { describe, expect, it } from "vitest";
import {
  accountsNeedingStartupRefresh,
  evaluateAccountWarmup,
  nextScheduledResetCheck,
  orderAccounts,
  planScheduledWarmup,
  selectAfterResetWarmupIds,
  WARMUP_RESET_SETTLE_MS,
  warmupFollowupWaitUntilMs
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

  it("does not drop elapsed resets older than 60s when the Mac wakes from sleep", () => {
    const sleptPast = makeAccount({
      label: "SleptPast",
      cachedUsage: {
        planType: "team", allowed: false, limitReached: true, additionalLimits: [],
        fetchedAt: iso(-7200),
        primaryWindow: { usedPercent: 100, limitWindowSeconds: 18000, resetAfterSeconds: 3600, resetAt: iso(-3600) },
        secondaryWindow: null
      }
    });
    const candidates = [{
      id: sleptPast.id,
      label: sleptPast.label,
      isLinked: true,
      cachedUsage: sleptPast.cachedUsage
    }];

    const next = nextScheduledResetCheck(candidates, "onReset", nowMs);
    expect(next).not.toBeNull();
    expect(next?.accountIds).toEqual(["SleptPast"]);
    expect(Date.parse(next!.date)).toBe(nowMs + 1000);
  });

  it("does not falsely re-warm an already-warmed account at 0% used whose 5h clock is ticking", () => {
    // Account warmed 2h ago: usedPercent is still 0 (tiny warmup prompt), reset is 3h away.
    const alreadyWarmed = makeAccount({
      label: "AlreadyWarmed",
      lastWarmupAt: iso(-7200),
      cachedUsage: {
        planType: "team", allowed: true, limitReached: false, additionalLimits: [],
        fetchedAt: iso(-10),
        primaryWindow: { usedPercent: 0, limitWindowSeconds: 18000, resetAfterSeconds: 10800, resetAt: iso(10800) },
        secondaryWindow: null
      }
    });
    // Account warmed 1s ago: resetAfterSeconds is still 18000, but lastWarmupAt matches window start.
    const justWarmed = makeAccount({
      label: "JustWarmed",
      lastWarmupAt: iso(-1),
      cachedUsage: {
        planType: "team", allowed: true, limitReached: false, additionalLimits: [],
        fetchedAt: iso(0),
        primaryWindow: { usedPercent: 0, limitWindowSeconds: 18000, resetAfterSeconds: 18000, resetAt: iso(18000) },
        secondaryWindow: null
      }
    });
    // Idle account whose last warmup was >5h ago and Codex returns floating 18000s.
    const idleAfterReset = makeAccount({
      label: "IdleAfterReset",
      lastWarmupAt: iso(-18_600),
      cachedUsage: {
        planType: "team", allowed: true, limitReached: false, additionalLimits: [],
        fetchedAt: iso(0),
        primaryWindow: { usedPercent: 0, limitWindowSeconds: 18000, resetAfterSeconds: 18000, resetAt: iso(18000) },
        secondaryWindow: null
      }
    });

    expect(
      selectAfterResetWarmupIds([alreadyWarmed, justWarmed, idleAfterReset], {
        cooldownMs: 30 * 60_000,
        nowMs
      })
    ).toEqual(["IdleAfterReset"]);
  });

  it("plans daily 5h warmup so accounts with imminent resets wait until after resetAt instead of self-colliding", () => {
    const expired = makeAccount({
      label: "Expired",
      lastWarmupAt: iso(-18_100),
      cachedUsage: {
        planType: "team", allowed: true, limitReached: false, additionalLimits: [],
        fetchedAt: iso(-60),
        primaryWindow: { usedPercent: 0, limitWindowSeconds: 18000, resetAfterSeconds: 10, resetAt: iso(-50) },
        secondaryWindow: null
      }
    });
    const endsIn45s = makeAccount({
      label: "EndsIn45s",
      lastWarmupAt: iso(-17_955),
      cachedUsage: {
        planType: "team", allowed: true, limitReached: false, additionalLimits: [],
        fetchedAt: iso(0),
        primaryWindow: { usedPercent: 0, limitWindowSeconds: 18000, resetAfterSeconds: 45, resetAt: iso(45) },
        secondaryWindow: null
      }
    });
    const endsIn15s = makeAccount({
      label: "EndsIn15s",
      lastWarmupAt: iso(-17_985),
      cachedUsage: {
        planType: "team", allowed: false, limitReached: true, additionalLimits: [],
        fetchedAt: iso(0),
        primaryWindow: { usedPercent: 100, limitWindowSeconds: 18000, resetAfterSeconds: 15, resetAt: iso(15) },
        secondaryWindow: null
      }
    });
    const activeMidWindow = makeAccount({
      label: "ActiveMidWindow",
      lastWarmupAt: iso(-7200),
      cachedUsage: {
        planType: "team", allowed: true, limitReached: false, additionalLimits: [],
        fetchedAt: iso(0),
        primaryWindow: { usedPercent: 25, limitWindowSeconds: 18000, resetAfterSeconds: 10800, resetAt: iso(10800) },
        secondaryWindow: null
      }
    });

    const plan = planScheduledWarmup([expired, endsIn45s, endsIn15s, activeMidWindow], {
      cooldownMs: 30 * 60_000,
      nowMs,
      imminentWaitMs: 5 * 60_000
    });

    expect(plan.ready.map((a) => a.label)).toEqual(["Expired"]);
    expect(plan.wait.map((w) => w.account.label)).toEqual(["EndsIn15s", "EndsIn45s"]);
    expect(plan.wait[0].waitUntilMs).toBe(nowMs + 15_000 + WARMUP_RESET_SETTLE_MS);
    expect(plan.wait[1].waitUntilMs).toBe(nowMs + 45_000 + WARMUP_RESET_SETTLE_MS);
    expect(
      evaluateAccountWarmup(activeMidWindow, { cooldownMs: 30 * 60_000, nowMs, imminentWaitMs: 5 * 60_000 }).status
    ).toBe("active");
  });

  it("requests a follow-up warmup when post-warmup refresh shows the old window closes within 2 minutes", () => {
    const landedEarly = {
      planType: "team", allowed: true, limitReached: false, additionalLimits: [],
      fetchedAt: iso(0),
      primaryWindow: { usedPercent: 0, limitWindowSeconds: 18000, resetAfterSeconds: 4, resetAt: iso(4) },
      secondaryWindow: null
    };
    const openedFresh = {
      planType: "team", allowed: true, limitReached: false, additionalLimits: [],
      fetchedAt: iso(0),
      primaryWindow: { usedPercent: 0, limitWindowSeconds: 18000, resetAfterSeconds: 17999, resetAt: iso(17999) },
      secondaryWindow: null
    };

    expect(warmupFollowupWaitUntilMs(landedEarly, nowMs)).toBe(nowMs + 4_000 + WARMUP_RESET_SETTLE_MS);
    expect(warmupFollowupWaitUntilMs(openedFresh, nowMs)).toBeNull();
  });
});
