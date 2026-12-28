import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { DailyActivityPoint, ModelUsageBreakdown, UsageAnalyticsSnapshot } from "./types";

const DAY_MS = 86_400_000;
const HEATMAP_DAYS = 90;
const MAX_SCAN_AGE_DAYS = 95;
const DEFAULT_CODEX_CACHED_RATIO = 0.95;
const DEFAULT_CODEX_OUTPUT_RATIO = 0.005;

export interface ModelPricing {
  input: number;
  cachedInput: number;
  cacheWrite: number;
  output: number;
}

export interface ParsedUsageRecord {
  timestampMs: number;
  provider: "codex" | "claude";
  model: string;
  inputTokens: number;
  cachedInputTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface CodexSqliteThreadRow {
  rollout_path?: string | null;
  created_at?: number | null;
  updated_at?: number | null;
  tokens_used?: number | null;
  model?: string | null;
  creator_user_id?: string | null;
}

interface CachedFileEntry {
  mtimeMs: number;
  size: number;
  records: ParsedUsageRecord[];
}

interface CachedSqliteEntry {
  mtimeMs: number;
  size: number;
  cutoffSec: number;
  rows: CodexSqliteThreadRow[];
}

const fileCache = new Map<string, CachedFileEntry>();
const sqliteCache = new Map<string, CachedSqliteEntry>();

export function clearUsageAnalyticsCache(): void {
  fileCache.clear();
  sqliteCache.clear();
}

export function createEmptyUsageAnalytics(
  status: "idle" | "disabled" = "idle"
): UsageAnalyticsSnapshot {
  return {
    status,
    scannedAt: null,
    errorMessage: null,
    distinctAccounts: 0,
    todayUsd: 0,
    last7dUsd: 0,
    last30dUsd: 0,
    last90dUsd: 0,
    todayTokens: 0,
    last7dTokens: 0,
    last30dTokens: 0,
    last90dTokens: 0,
    cacheHitRate7dPct: 0,
    cacheHitRate30dPct: 0,
    cacheHitRate90dPct: 0,
    activeDays90d: 0,
    currentStreakDays: 0,
    totalCalls30d: 0,
    models7d: [],
    models30d: [],
    models90d: [],
    heatmap90d: []
  };
}

/**
 * Approximate USD per 1M tokens for estimating API value of subscription CLI usage.
 */
export function resolveModelPricing(model: string): ModelPricing {
  const m = model.toLowerCase();
  if (m.includes("opus")) {
    return { input: 15.0, cachedInput: 1.5, cacheWrite: 18.75, output: 75.0 };
  }
  if (m.includes("sonnet")) {
    return { input: 3.0, cachedInput: 0.3, cacheWrite: 3.75, output: 15.0 };
  }
  if (m.includes("haiku")) {
    return { input: 0.8, cachedInput: 0.08, cacheWrite: 1.0, output: 4.0 };
  }
  if (m.includes("mini")) {
    return { input: 0.25, cachedInput: 0.025, cacheWrite: 0.25, output: 2.0 };
  }
  if (m.includes("-pro") || m.includes("o3-pro")) {
    return { input: 15.0, cachedInput: 3.75, cacheWrite: 15.0, output: 60.0 };
  }
  if (m.startsWith("gpt-5.1") || (m.startsWith("gpt-5") && !m.startsWith("gpt-5.2") && !m.startsWith("gpt-5.3") && !m.startsWith("gpt-5.4"))) {
    return { input: 1.25, cachedInput: 0.125, cacheWrite: 1.25, output: 10.0 };
  }
  // Flagship Codex / GPT-5.2+ / GPT-6+ tier default.
  return { input: 2.5, cachedInput: 0.25, cacheWrite: 2.5, output: 15.0 };
}

export function estimateTokenCostUsd(
  model: string,
  usage: {
    inputTokens: number;
    cachedInputTokens: number;
    cacheWriteTokens?: number;
    outputTokens: number;
    provider?: "codex" | "claude";
  }
): number {
  const price = resolveModelPricing(model);
  const input = Math.max(0, usage.inputTokens || 0);
  const cached = Math.max(0, usage.cachedInputTokens || 0);
  const cacheWrite = Math.max(0, usage.cacheWriteTokens || 0);
  const output = Math.max(0, usage.outputTokens || 0);

  // OpenAI input_tokens includes cached_input_tokens; Anthropic reports them separately.
  const uncachedInput = usage.provider === "claude" ? input : Math.max(0, input - cached);

  return (
    (uncachedInput * price.input +
      cached * price.cachedInput +
      cacheWrite * price.cacheWrite +
      output * price.output) /
    1_000_000
  );
}

/**
 * Extracts only numeric token counts, model names, and timestamps from Codex JSONL session logs.
 * Never retains prompt text, tool output, or project metadata.
 */
export function parseCodexJsonlUsage(content: string): ParsedUsageRecord[] {
  const recordEvents: ParsedUsageRecord[] = [];
  const seenResponseIds = new Set<string>();
  const fallbackEvents: ParsedUsageRecord[] = [];
  let currentModel = "codex";
  let prevTotalInput = 0;
  let prevTotalCached = 0;
  let prevTotalOutput = 0;
  let prevTotalTokens = 0;

  const lines = content.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line) continue;
    if (
      !line.includes("token_usage_record") &&
      !line.includes("token_count") &&
      !line.includes("turn_context")
    ) {
      continue;
    }

    let obj: Record<string, unknown>;
    try {
      obj = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }

    const type = obj.type;
    const payload = isRecord(obj.payload) ? obj.payload : null;
    if (!payload) continue;

    if (type === "turn_context") {
      if (typeof payload.model === "string" && payload.model.trim()) {
        currentModel = payload.model.trim();
      }
      continue;
    }

    const tsMs = parseTimestampMs(obj.timestamp);
    if (tsMs === null) continue;

    if (type === "token_usage_record") {
      const responseId = typeof payload.response_id === "string" ? payload.response_id : null;
      if (responseId) {
        if (seenResponseIds.has(responseId)) continue;
        seenResponseIds.add(responseId);
      }

      const usage = isRecord(payload.usage) ? payload.usage : null;
      if (!usage) continue;

      const model = typeof payload.model === "string" && payload.model.trim()
        ? payload.model.trim()
        : currentModel;
      const inputTokens = nonNegNum(usage.input_tokens);
      const cachedInputTokens = nonNegNum(usage.cached_input_tokens);
      const cacheWriteTokens = nonNegNum(usage.cache_write_input_tokens);
      const outputTokens = nonNegNum(usage.output_tokens);
      const totalTokens = nonNegNum(usage.total_tokens) || inputTokens + outputTokens;

      if (totalTokens <= 0 && inputTokens <= 0 && outputTokens <= 0) continue;

      recordEvents.push({
        timestampMs: tsMs,
        provider: "codex",
        model,
        inputTokens,
        cachedInputTokens,
        cacheWriteTokens,
        outputTokens,
        totalTokens
      });
      continue;
    }

    if (type === "event_msg" && payload.type === "token_count") {
      const info = isRecord(payload.info) ? payload.info : null;
      if (!info) continue;

      const last = isRecord(info.last_token_usage) ? info.last_token_usage : null;
      const total = isRecord(info.total_token_usage) ? info.total_token_usage : null;

      let inputTokens = 0;
      let cachedInputTokens = 0;
      let cacheWriteTokens = 0;
      let outputTokens = 0;
      let totalTokens = 0;

      if (last) {
        inputTokens = nonNegNum(last.input_tokens);
        cachedInputTokens = nonNegNum(last.cached_input_tokens);
        cacheWriteTokens = nonNegNum(last.cache_write_input_tokens);
        outputTokens = nonNegNum(last.output_tokens);
        totalTokens = nonNegNum(last.total_tokens) || inputTokens + outputTokens;
      } else if (total) {
        const ti = nonNegNum(total.input_tokens);
        const tc = nonNegNum(total.cached_input_tokens);
        const to = nonNegNum(total.output_tokens);
        const tt = nonNegNum(total.total_tokens) || ti + to;
        inputTokens = Math.max(0, ti - prevTotalInput);
        cachedInputTokens = Math.max(0, tc - prevTotalCached);
        outputTokens = Math.max(0, to - prevTotalOutput);
        totalTokens = Math.max(0, tt - prevTotalTokens);
        prevTotalInput = Math.max(prevTotalInput, ti);
        prevTotalCached = Math.max(prevTotalCached, tc);
        prevTotalOutput = Math.max(prevTotalOutput, to);
        prevTotalTokens = Math.max(prevTotalTokens, tt);
      }

      if (totalTokens <= 0 && inputTokens <= 0 && outputTokens <= 0) continue;

      fallbackEvents.push({
        timestampMs: tsMs,
        provider: "codex",
        model: currentModel,
        inputTokens,
        cachedInputTokens,
        cacheWriteTokens,
        outputTokens,
        totalTokens
      });
    }
  }

  return recordEvents.length > 0 ? recordEvents : fallbackEvents;
}

/**
 * Extracts only numeric token counts, model names, and timestamps from Claude Code JSONL logs.
 * Deduplicates streaming updates sharing the same message.id by keeping the highest output count.
 */
export function parseClaudeJsonlUsage(content: string): ParsedUsageRecord[] {
  const byId = new Map<string, ParsedUsageRecord>();
  const anonymous: ParsedUsageRecord[] = [];

  const lines = content.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line || !line.includes("\"usage\"")) continue;

    let obj: Record<string, unknown>;
    try {
      obj = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }

    const message = isRecord(obj.message) ? obj.message : null;
    if (!message || !isRecord(message.usage)) continue;

    const tsMs = parseTimestampMs(obj.timestamp);
    if (tsMs === null) continue;

    const usage = message.usage;
    const inputTokens = nonNegNum(usage.input_tokens);
    const cachedInputTokens = nonNegNum(usage.cache_read_input_tokens);
    const cacheWriteTokens = nonNegNum(usage.cache_creation_input_tokens);
    const outputTokens = nonNegNum(usage.output_tokens);
    const totalTokens = inputTokens + cachedInputTokens + cacheWriteTokens + outputTokens;
    if (totalTokens <= 0) continue;

    const model = typeof message.model === "string" && message.model.trim()
      ? message.model.trim()
      : "claude-sonnet";

    const record: ParsedUsageRecord = {
      timestampMs: tsMs,
      provider: "claude",
      model,
      inputTokens,
      cachedInputTokens,
      cacheWriteTokens,
      outputTokens,
      totalTokens
    };

    const msgId = typeof message.id === "string" && message.id ? message.id : null;
    if (msgId) {
      const existing = byId.get(msgId);
      if (!existing || record.outputTokens >= existing.outputTokens) {
        byId.set(msgId, record);
      }
    } else {
      anonymous.push(record);
    }
  }

  return [...byId.values(), ...anonymous];
}

function findLatestCodexSqlitePath(codexHome: string): string | null {
  if (!fs.existsSync(codexHome)) return null;
  let entries: string[];
  try {
    entries = fs.readdirSync(codexHome);
  } catch {
    return null;
  }

  const candidates = entries
    .map((name) => {
      const match = /^state_(\d+)\.sqlite$/.exec(name);
      return match ? { name, version: Number(match[1]) } : null;
    })
    .filter((item): item is { name: string; version: number } => item !== null)
    .sort((a, b) => b.version - a.version);

  return candidates.length > 0 ? path.join(codexHome, candidates[0].name) : null;
}

/**
 * Reads numeric thread totals and account identifiers across all accounts from Codex's SQLite index.
 * Strictly read-only: never selects titles, prompts, cwd, or project fields.
 */
export function readCodexSqliteThreads(
  dbPath: string,
  cutoffSec: number,
  useCache: boolean = true
): CodexSqliteThreadRow[] {
  if (!fs.existsSync(dbPath)) return [];
  let stat: fs.Stats;
  try {
    stat = fs.statSync(dbPath);
  } catch {
    return [];
  }

  const cached = useCache ? sqliteCache.get(dbPath) : undefined;
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size && cached.cutoffSec === cutoffSec) {
    return cached.rows;
  }

  const sql = `SELECT rollout_path, created_at, updated_at, tokens_used, model, creator_user_id FROM threads WHERE tokens_used > 0 AND updated_at >= ${Math.floor(cutoffSec)};`;

  let output = "";
  try {
    output = execFileSync("sqlite3", ["-readonly", "-json", dbPath, sql], {
      encoding: "utf8",
      timeout: 5_000,
      maxBuffer: 16 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"]
    });
  } catch {
    return [];
  }

  if (!output.trim()) return [];
  let rows: CodexSqliteThreadRow[];
  try {
    const parsed = JSON.parse(output);
    rows = Array.isArray(parsed) ? (parsed as CodexSqliteThreadRow[]) : [];
  } catch {
    return [];
  }

  if (useCache) {
    sqliteCache.set(dbPath, { mtimeMs: stat.mtimeMs, size: stat.size, cutoffSec, rows });
  }
  return rows;
}

function collectJsonlFiles(dir: string, cutoffMs: number, out: Array<{ filePath: string; mtimeMs: number; size: number }>): void {
  if (!fs.existsSync(dir)) return;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectJsonlFiles(full, cutoffMs, out);
    } else if (entry.name.endsWith(".jsonl")) {
      try {
        const stat = fs.statSync(full);
        if (stat.mtimeMs >= cutoffMs) {
          out.push({ filePath: full, mtimeMs: stat.mtimeMs, size: stat.size });
        }
      } catch {
        // Ignore transient or unreadable files.
      }
    }
  }
}

function localDateKey(ms: number): string {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function startOfLocalDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function finalizeModels(map: Map<string, ModelUsageBreakdown>): ModelUsageBreakdown[] {
  return [...map.values()]
    .map((m) => ({ ...m, estimatedUsd: roundUsd(m.estimatedUsd) }))
    .sort((a, b) => b.estimatedUsd - a.estimatedUsd)
    .slice(0, 5);
}

function accumulateModel(
  map: Map<string, ModelUsageBreakdown>,
  rec: ParsedUsageRecord,
  cost: number
): void {
  const key = `${rec.provider}:${rec.model}`;
  const existing = map.get(key) ?? {
    model: rec.model,
    provider: rec.provider,
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    estimatedUsd: 0,
    calls: 0
  };
  existing.inputTokens += rec.inputTokens;
  existing.cachedInputTokens += rec.cachedInputTokens;
  existing.outputTokens += rec.outputTokens;
  existing.totalTokens += rec.totalTokens;
  existing.estimatedUsd += cost;
  existing.calls += 1;
  map.set(key, existing);
}

export function scanLocalUsageAnalytics(options: {
  codexHome?: string;
  codexDirs?: string[];
  claudeDirs?: string[];
  sqlitePaths?: string[];
  nowMs?: number;
  useCache?: boolean;
} = {}): UsageAnalyticsSnapshot {
  const nowMs = options.nowMs ?? Date.now();
  const useCache = options.useCache !== false;
  const home = os.homedir();
  const codexHome = options.codexHome ?? path.join(home, ".codex");
  const codexDirs = options.codexDirs ?? [
    path.join(codexHome, "sessions"),
    path.join(codexHome, "archived_sessions")
  ];
  const claudeDirs = options.claudeDirs ?? [path.join(home, ".claude", "projects")];

  const todayStartMs = startOfLocalDay(nowMs);
  const start7dMs = todayStartMs - 6 * DAY_MS;
  const start30dMs = todayStartMs - 29 * DAY_MS;
  const start90dMs = todayStartMs - 89 * DAY_MS;
  const fileCutoffMs = todayStartMs - MAX_SCAN_AGE_DAYS * DAY_MS;

  const allRecords: ParsedUsageRecord[] = [];
  const activePaths = new Set<string>();
  const scannedResolvedPaths = new Set<string>();
  let hasClaudeRecords = false;

  let codexSampleInput = 0;
  let codexSampleCached = 0;
  let codexSampleOutput = 0;
  let codexSampleTotal = 0;

  const scanGroup = (
    dirs: string[],
    parser: (content: string) => ParsedUsageRecord[],
    isCodex: boolean
  ) => {
    const files: Array<{ filePath: string; mtimeMs: number; size: number }> = [];
    for (const dir of dirs) collectJsonlFiles(dir, fileCutoffMs, files);

    for (const file of files) {
      activePaths.add(file.filePath);
      scannedResolvedPaths.add(path.resolve(file.filePath));
      const cached = useCache ? fileCache.get(file.filePath) : undefined;
      let records: ParsedUsageRecord[];

      if (cached && cached.mtimeMs === file.mtimeMs && cached.size === file.size) {
        records = cached.records;
      } else {
        let raw: string;
        try {
          raw = fs.readFileSync(file.filePath, "utf8");
        } catch {
          continue;
        }
        records = parser(raw);
        if (useCache) {
          fileCache.set(file.filePath, { mtimeMs: file.mtimeMs, size: file.size, records });
        }
      }

      if (!isCodex && records.length > 0) hasClaudeRecords = true;
      for (const rec of records) {
        allRecords.push(rec);
        if (isCodex) {
          codexSampleInput += rec.inputTokens;
          codexSampleCached += rec.cachedInputTokens;
          codexSampleOutput += rec.outputTokens;
          codexSampleTotal += rec.totalTokens;
        }
      }
    }
  };

  try {
    scanGroup(codexDirs, parseCodexJsonlUsage, true);
    scanGroup(claudeDirs, parseClaudeJsonlUsage, false);
  } catch (err) {
    return {
      ...createEmptyUsageAnalytics("idle"),
      status: "error",
      scannedAt: new Date(nowMs).toISOString(),
      errorMessage: err instanceof Error ? err.message : String(err)
    };
  }

  if (useCache) {
    for (const key of fileCache.keys()) {
      if (!activePaths.has(key)) fileCache.delete(key);
    }
  }

  // Empirical ratios from live Codex JSONL rollouts let us estimate older SQLite-only threads accurately.
  const cachedRatio = codexSampleInput > 0
    ? Math.max(0, Math.min(0.99, codexSampleCached / codexSampleInput))
    : DEFAULT_CODEX_CACHED_RATIO;
  const outputRatio = codexSampleTotal > 0
    ? Math.max(0.001, Math.min(0.25, codexSampleOutput / codexSampleTotal))
    : DEFAULT_CODEX_OUTPUT_RATIO;

  const sqlitePaths = options.sqlitePaths ?? (() => {
    const latest = findLatestCodexSqlitePath(codexHome);
    return latest ? [latest] : [];
  })();

  const distinctAccountIds = new Set<string>();
  const cutoffSec = Math.floor(start90dMs / 1000);
  const seenSqliteRollouts = new Set<string>();

  for (const dbPath of sqlitePaths) {
    const rows = readCodexSqliteThreads(dbPath, cutoffSec, useCache);
    for (const row of rows) {
      if (typeof row.creator_user_id === "string" && row.creator_user_id.trim()) {
        distinctAccountIds.add(row.creator_user_id.trim());
      }
      const tokensUsed = nonNegNum(row.tokens_used);
      if (tokensUsed <= 0) continue;

      const rollout = typeof row.rollout_path === "string" && row.rollout_path.trim()
        ? path.resolve(row.rollout_path.trim())
        : null;
      if (rollout) {
        if (scannedResolvedPaths.has(rollout) || seenSqliteRollouts.has(rollout)) continue;
        seenSqliteRollouts.add(rollout);
      }

      const rawSec = nonNegNum(row.updated_at) || nonNegNum(row.created_at);
      if (rawSec <= 0) continue;
      const timestampMs = rawSec * 1000;
      const outputTokens = Math.round(tokensUsed * outputRatio);
      const inputTokens = Math.max(0, tokensUsed - outputTokens);
      const cachedInputTokens = Math.round(inputTokens * cachedRatio);

      allRecords.push({
        timestampMs,
        provider: "codex",
        model: typeof row.model === "string" && row.model.trim() ? row.model.trim() : "codex",
        inputTokens,
        cachedInputTokens,
        cacheWriteTokens: 0,
        outputTokens,
        totalTokens: tokensUsed
      });
    }
  }

  let todayUsd = 0;
  let last7dUsd = 0;
  let last30dUsd = 0;
  let last90dUsd = 0;
  let todayTokens = 0;
  let last7dTokens = 0;
  let last30dTokens = 0;
  let last90dTokens = 0;

  let input7d = 0;
  let cached7d = 0;
  let input30d = 0;
  let cached30d = 0;
  let input90d = 0;
  let cached90d = 0;
  let totalCalls30d = 0;

  const dailyMap = new Map<string, { totalTokens: number; estimatedUsd: number; calls: number }>();
  const modelsMap7d = new Map<string, ModelUsageBreakdown>();
  const modelsMap30d = new Map<string, ModelUsageBreakdown>();
  const modelsMap90d = new Map<string, ModelUsageBreakdown>();

  for (const rec of allRecords) {
    if (rec.timestampMs < start90dMs || rec.timestampMs > nowMs + DAY_MS) continue;
    const cost = estimateTokenCostUsd(rec.model, rec);
    const totalIn = rec.provider === "claude" ? rec.inputTokens + rec.cachedInputTokens : rec.inputTokens;

    last90dUsd += cost;
    last90dTokens += rec.totalTokens;
    input90d += totalIn;
    cached90d += rec.cachedInputTokens;
    accumulateModel(modelsMap90d, rec, cost);

    const dateKey = localDateKey(rec.timestampMs);
    const existingDay = dailyMap.get(dateKey) ?? { totalTokens: 0, estimatedUsd: 0, calls: 0 };
    existingDay.totalTokens += rec.totalTokens;
    existingDay.estimatedUsd += cost;
    existingDay.calls += 1;
    dailyMap.set(dateKey, existingDay);

    if (rec.timestampMs >= start30dMs) {
      last30dUsd += cost;
      last30dTokens += rec.totalTokens;
      input30d += totalIn;
      cached30d += rec.cachedInputTokens;
      totalCalls30d += 1;
      accumulateModel(modelsMap30d, rec, cost);
    }

    if (rec.timestampMs >= start7dMs) {
      last7dUsd += cost;
      last7dTokens += rec.totalTokens;
      input7d += totalIn;
      cached7d += rec.cachedInputTokens;
      accumulateModel(modelsMap7d, rec, cost);
    }

    if (rec.timestampMs >= todayStartMs) {
      todayUsd += cost;
      todayTokens += rec.totalTokens;
    }
  }

  const heatmapRaw: Array<{ date: string; totalTokens: number; estimatedUsd: number; calls: number }> = [];
  for (let i = HEATMAP_DAYS - 1; i >= 0; i -= 1) {
    const key = localDateKey(todayStartMs - i * DAY_MS);
    const day = dailyMap.get(key);
    heatmapRaw.push({
      date: key,
      totalTokens: day?.totalTokens ?? 0,
      estimatedUsd: day ? roundUsd(day.estimatedUsd) : 0,
      calls: day?.calls ?? 0
    });
  }

  const nonZero = heatmapRaw
    .map((d) => d.totalTokens)
    .filter((v) => v > 0)
    .sort((a, b) => a - b);

  const q1 = nonZero.length > 0 ? nonZero[Math.floor(nonZero.length * 0.25)] : 0;
  const q2 = nonZero.length > 0 ? nonZero[Math.floor(nonZero.length * 0.5)] : 0;
  const q3 = nonZero.length > 0 ? nonZero[Math.floor(nonZero.length * 0.75)] : 0;

  const heatmap90d: DailyActivityPoint[] = heatmapRaw.map((d) => {
    let level: 0 | 1 | 2 | 3 | 4 = 0;
    if (d.totalTokens > 0) {
      if (d.totalTokens >= q3 && q3 > 0) level = 4;
      else if (d.totalTokens >= q2 && q2 > 0) level = 3;
      else if (d.totalTokens >= q1 && q1 > 0) level = 2;
      else level = 1;
    }
    return { ...d, level };
  });

  // Count consecutive active days backwards from today (allowing today to be 0 if active yesterday).
  let currentStreakDays = 0;
  for (let i = heatmapRaw.length - 1; i >= 0; i -= 1) {
    if (heatmapRaw[i].calls > 0) {
      currentStreakDays += 1;
    } else if (i === heatmapRaw.length - 1) {
      continue;
    } else {
      break;
    }
  }

  const activeDays90d = [...dailyMap.values()].filter((d) => d.calls > 0).length;
  const distinctAccounts =
    distinctAccountIds.size + (hasClaudeRecords ? 1 : 0) ||
    (last90dTokens > 0 ? 1 : 0);

  return {
    status: "ok",
    scannedAt: new Date(nowMs).toISOString(),
    errorMessage: null,
    distinctAccounts,
    todayUsd: roundUsd(todayUsd),
    last7dUsd: roundUsd(last7dUsd),
    last30dUsd: roundUsd(last30dUsd),
    last90dUsd: roundUsd(last90dUsd),
    todayTokens,
    last7dTokens,
    last30dTokens,
    last90dTokens,
    cacheHitRate7dPct: input7d > 0 ? Math.min(100, Math.round((cached7d / input7d) * 100)) : 0,
    cacheHitRate30dPct: input30d > 0 ? Math.min(100, Math.round((cached30d / input30d) * 100)) : 0,
    cacheHitRate90dPct: input90d > 0 ? Math.min(100, Math.round((cached90d / input90d) * 100)) : 0,
    activeDays90d,
    currentStreakDays,
    totalCalls30d,
    models7d: finalizeModels(modelsMap7d),
    models30d: finalizeModels(modelsMap30d),
    models90d: finalizeModels(modelsMap90d),
    heatmap90d
  };
}

function roundUsd(val: number): number {
  return Math.round(val * 100) / 100;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function nonNegNum(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

function parseTimestampMs(value: unknown): number | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}
