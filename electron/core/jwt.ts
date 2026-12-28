export interface JWTMetadata {
  email: string | null;
  name: string | null;
  accountId: string | null;
  userId: string | null;
  planType: string | null;
  subscriptionUntil: string | null;
  organizationTitle: string | null;
  clientId: string | null;
  expiresAt: string | null;
}

const OPENAI_AUTH_CLAIM = "https://api.openai.com/auth";

export function decodeBase64Url(input: string): string | null {
  try {
    let base64 = input.replace(/-/g, "+").replace(/_/g, "/");
    const pad = base64.length % 4;
    if (pad > 0) base64 += "=".repeat(4 - pad);
    return Buffer.from(base64, "base64").toString("utf8");
  } catch {
    return null;
  }
}

export function decodeJwtPayload(token: string | null | undefined): Record<string, unknown> | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length < 2) return null;
  const decoded = decodeBase64Url(parts[1]);
  if (!decoded) return null;
  try {
    const parsed = JSON.parse(decoded);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function parseJwtMetadata(idToken: string | null | undefined): JWTMetadata {
  const empty: JWTMetadata = {
    email: null,
    name: null,
    accountId: null,
    userId: null,
    planType: null,
    subscriptionUntil: null,
    organizationTitle: null,
    clientId: null,
    expiresAt: null
  };

  const payload = decodeJwtPayload(idToken);
  if (!payload) return empty;

  const auth = isRecord(payload[OPENAI_AUTH_CLAIM]) ? payload[OPENAI_AUTH_CLAIM] : null;
  const orgs = Array.isArray(auth?.organizations) ? auth.organizations.filter(isRecord) : [];
  const defaultOrg = orgs.find((o) => o.is_default === true) ?? orgs[0] ?? null;

  let clientId: string | null = null;
  if (typeof payload.aud === "string") clientId = payload.aud;
  else if (Array.isArray(payload.aud) && typeof payload.aud[0] === "string") clientId = payload.aud[0];

  let expiresAt: string | null = null;
  if (typeof payload.exp === "number" && Number.isFinite(payload.exp)) {
    expiresAt = new Date(payload.exp * 1000).toISOString();
  }

  return {
    email: str(payload.email),
    name: str(payload.name),
    accountId: str(auth?.chatgpt_account_id),
    userId: str(auth?.chatgpt_user_id) ?? str(auth?.user_id) ?? str(payload.sub),
    planType: str(auth?.chatgpt_plan_type),
    subscriptionUntil: str(auth?.chatgpt_subscription_active_until),
    organizationTitle: str(defaultOrg?.title),
    clientId,
    expiresAt
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}
