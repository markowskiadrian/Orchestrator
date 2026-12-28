import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  clearUsageAnalyticsCache,
  estimateTokenCostUsd,
  parseClaudeJsonlUsage,
  parseCodexJsonlUsage,
  scanLocalUsageAnalytics
} from "../electron/core/usage-analytics";

describe("usage-analytics", () => {
  it("parses Codex token_usage_record lines and deduplicates by response_id", () => {
    const jsonl = [
      JSON.stringify({
        timestamp: "2026-12-27T10:00:00Z",
        type: "token_usage_record",
        payload: {
          response_id: "resp-1",
          model: "gpt-6.3-astra",
          usage: {
            input_tokens: 1_000_000,
            cached_input_tokens: 500_000,
            cache_write_input_tokens: 0,
            output_tokens: 100_000,
            total_tokens: 1_100_000
          }
        }
      }),
      // Duplicate response_id should be ignored.
      JSON.stringify({
        timestamp: "2026-12-27T10:00:01Z",
        type: "token_usage_record",
        payload: {
          response_id: "resp-1",
          model: "gpt-6.3-astra",
          usage: { input_tokens: 1_000_000, cached_input_tokens: 500_000, output_tokens: 100_000, total_tokens: 1_100_000 }
        }
      })
    ].join("\n");

    const parsed = parseCodexJsonlUsage(jsonl);
    expect(parsed).toHaveLength(1);
    // 500k uncached * $2.5 + 500k cached * $0.25 + 100k output * $15 = $1.25 + $0.125 + $1.5 = $2.875
    const cost = estimateTokenCostUsd(parsed[0].model, parsed[0]);
    expect(cost).toBeCloseTo(2.875, 4);
  });

  it("falls back to Codex event_msg token_count paired with turn_context model", () => {
    const jsonl = [
      JSON.stringify({
        timestamp: "2026-12-26T09:00:00Z",
        type: "turn_context",
        payload: { model: "gpt-5-mini" }
      }),
      JSON.stringify({
        timestamp: "2026-12-26T09:00:05Z",
        type: "event_msg",
        payload: {
          type: "token_count",
          info: {
            last_token_usage: {
              input_tokens: 20_000,
              cached_input_tokens: 10_000,
              output_tokens: 1_000,
              total_tokens: 21_000
            }
          }
        }
      })
    ].join("\n");

    const parsed = parseCodexJsonlUsage(jsonl);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].model).toBe("gpt-5-mini");
    expect(parsed[0].totalTokens).toBe(21_000);
  });

  it("parses Claude Code usage lines and keeps highest output per message.id", () => {
    const jsonl = [
      JSON.stringify({
        timestamp: "2026-12-27T12:00:00Z",
        message: {
          id: "msg-1",
          model: "claude-sonnet-4-5",
          usage: {
            input_tokens: 100_000,
            cache_read_input_tokens: 200_000,
            cache_creation_input_tokens: 0,
            output_tokens: 10_000
          }
        }
      }),
      JSON.stringify({
        timestamp: "2026-12-27T12:00:02Z",
        message: {
          id: "msg-1",
          model: "claude-sonnet-4-5",
          usage: {
            input_tokens: 100_000,
            cache_read_input_tokens: 200_000,
            cache_creation_input_tokens: 0,
            output_tokens: 25_000
          }
        }
      })
    ].join("\n");

    const parsed = parseClaudeJsonlUsage(jsonl);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].outputTokens).toBe(25_000);
    // 100k * $3 + 200k * $0.3 + 25k * $15 = $0.3 + $0.06 + $0.375 = $0.735
    expect(estimateTokenCostUsd(parsed[0].model, parsed[0])).toBeCloseTo(0.735, 4);
  });

  it("scans temp directories into 7d/30d/90d aggregates, streak, and 84-day heatmap", () => {
    clearUsageAnalyticsCache();
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "orch-analytics-"));
    const codexDir = path.join(tmp, "codex");
    const claudeDir = path.join(tmp, "claude");
    fs.mkdirSync(codexDir, { recursive: true });
    fs.mkdirSync(claudeDir, { recursive: true });

    const nowMs = Date.UTC(2026, 11, 28, 12, 0, 0);
    const todayIso = new Date(nowMs - 3_600_000).toISOString();
    const yesterdayIso = new Date(nowMs - 86_400_000).toISOString();
    const old20dIso = new Date(nowMs - 20 * 86_400_000).toISOString();

    try {
      fs.writeFileSync(
        path.join(codexDir, "s1.jsonl"),
        [
          JSON.stringify({
            timestamp: todayIso,
            type: "token_usage_record",
            payload: {
              response_id: "r1",
              model: "gpt-6.3-astra",
              usage: { input_tokens: 200_000, cached_input_tokens: 150_000, output_tokens: 10_000, total_tokens: 210_000 }
            }
          }),
          JSON.stringify({
            timestamp: yesterdayIso,
            type: "token_usage_record",
            payload: {
              response_id: "r2",
              model: "gpt-6.3-astra",
              usage: { input_tokens: 100_000, cached_input_tokens: 50_000, output_tokens: 5_000, total_tokens: 105_000 }
            }
          })
        ].join("\n")
      );

      fs.writeFileSync(
        path.join(claudeDir, "c1.jsonl"),
        JSON.stringify({
          timestamp: old20dIso,
          message: {
            id: "m1",
            model: "claude-sonnet-4-5",
            usage: { input_tokens: 50_000, cache_read_input_tokens: 50_000, cache_creation_input_tokens: 0, output_tokens: 10_000 }
          }
        })
      );

      const snap = scanLocalUsageAnalytics({
        codexDirs: [codexDir],
        claudeDirs: [claudeDir],
        sqlitePaths: [],
        nowMs,
        useCache: false
      });

      expect(snap.status).toBe("ok");
      expect(snap.heatmap90d).toHaveLength(90);
      expect(snap.todayTokens).toBe(210_000);
      expect(snap.last7dTokens).toBe(315_000);
      expect(snap.last30dTokens).toBe(425_000);
      expect(snap.currentStreakDays).toBe(2);
      expect(snap.activeDays90d).toBe(3);
      expect(snap.cacheHitRate30dPct).toBe(63);
      expect(snap.models7d).toHaveLength(1);
      expect(snap.models30d).toHaveLength(2);
      expect(snap.models90d).toHaveLength(2);
      expect(snap.distinctAccounts).toBe(1);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("merges multi-account SQLite historical threads without double-counting JSONL rollouts", () => {
    clearUsageAnalyticsCache();
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "orch-analytics-sql-"));
    const codexDir = path.join(tmp, "codex");
    const dbPath = path.join(tmp, "state_5.sqlite");
    fs.mkdirSync(codexDir, { recursive: true });

    const nowMs = Date.UTC(2026, 11, 28, 12, 0, 0);
    const todaySec = Math.floor((nowMs - 3_600_000) / 1000);
    const old45dSec = Math.floor((nowMs - 45 * 86_400_000) / 1000);
    const rolloutLive = path.join(codexDir, "live.jsonl");
    const rolloutPruned = path.join(codexDir, "pruned.jsonl");

    try {
      fs.writeFileSync(
        rolloutLive,
        JSON.stringify({
          timestamp: new Date(todaySec * 1000).toISOString(),
          type: "token_usage_record",
          payload: {
            response_id: "live-1",
            model: "gpt-6.3-astra",
            usage: { input_tokens: 100_000, cached_input_tokens: 80_000, output_tokens: 5_000, total_tokens: 105_000 }
          }
        })
      );

      execFileSync("sqlite3", [
        dbPath,
        [
          "CREATE TABLE threads (rollout_path TEXT, created_at INTEGER, updated_at INTEGER, tokens_used INTEGER, model TEXT, creator_user_id TEXT);",
          `INSERT INTO threads VALUES ('${rolloutLive}', ${todaySec}, ${todaySec}, 105000, 'gpt-6.3-astra', 'user-a');`,
          `INSERT INTO threads VALUES ('${rolloutPruned}', ${old45dSec}, ${old45dSec}, 500000, 'gpt-6.1-sol', 'user-b');`
        ].join(" ")
      ]);

      const snap = scanLocalUsageAnalytics({
        codexDirs: [codexDir],
        claudeDirs: [],
        sqlitePaths: [dbPath],
        nowMs,
        useCache: false
      });

      expect(snap.distinctAccounts).toBe(2);
      expect(snap.last7dTokens).toBe(105_000);
      expect(snap.last90dTokens).toBe(605_000);
      expect(snap.models7d.map((m) => m.model)).toEqual(["gpt-6.3-astra"]);
      expect(snap.models90d.map((m) => m.model).sort()).toEqual(["gpt-6.1-sol", "gpt-6.3-astra"]);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
