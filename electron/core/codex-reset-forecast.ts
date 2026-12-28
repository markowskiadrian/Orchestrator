import { accountDisplayName } from "./account-display";
import { remainingPercent } from "./ordering";
import type {
  AppSettings,
  BurnAlertLevel,
  BurnCandidate,
  BurnReminderSummary,
  CodexAccount,
  CodexResetForecastSnapshot,
  ForecastConfidence,
  ForecastLikelihoodTier,
  ForecastSignal,
  ForecastTimeWindow
} from "./types";

export const CODEX_RESET_FORECAST_URL = "https://codex-reset.com/api/forecast";
export const CODEX_RESET_SITE_URL = "https://codex-reset.com/";
export const FORECAST_USER_AGENT = "Orchestrator/0.2.0 (+https://github.com/markowskiadrian/Orchestrator)";
export const MIN_FORECAST_POLL_MS = 60_000;
export const FORECAST_REFRESH_INTERVAL_MS = 15 * 60_000;

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const HEADROOM_THRESHOLD_PCT = 15;

export function createIdleForecastSnapshot(): CodexResetForecastSnapshot {
  return {
    status: "idle",
    mode: "model",
    updatedAt: null,
    fetchedAt: null,
    errorMessage: null,
    probability24h: null,
    probability48h: null,
    outlook24h: null,
    outlook48h: null,
    confidence: "unknown",
    lastResetAt: null,
    ageDays: null,
    medianIntervalDays: null,
    accelerating: false,
    typicalWindow: null,
    estimatedNextStartAt: null,
    estimatedNextEndAt: null,
    isEstimatedOverdue: false,
    contextState: null,
    contextCopy: null,
    activeSignal: null,
    latestAlertUrl: null
  };
}

export async function fetchCodexResetForecast(
  fetchImpl: typeof fetch = fetch,
  now: Date = new Date()
): Promise<CodexResetForecastSnapshot> {
  const response = await fetchImpl(CODEX_RESET_FORECAST_URL, {
    method: "GET",
    headers: {
      Accept: "application/json",
      "User-Agent": FORECAST_USER_AGENT
    },
    signal: AbortSignal.timeout(15_000)
  });

  if (!response.ok) {
    throw new Error(`codex-reset.com returned HTTP ${response.status}`);
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new Error("Invalid JSON response from codex-reset.com");
  }

  return decodeCodexResetForecast(data, now);
}

export function decodeCodexResetForecast(
  raw: unknown,
  now: Date = new Date()
): CodexResetForecastSnapshot {
  if (!isRecord(raw)) {
    throw new Error("Invalid forecast payload format from codex-reset.com");
  }

  const probs = isRecord(raw.probabilities) ? raw.probabilities : null;
  const resetOutlook = isRecord(raw.reset_outlook) ? raw.reset_outlook : null;
  const outlookProbs = resetOutlook && isRecord(resetOutlook.probabilities) ? resetOutlook.probabilities : null;
  const cadence = isRecord(raw.cadence) ? raw.cadence : null;
  const waitComparison = isRecord(raw.wait_comparison) ? raw.wait_comparison : null;
  const context = isRecord(raw.context) ? raw.context : null;
  const contextCopyObj = isRecord(raw.context_copy) ? raw.context_copy : null;
  const latestAlert = isRecord(raw.latest_alert) ? raw.latest_alert : null;

  const probability24h = parsePercent(probs?.rounded_24h, probs?.raw_24h);
  const probability48h = parsePercent(probs?.rounded_48h, probs?.raw_48h);
  const outlook24h = parsePercent(outlookProbs?.rounded_24h, outlookProbs?.raw_24h);
  const outlook48h = parsePercent(outlookProbs?.rounded_48h, outlookProbs?.raw_48h);

  const lastResetAt = parseIsoString(raw.last_reset_at);
  const medianIntervalDays =
    positiveNum(cadence?.recent_median_days) ??
    positiveNum(waitComparison?.median_days) ??
    null;
  const typicalWindow = parseTimeWindow(raw.time_window);

  const estimated = computeEstimatedNextWindow(
    lastResetAt,
    medianIntervalDays,
    typicalWindow,
    now.getTime()
  );

  const activeSignal = extractActiveSignal(raw, probs, resetOutlook);

  return {
    status: "ok",
    mode: typeof raw.mode === "string" && raw.mode.trim() ? raw.mode.trim() : "model",
    updatedAt: parseIsoString(raw.updated_at),
    fetchedAt: now.toISOString(),
    errorMessage: null,
    probability24h,
    probability48h,
    outlook24h,
    outlook48h,
    confidence: parseConfidence(raw.confidence),
    lastResetAt,
    ageDays: num(raw.age_days),
    medianIntervalDays,
    accelerating: Boolean(cadence?.accelerating),
    typicalWindow,
    estimatedNextStartAt: estimated.startAt,
    estimatedNextEndAt: estimated.endAt,
    isEstimatedOverdue: estimated.isOverdue,
    contextState: context && typeof context.state === "string" ? context.state : null,
    contextCopy: contextCopyObj && typeof contextCopyObj.en === "string" && contextCopyObj.en.trim() ? contextCopyObj.en.trim() : null,
    activeSignal,
    latestAlertUrl: latestAlert && typeof latestAlert.url === "string" ? latestAlert.url : null
  };
}

export function computeEstimatedNextWindow(
  lastResetAt: string | null,
  medianIntervalDays: number | null,
  typicalWindow: ForecastTimeWindow | null,
  nowMs: number = Date.now()
): { startAt: string | null; endAt: string | null; isOverdue: boolean } {
  if (!lastResetAt || medianIntervalDays === null || !Number.isFinite(medianIntervalDays) || medianIntervalDays <= 0) {
    return { startAt: null, endAt: null, isOverdue: false };
  }

  const lastResetMs = Date.parse(lastResetAt);
  if (!Number.isFinite(lastResetMs)) {
    return { startAt: null, endAt: null, isOverdue: false };
  }

  const baselineMs = lastResetMs + medianIntervalDays * DAY_MS;
  const isOverdue = baselineMs <= nowMs;

  if (!typicalWindow) {
    const startMs = Math.max(baselineMs, nowMs);
    const endMs = startMs + 3 * HOUR_MS;
    return {
      startAt: new Date(startMs).toISOString(),
      endAt: new Date(endMs).toISOString(),
      isOverdue
    };
  }

  const { startHourUtc, endHourUtc } = typicalWindow;

  if (isOverdue) {
    const todayStartMs = startOfUtcDay(nowMs);
    const candidates = [
      utcWindowForDay(todayStartMs - DAY_MS, startHourUtc, endHourUtc),
      utcWindowForDay(todayStartMs, startHourUtc, endHourUtc),
      utcWindowForDay(todayStartMs + DAY_MS, startHourUtc, endHourUtc)
    ].filter((w) => w.endMs > nowMs);

    candidates.sort((a, b) => a.startMs - b.startMs);
    const chosen = candidates[0] ?? utcWindowForDay(todayStartMs + DAY_MS, startHourUtc, endHourUtc);
    return {
      startAt: new Date(chosen.startMs).toISOString(),
      endAt: new Date(chosen.endMs).toISOString(),
      isOverdue: true
    };
  }

  const baselineDayStartMs = startOfUtcDay(baselineMs);
  const candidates = [
    utcWindowForDay(baselineDayStartMs - DAY_MS, startHourUtc, endHourUtc),
    utcWindowForDay(baselineDayStartMs, startHourUtc, endHourUtc),
    utcWindowForDay(baselineDayStartMs + DAY_MS, startHourUtc, endHourUtc)
  ].filter((w) => w.endMs > nowMs);

  if (candidates.length === 0) {
    const fallback = utcWindowForDay(startOfUtcDay(nowMs) + DAY_MS, startHourUtc, endHourUtc);
    return {
      startAt: new Date(fallback.startMs).toISOString(),
      endAt: new Date(fallback.endMs).toISOString(),
      isOverdue: false
    };
  }

  candidates.sort((a, b) => {
    const aMid = (a.startMs + a.endMs) / 2;
    const bMid = (b.startMs + b.endMs) / 2;
    return Math.abs(aMid - baselineMs) - Math.abs(bMid - baselineMs);
  });

  const best = candidates[0];
  return {
    startAt: new Date(best.startMs).toISOString(),
    endAt: new Date(best.endMs).toISOString(),
    isOverdue: false
  };
}

export function classifyForecastLikelihood(
  prob24h: number | null,
  prob48h: number | null,
  hasActiveSignal: boolean
): ForecastLikelihoodTier {
  if (hasActiveSignal || (prob24h ?? 0) >= 65) return "veryLikely";
  if ((prob24h ?? 0) >= 40 || (prob48h ?? 0) >= 60) return "likely";
  if ((prob24h ?? 0) >= 20 || (prob48h ?? 0) >= 35) return "possible";
  return "unlikely";
}

export function evaluateBurnReminder(
  forecast: CodexResetForecastSnapshot,
  accounts: CodexAccount[],
  activeAccountId: string | null,
  settings: Pick<AppSettings, "resetForecastEnabled" | "resetBurnThresholdPct">,
  nowMs: number = Date.now()
): BurnReminderSummary {
  const effectiveProb24h = maxNonNull(forecast.probability24h, forecast.outlook24h);
  const effectiveProb48h = maxNonNull(forecast.probability48h, forecast.outlook48h);
  const likelihoodTier = classifyForecastLikelihood(effectiveProb24h, effectiveProb48h, forecast.activeSignal !== null);

  const remainingSamples: number[] = [];
  let accountsWithHeadroom = 0;
  let bestCandidate: BurnCandidate | null = null;
  let bestScore = -1;

  for (const account of accounts) {
    if (!account.rawAuthJson || !account.cachedUsage) continue;
    const remaining5h = account.cachedUsage.primaryWindow
      ? Math.round(remainingPercent(account.cachedUsage.primaryWindow.usedPercent))
      : null;
    const remaining7d = account.cachedUsage.secondaryWindow
      ? Math.round(remainingPercent(account.cachedUsage.secondaryWindow.usedPercent))
      : null;
    const score = remaining7d ?? remaining5h;
    if (score === null) continue;

    remainingSamples.push(score);
    if (score >= HEADROOM_THRESHOLD_PCT) {
      accountsWithHeadroom += 1;
      const isActive = account.id === activeAccountId;
      if (score > bestScore || (score === bestScore && isActive)) {
        bestScore = score;
        bestCandidate = {
          accountId: account.id,
          label: accountDisplayName(account, false),
          remaining5h,
          remaining7d,
          isActive
        };
      }
    }
  }

  const avgRemainingPct =
    remainingSamples.length > 0
      ? Math.round(remainingSamples.reduce((sum, v) => sum + v, 0) / remainingSamples.length)
      : null;

  if (!settings.resetForecastEnabled || forecast.status !== "ok") {
    return {
      level: "none",
      likelihoodTier,
      effectiveProb24h,
      effectiveProb48h,
      accountsWithHeadroom,
      avgRemainingPct,
      bestCandidate,
      reasonKey: "calm"
    };
  }

  const threshold = Math.max(10, Math.min(90, settings.resetBurnThresholdPct));
  let level: BurnAlertLevel = "none";
  let reasonKey: BurnReminderSummary["reasonKey"] = "calm";

  if (forecast.activeSignal !== null) {
    level = "burnNow";
    reasonKey = "signal";
  } else if (effectiveProb24h !== null && effectiveProb24h >= Math.max(threshold, 60)) {
    level = "burnNow";
    reasonKey = "threshold";
  } else if (effectiveProb24h !== null && effectiveProb24h >= threshold) {
    level = "burnSoon";
    reasonKey = "threshold";
  } else if (forecast.isEstimatedOverdue && (effectiveProb24h ?? 0) >= 25) {
    level = "burnSoon";
    reasonKey = "overdue";
  } else if (
    forecast.estimatedNextStartAt !== null &&
    Date.parse(forecast.estimatedNextStartAt) - nowMs <= 12 * HOUR_MS &&
    (effectiveProb24h ?? 0) >= 25
  ) {
    level = "burnSoon";
    reasonKey = "upcoming";
  } else if ((effectiveProb48h ?? 0) >= 40 || (effectiveProb24h ?? 0) >= 20) {
    level = "watch";
    reasonKey = "watch";
  }

  return {
    level,
    likelihoodTier,
    effectiveProb24h,
    effectiveProb48h,
    accountsWithHeadroom,
    avgRemainingPct,
    bestCandidate,
    reasonKey
  };
}

function startOfUtcDay(timestampMs: number): number {
  const d = new Date(timestampMs);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

function utcWindowForDay(
  dayStartUtcMs: number,
  startHourUtc: number,
  endHourUtc: number
): { startMs: number; endMs: number } {
  const startMs = dayStartUtcMs + startHourUtc * HOUR_MS;
  const durationHours = endHourUtc > startHourUtc ? endHourUtc - startHourUtc : 24 - startHourUtc + endHourUtc;
  return { startMs, endMs: startMs + durationHours * HOUR_MS };
}

function parseTimeWindow(raw: unknown): ForecastTimeWindow | null {
  if (!isRecord(raw)) return null;
  const startHourUtc = num(raw.start_hour);
  const endHourUtc = num(raw.end_hour);
  if (startHourUtc === null || endHourUtc === null) return null;
  if (startHourUtc < 0 || startHourUtc > 23 || endHourUtc < 0 || endHourUtc > 23) return null;
  const label =
    typeof raw.label === "string" && raw.label.trim()
      ? raw.label.trim()
      : `${String(startHourUtc).padStart(2, "0")}:00-${String(endHourUtc).padStart(2, "0")}:00 UTC`;
  return { startHourUtc, endHourUtc, label };
}

function extractActiveSignal(
  root: Record<string, unknown>,
  probs: Record<string, unknown> | null,
  resetOutlook: Record<string, unknown> | null
): ForecastSignal | null {
  const candidates: Array<{ kind: ForecastSignal["kind"]; value: unknown; defaultSummary: string }> = [
    { kind: "official", value: root.official_signal, defaultSummary: "Official reset signal detected." },
    { kind: "commitment", value: probs?.commitment, defaultSummary: "Reset commitment detected." },
    { kind: "official", value: resetOutlook?.display_signal, defaultSummary: "Reset outlook signal active." },
    { kind: "tease", value: root.teased_window, defaultSummary: "Reset window hinted." },
    { kind: "tease", value: root.tease_signal, defaultSummary: "Reset tease detected." },
    { kind: "tease", value: resetOutlook?.tease_signal, defaultSummary: "Reset tease detected." }
  ];

  for (const candidate of candidates) {
    const parsed = parseSignalValue(candidate.kind, candidate.value, candidate.defaultSummary);
    if (parsed) return parsed;
  }

  return null;
}

function parseSignalValue(
  kind: ForecastSignal["kind"],
  value: unknown,
  defaultSummary: string
): ForecastSignal | null {
  if (value === null || value === undefined || value === false) return null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    return { kind, summary: trimmed, url: null, windowLabel: null, detectedAt: null };
  }
  if (!isRecord(value)) return null;

  const summary =
    firstString(value, ["summary", "message", "text", "title", "label", "note"]) ?? defaultSummary;
  const url = firstString(value, ["url", "source_url", "post_url"]);
  const windowLabel = firstString(value, ["window", "window_label", "label"]);
  const detectedAt = parseIsoString(value.detected_at ?? value.created_at ?? value.source_at ?? value.at);

  return { kind, summary, url, windowLabel, detectedAt };
}

function parseConfidence(value: unknown): ForecastConfidence {
  if (value === "low" || value === "medium" || value === "high") return value;
  return "unknown";
}

function parsePercent(rounded: unknown, raw: unknown): number | null {
  const r = num(rounded);
  if (r !== null) return Math.max(0, Math.min(100, Math.round(r)));
  const fraction = num(raw);
  if (fraction !== null) {
    const pct = fraction <= 1 ? fraction * 100 : fraction;
    return Math.max(0, Math.min(100, Math.round(pct)));
  }
  return null;
}

function parseIsoString(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

function firstString(obj: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const v = obj[key];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return null;
}

function maxNonNull(a: number | null, b: number | null): number | null {
  if (a !== null && b !== null) return Math.max(a, b);
  return a ?? b;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function positiveNum(value: unknown): number | null {
  const n = num(value);
  return n !== null && n > 0 ? n : null;
}
