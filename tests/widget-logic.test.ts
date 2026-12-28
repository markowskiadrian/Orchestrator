import { describe, expect, it } from "vitest";
import { createIdleForecastSnapshot } from "../electron/core/codex-reset-forecast";
import { DEFAULT_SETTINGS, createEmptyHubState, type CodexAccount, type OrchestratorState } from "../electron/core/types";
import { createInitialUpdateState } from "../electron/core/updater";
import { createEmptyUsageAnalytics } from "../electron/core/usage-analytics";
import { normalizeSettings } from "../electron/core/vault";
import { selectCompactWidgetTarget } from "../electron/core/widget-logic";

const nowMs = Date.UTC(2026, 11, 28, 12, 0, 0);
const iso = (offsetSec: number) => new Date(nowMs + offsetSec * 1000).toISOString();

function makeState(accounts: CodexAccount[]): OrchestratorState {
  return {
    profileName: "Adrian",
    accounts,
    activeAccountId: accounts[0]?.id ?? null,
    claudeAccounts: [],
    activeClaudeAccountId: null,
    antigravity: {
      status: "signedOut",
      description: null,
      groups: [],
      rawOutput: null,
      errorMessage: null,
      fetchedAt: iso(0)
    },
    settings: DEFAULT_SETTINGS,
    diagnostics: {
      platform: "darwin",
      codexPath: null,
      claudePath: null,
      agyPath: null,
      authFilePath: "",
      authFileExists: false,
      vaultFilePath: ""
    },
    nextScheduledCheck: null,
    resetForecast: createIdleForecastSnapshot(),
    isRefreshingForecast: false,
    usageAnalytics: createEmptyUsageAnalytics("idle"),
    isRefreshingAnalytics: false,
    burnReminder: {
      level: "none",
      likelihoodTier: "unlikely",
      effectiveProb24h: null,
      effectiveProb48h: null,
      accountsWithHeadroom: 0,
      avgRemainingPct: null,
      bestCandidate: null,
      reasonKey: "calm"
    },
    widgetOpen: true,
    updateState: createInitialUpdateState("0.2.0", false),
    isRefreshing: false,
    refreshingAccountIds: [],
    refreshingClaudeIds: [],
    isRefreshingAntigravity: false,
    warmingAccountIds: [],
    loggingInSlotId: null,
    isLoggingInNew: false,
    hub: createEmptyHubState("test-peer", "Adrian", ""),
    statusMessage: null,
    errorMessage: null
  };
}

function makeAccount(id: string, used5h: number, reset5hSec: number, used7d = 20): CodexAccount {
  return {
    id,
    label: id,
    email: `${id}@example.test`,
    accountId: "ws",
    userId: id,
    planType: "team",
    subscriptionUntil: null,
    rawAuthJson: "{}",
    warmupEnabled: true,
    lastWarmupAt: null,
    lastWarmupStatus: null,
    cachedUsage: {
      planType: "team",
      allowed: used5h < 100,
      limitReached: used5h >= 100,
      additionalLimits: [],
      fetchedAt: iso(0),
      primaryWindow: { usedPercent: used5h, limitWindowSeconds: 18000, resetAfterSeconds: null, resetAt: iso(reset5hSec) },
      secondaryWindow: { usedPercent: used7d, limitWindowSeconds: 604800, resetAfterSeconds: null, resetAt: iso(86400 * 4) }
    },
    addedAt: iso(0)
  };
}

describe("selectCompactWidgetTarget", () => {
  it("prioritizes a full ready 5h account over partial accounts", () => {
    const state = makeState([
      makeAccount("partial", 40, 600),
      makeAccount("full", 0, 9000, 10)
    ]);
    const target = selectCompactWidgetTarget(state, nowMs);
    expect(target?.id).toBe("full");
    expect(target?.reason).toBe("full");
  });

  it("falls back to the soonest resetting account when none are full", () => {
    const state = makeState([
      makeAccount("later", 50, 7200),
      makeAccount("soon", 100, 900)
    ]);
    const target = selectCompactWidgetTarget(state, nowMs);
    expect(target?.id).toBe("soon");
    expect(target?.reason).toBe("soonestReset");
    expect(target?.label).toBe("soon@example.test");
    expect(target?.providerName).toBe("Codex");
  });

  it("filters widget target by provider when widgetProviderFilter is set", () => {
    const state = makeState([makeAccount("cx", 0, 9000, 10)]);
    state.antigravity = {
      status: "connected",
      description: null,
      groups: [
        {
          name: "Claude / GPT",
          description: null,
          buckets: [
            { id: "5h", label: "5h", window: "5h", remainingPercent: 80, resetAt: iso(1800), resetLabel: null, description: null },
            { id: "7d", label: "7d", window: "weekly", remainingPercent: 50, resetAt: iso(86400 * 3), resetLabel: null, description: null }
          ]
        }
      ],
      rawOutput: null,
      errorMessage: null,
      fetchedAt: iso(0)
    };

    const agTarget = selectCompactWidgetTarget(state, nowMs, "antigravity");
    expect(agTarget?.provider).toBe("antigravity");
    expect(agTarget?.providerName).toBe("Antigravity");
    expect(agTarget?.label).toBe("Claude / GPT");
    expect(agTarget?.weeklyPctPerFiveHour).toBe(50);

    const clTarget = selectCompactWidgetTarget(state, nowMs, "claude");
    expect(clTarget).toBeNull();
  });
});

describe("widgetMode normalization", () => {
  it("preserves minimal, compact, and advanced widget modes", () => {
    expect(normalizeSettings({ widgetMode: "minimal" }).widgetMode).toBe("minimal");
    expect(normalizeSettings({ widgetMode: "compact" }).widgetMode).toBe("compact");
    expect(normalizeSettings({ widgetMode: "advanced" }).widgetMode).toBe("advanced");
  });

  it("falls back to compact for unknown widgetMode values", () => {
    expect(normalizeSettings({ widgetMode: "unknown" as never }).widgetMode).toBe("compact");
  });
});
