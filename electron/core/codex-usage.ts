import { parseJwtMetadata } from "./jwt";
import { parseAuthJson, updatingAuthTokens } from "./vault";
import type { AdditionalRateLimit, CodexAccount, CodexUsageSnapshot, RateLimitWindow } from "./types";

const USAGE_URL = "https://chatgpt.com/backend-api/wham/usage";
const OAUTH_TOKEN_URL = "https://auth.openai.com/oauth/token";
const FALLBACK_CLIENT_ID = "app_EMoamEEZ73f0CkXaXp7hrann";

export interface UsageFetchResult {
  snapshot: CodexUsageSnapshot;
  updatedAuthJson: string | null;
}

export async function fetchCodexUsage(
  account: CodexAccount,
  fetchImpl: typeof fetch = fetch
): Promise<UsageFetchResult> {
  if (!account.rawAuthJson) {
    throw new Error("Konto nie ma zapisanej sesji OAuth.");
  }

  let currentRaw = account.rawAuthJson;
  let payload = parseAuthJson(currentRaw);
  const accessToken = payload.tokens?.access_token;
  if (!accessToken) {
    throw new Error("Brak access_token — zaloguj konto ponownie.");
  }

  const meta = parseJwtMetadata(payload.tokens?.id_token);
  const accountId = payload.tokens?.account_id ?? meta.accountId ?? account.accountId;

  const first = await requestUsage(accessToken, accountId, fetchImpl);
  if (first.status === 401) {
    currentRaw = await refreshOAuthTokens(currentRaw, payload, meta.clientId, fetchImpl);
    payload = parseAuthJson(currentRaw);
    const refreshedToken = payload.tokens?.access_token;
    if (!refreshedToken) {
      throw new Error("Odświeżenie tokenu nie zwróciło access_token.");
    }
    const retry = await requestUsage(refreshedToken, accountId, fetchImpl);
    if (retry.status < 200 || retry.status >= 300) {
      throw new Error(`Sesja wygasła (HTTP ${retry.status}). Zaloguj konto ponownie.`);
    }
    return {
      snapshot: decodeCodexUsage(retry.data),
      updatedAuthJson: currentRaw
    };
  }

  if (first.status < 200 || first.status >= 300) {
    throw new Error(`Nie udało się pobrać limitów Codex (HTTP ${first.status}).`);
  }

  return {
    snapshot: decodeCodexUsage(first.data),
    updatedAuthJson: null
  };
}

async function requestUsage(
  accessToken: string,
  accountId: string,
  fetchImpl: typeof fetch
): Promise<{ status: number; data: unknown }> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
    Accept: "application/json",
    "User-Agent": "codex-cli/0.165.0"
  };
  if (accountId) headers["ChatGPT-Account-Id"] = accountId;

  const response = await fetchImpl(USAGE_URL, {
    method: "GET",
    headers,
    signal: AbortSignal.timeout(20_000)
  });

  const data = response.ok ? await response.json() : null;
  return { status: response.status, data };
}

async function refreshOAuthTokens(
  rawAuthJson: string,
  payload: ReturnType<typeof parseAuthJson>,
  jwtClientId: string | null,
  fetchImpl: typeof fetch
): Promise<string> {
  const refreshToken = payload.tokens?.refresh_token;
  if (!refreshToken) {
    throw new Error("Brak refresh_token — zaloguj konto ponownie.");
  }

  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: jwtClientId ?? FALLBACK_CLIENT_ID
  });

  const response = await fetchImpl(OAUTH_TOKEN_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json"
    },
    body: body.toString(),
    signal: AbortSignal.timeout(20_000)
  });

  if (!response.ok) {
    throw new Error(`Nie udało się odświeżyć tokenu (HTTP ${response.status}).`);
  }

  const data = (await response.json()) as Record<string, unknown>;
  return updatingAuthTokens(rawAuthJson, {
    accessToken: typeof data.access_token === "string" ? data.access_token : undefined,
    refreshToken: typeof data.refresh_token === "string" ? data.refresh_token : undefined,
    idToken: typeof data.id_token === "string" ? data.id_token : undefined
  });
}

export function decodeCodexUsage(raw: unknown, fetchedAt: Date = new Date()): CodexUsageSnapshot {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Nieprawidłowy format odpowiedzi limitów Codex.");
  }

  const root = raw as Record<string, unknown>;
  const rateLimit = isRecord(root.rate_limit) ? root.rate_limit : {};
  const additionalLimits: AdditionalRateLimit[] = [];

  if (Array.isArray(root.additional_rate_limits)) {
    for (const item of root.additional_rate_limits) {
      if (!isRecord(item)) continue;
      const nested = isRecord(item.rate_limit) ? item.rate_limit : item;
      const primary = parseWindow(nested.primary_window);
      const secondary = parseWindow(nested.secondary_window);
      if (primary || secondary) {
        const name =
          (typeof item.limit_name === "string" && item.limit_name) ||
          (typeof item.name === "string" && item.name) ||
          (typeof item.metered_feature === "string" && item.metered_feature) ||
          "Dodatkowy limit";
        additionalLimits.push({ name, primaryWindow: primary, secondaryWindow: secondary });
      }
    }
  }

  return {
    planType: typeof root.plan_type === "string" ? root.plan_type : null,
    allowed: typeof rateLimit.allowed === "boolean" ? rateLimit.allowed : true,
    limitReached: typeof rateLimit.limit_reached === "boolean" ? rateLimit.limit_reached : false,
    primaryWindow: parseWindow(rateLimit.primary_window),
    secondaryWindow: parseWindow(rateLimit.secondary_window),
    additionalLimits,
    fetchedAt: fetchedAt.toISOString()
  };
}

function parseWindow(raw: unknown): RateLimitWindow | null {
  if (!isRecord(raw)) return null;
  const usedPercent = num(raw.used_percent);
  if (usedPercent === null) return null;

  const limitWindowSeconds = num(raw.limit_window_seconds) ?? 0;
  const resetAfterSeconds = num(raw.reset_after_seconds);

  let resetAt: string | null = null;
  if (typeof raw.reset_at === "number" && Number.isFinite(raw.reset_at)) {
    resetAt = new Date(raw.reset_at * 1000).toISOString();
  } else if (typeof raw.reset_at === "string" && raw.reset_at.trim()) {
    resetAt = raw.reset_at;
  }

  return {
    usedPercent,
    limitWindowSeconds,
    resetAfterSeconds,
    resetAt
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
