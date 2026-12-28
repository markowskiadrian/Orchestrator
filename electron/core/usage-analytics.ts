import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { DailyActivityPoint, ModelUsageBreakdown, UsageAnalyticsSnapshot } from "./types";

const DAY_MS = 86_400_000;
const HEATMAP_DAYS = 84;
const MAX_SCAN_AGE_DAYS = 95;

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

interface CachedFileEntry {
  mtimeMs: number;
  size: number;
  records: ParsedUsageRecord[];
}

const fileCache = new Map<string, CachedFileEntry>();

export function clearUsageAnalyticsCache(): void {
  fileCache.clear();
}

export function createEmptyUsageAnalytics(
  status: "idle" | "disabled" = "idle"
): UsageAnalyticsSnapshot {
  return {
    status,
    scannedAt: null,
    errorMessage: null,
    todayUsd: 0,
    last7dUsd: 0,
    last30dUsd: 0,
    last90dUsd: 0,
    todayTokens: 0,
    last7dTokens: 0,
    last30dTokens: 0,
    last90dTokens: 0,
    cacheHitRatePct: 0,
    activeDays90d: 0,
    currentStreakDays: 0,
    totalCalls30d: 0,
    models30d: [],
    heatmap84d: []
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

function utcDateKey(ms: number): string {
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

export function scanLocalUsageAnalytics(options: {
  codexDirs?: string[];
  claudeDirs?: string[];
  nowMs?: number;
  useCache?: boolean;
} = {}): UsageAnalyticsSnapshot {
  const nowMs = options.nowMs ?? Date.now();
  const useCache = options.useCache !== false;
  const home = os.homedir();
  const codexDirs = options.codexDirs ?? [
    path.join(home, ".codex", "sessions"),
    path.join(home, ".codex", "archived_sessions")
  ];
  const claudeDirs = options.claudeDirs ?? [path.join(home, ".claude", "projects")];

  const todayStartMs = startOfLocalDay(nowMs);
  const start7dMs = todayStartMs - 6 * DAY_MS;
  const start30dMs = todayStartMs - 29 * DAY_MS;
  const start90dMs = todayStartMs - 89 * DAY_MS;
  const fileCutoffMs = todayStartMs - MAX_SCAN_AGE_DAYS * DAY_MS;

  const allRecords: ParsedUsageRecord[] = [];
  const activePaths = new Set<string>();

  const scanGroup = (dirs: string[], parser: (content: string) => ParsedUsageRecord[]) => {
    const files: Array<{ filePath: string; mtimeMs: number; size: number }> = [];
    for (const dir of dirs) collectJsonlFiles(dir, fileCutoffMs, files);

    for (const file of files) {
      activePaths.add(file.filePath);
      const cached = useCache ? fileCache.get(file.filePath) : undefined;
      if (cached && cached.mtimeMs === file.mtimeMs && cached.size === file.size) {
        for (const rec of cached.records) allRecords.push(rec);
        continue;
      }

      let raw: string;
      try {
        raw = fs.readFileSync(file.filePath, "utf8");
      } catch {
        continue;
      }

      const records = parser(raw);
      if (useCache) {
        fileCache.set(file.filePath, { mtimeMs: file.mtimeMs, size: file.size, records });
      }
      for (const rec of records) allRecords.push(rec);
    }
  };

  try {
    scanGroup(codexDirs, parseCodexJsonlUsage);
    scanGroup(claudeDirs, parseClaudeJsonlUsage);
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

  let todayUsd = 0;
  let last7dUsd = 0;
  let last30dUsd = 0;
  let last90dUsd = 0;
  let todayTokens = 0;
  let last7dTokens = 0;
  let last30dTokens = 0;
  let last90dTokens = 0;
  let input30d = 0;
  let cached30d = 0;
  let totalCalls30d = 0;

  const dailyMap = new Map<string, { totalTokens: number; estimatedUsd: number; calls: number }>();
  const modelMap = new Map<string, ModelUsageBreakdown>();

  for (const rec of allRecords) {
    if (rec.timestampMs < start90dMs || rec.timestampMs > nowMs + DAY_MS) continue;
    const cost = estimateTokenCostUsd(rec.model, rec);

    last90dUsd += cost;
    last90dTokens += rec.totalTokens;

    const dateKey = utcDateKey(rec.timestampMs);
    const existingDay = dailyMap.get(dateKey) ?? { totalTokens: 0, estimatedUsd: 0, calls: 0 };
    existingDay.totalTokens += rec.totalTokens;
    existingDay.estimatedUsd += cost;
    existingDay.calls += 1;
    dailyMap.set(dateKey, existingDay);

    if (rec.timestampMs >= start30dMs) {
      last30dUsd += cost;
      last30dTokens += rec.totalTokens;
      input30d += rec.provider === "claude" ? rec.inputTokens + rec.cachedInputTokens : rec.inputTokens;
      cached30d += rec.cachedInputTokens;
      totalCalls30d += 1;

      const modelKey = `${rec.provider}:${rec.model}`;
      const existingModel = modelMap.get(modelKey) ?? {
        model: rec.model,
        provider: rec.provider,
        inputTokens: 0,
        cachedInputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        estimatedUsd: 0,
        calls: 0
      };
      existingModel.inputTokens += rec.inputTokens;
      existingModel.cachedInputTokens += rec.cachedInputTokens;
      existingModel.outputTokens += rec.outputTokens;
      existingModel.totalTokens += rec.totalTokens;
      existingModel.estimatedUsd += cost;
      existingModel.calls += 1;
      modelMap.set(modelKey, existingModel);
    }

    if (rec.timestampMs >= start7dMs) {
      last7dUsd += cost;
      last7dTokens += rec.totalTokens;
    }

    if (rec.timestampMs >= todayStartMs) {
      todayUsd += cost;
      todayTokens += rec.totalTokens;
    }
  }

  const heatmapRaw: Array<{ date: string; totalTokens: number; estimatedUsd: number; calls: number }> = [];
  for (let i = HEATMAP_DAYS - 1; i >= 0; i -= 1) {
    const key = utcDateKey(todayStartMs - i * DAY_MS);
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

  const heatmap84d: DailyActivityPoint[] = heatmapRaw.map((d) => {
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
  const models30d = [...modelMap.values()]
    .map((m) => ({ ...m, estimatedUsd: roundUsd(m.estimatedUsd) }))
    .sort((a, b) => b.estimatedUsd - a.estimatedUsd)
    .slice(0, 5);

  const cacheHitRatePct = input30d > 0 ? Math.min(100, Math.round((cached30d / input30d) * 100)) : 0;

  return {
    status: "ok",
    scannedAt: new Date(nowMs).toISOString(),
    errorMessage: null,
    todayUsd: roundUsd(todayUsd),
    last7dUsd: roundUsd(last7dUsd),
    last30dUsd: roundUsd(last30dUsd),
    last90dUsd: roundUsd(last90dUsd),
    todayTokens,
    last7dTokens,
    last30dTokens,
    last90dTokens,
    cacheHitRatePct,
    activeDays90d,
    currentStreakDays,
    totalCalls30d,
    models30d,
    heatmap84d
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
