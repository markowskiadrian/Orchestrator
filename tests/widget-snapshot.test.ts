import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createIdleForecastSnapshot } from "../electron/core/codex-reset-forecast";
import { DEFAULT_SETTINGS, createEmptyHubState, type OrchestratorState } from "../electron/core/types";
import { createInitialUpdateState } from "../electron/core/updater";
import { createEmptyUsageAnalytics } from "../electron/core/usage-analytics";
import { buildWidgetSnapshot, writeWidgetSnapshot } from "../electron/core/widget-snapshot";

describe("widget-snapshot", () => {
  it("builds a non-secret snapshot containing no auth tokens and writes it atomically", () => {
    const nowMs = Date.UTC(2026, 11, 28, 12, 0, 0);
    const iso = (offsetSec: number) => new Date(nowMs + offsetSec * 1000).toISOString();

    const state: OrchestratorState = {
      profileName: "User",
      accounts: [
        {
          id: "acc-1",
          label: "Same Label",
          email: "one@example.test",
          accountId: "ws",
          userId: "u1",
          planType: "team",
          subscriptionUntil: null,
          rawAuthJson: JSON.stringify({ tokens: { access_token: "SUPER_SECRET_ACCESS", refresh_token: "SUPER_SECRET_REFRESH" } }),
          warmupEnabled: true,
          lastWarmupAt: null,
          lastWarmupStatus: null,
          cachedUsage: {
            planType: "team",
            allowed: true,
            limitReached: false,
            additionalLimits: [],
            fetchedAt: iso(0),
            primaryWindow: { usedPercent: 25, limitWindowSeconds: 18000, resetAfterSeconds: null, resetAt: iso(7200) },
            secondaryWindow: { usedPercent: 20, limitWindowSeconds: 604800, resetAfterSeconds: null, resetAt: iso(86400 * 5) }
          },
          addedAt: iso(0)
        }
      ],
      activeAccountId: "acc-1",
      claudeAccounts: [],
      activeClaudeAccountId: null,
      antigravity: {
        status: "connected",
        description: null,
        groups: [
          {
            name: "Gemini",
            description: null,
            buckets: [
              { id: "g5", label: "5h", window: "5h", remainingPercent: 100, resetAt: iso(3600), resetLabel: null, description: null },
              { id: "g7", label: "7d", window: "weekly", remainingPercent: 75, resetAt: iso(86400 * 4), resetLabel: null, description: null }
            ]
          }
        ],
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
        likelihoodTier: "likely",
        effectiveProb24h: 45,
        effectiveProb48h: 65,
        accountsWithHeadroom: 1,
        avgRemainingPct: 80,
        bestCandidate: null,
        reasonKey: "calm"
      },
      widgetOpen: false,
      updateState: createInitialUpdateState("0.2.0", false),
      isRefreshing: false,
      refreshingAccountIds: [],
      refreshingClaudeIds: [],
      isRefreshingAntigravity: false,
      warmingAccountIds: [],
      loggingInSlotId: null,
      isLoggingInNew: false,
      hub: createEmptyHubState("test-peer", "User", ""),
      statusMessage: null,
      errorMessage: null
    };

    const snapshot = buildWidgetSnapshot(state, nowMs);
    expect(snapshot.items).toHaveLength(2);
    expect(snapshot.items[0].title).toBe("one@example.test");
    expect(snapshot.items[0].providerName).toBe("Codex");
    expect(snapshot.items[1].burnLabel).toBe("~3×5h");
    expect(snapshot.forecast.likelihoodTier).toBe("likely");

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "orch-widget-test-"));
    try {
      const target = path.join(tmpDir, "widget-snapshot.json");
      const raw = writeWidgetSnapshot(state, [target]);
      expect(raw).not.toContain("SUPER_SECRET_ACCESS");
      expect(raw).not.toContain("SUPER_SECRET_REFRESH");
      const parsed = JSON.parse(fs.readFileSync(target, "utf8"));
      expect(parsed.items[0].title).toBe("one@example.test");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
