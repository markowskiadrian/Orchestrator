import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseJwtMetadata } from "./jwt";
import { parseAuthJson, writeFileSecureAtomic } from "./vault";
import type { CodexAccount } from "./types";

export function getCodexAuthPath(): string {
  const codexHome = process.env.CODEX_HOME || path.join(os.homedir(), ".codex");
  return path.join(codexHome, "auth.json");
}

export function readLiveAuthJson(authPath: string = getCodexAuthPath()): string | null {
  try {
    return fs.readFileSync(authPath, "utf8");
  } catch {
    return null;
  }
}

export function detectActiveIdentifier(authPath: string = getCodexAuthPath()): {
  accountId: string | null;
  email: string | null;
} {
  const raw = readLiveAuthJson(authPath);
  if (!raw) return { accountId: null, email: null };
  try {
    const payload = parseAuthJson(raw);
    const meta = parseJwtMetadata(payload.tokens?.id_token);
    return {
      accountId: payload.tokens?.account_id ?? meta.accountId ?? null,
      email: meta.email ?? null
    };
  } catch {
    return { accountId: null, email: null };
  }
}

export function matchesActiveAccount(
  account: CodexAccount,
  active: { accountId: string | null; email: string | null }
): boolean {
  if (active.accountId && account.accountId && active.accountId === account.accountId) return true;
  if (active.email && account.email && active.email.toLowerCase() === account.email.toLowerCase()) return true;
  return false;
}

/** Syncs rotated refresh/access tokens from the live auth.json back into the matching vault entry before overwriting. */
export function syncActiveTokensBack(
  accounts: CodexAccount[],
  authPath: string = getCodexAuthPath()
): { changed: boolean; accounts: CodexAccount[] } {
  const liveRaw = readLiveAuthJson(authPath);
  if (!liveRaw) return { changed: false, accounts };

  let livePayload;
  try {
    livePayload = parseAuthJson(liveRaw);
  } catch {
    return { changed: false, accounts };
  }

  const meta = parseJwtMetadata(livePayload.tokens?.id_token);
  const identifier = {
    accountId: livePayload.tokens?.account_id ?? meta.accountId ?? null,
    email: meta.email ?? null
  };

  const index = accounts.findIndex((a) => matchesActiveAccount(a, identifier));
  if (index === -1) return { changed: false, accounts };

  const current = accounts[index];
  if (current.rawAuthJson === liveRaw) return { changed: false, accounts };

  const liveTime = livePayload.last_refresh ? Date.parse(livePayload.last_refresh) : 0;
  let storedTime = 0;
  if (current.rawAuthJson) {
    try {
      const storedPayload = parseAuthJson(current.rawAuthJson);
      storedTime = storedPayload.last_refresh ? Date.parse(storedPayload.last_refresh) : 0;
    } catch {
      storedTime = 0;
    }
  }

  if (current.rawAuthJson && liveTime < storedTime) {
    return { changed: false, accounts };
  }

  const next = [...accounts];
  next[index] = {
    ...current,
    rawAuthJson: liveRaw,
    planType: meta.planType || current.planType,
    subscriptionUntil: meta.subscriptionUntil ?? current.subscriptionUntil
  };
  return { changed: true, accounts: next };
}

export function switchToAccount(
  targetId: string,
  accounts: CodexAccount[],
  authPath: string = getCodexAuthPath()
): CodexAccount[] {
  const synced = syncActiveTokensBack(accounts, authPath);
  const target = synced.accounts.find((a) => a.id === targetId);
  if (!target) {
    throw new Error("Nie znaleziono wybranego konta.");
  }
  if (!target.rawAuthJson) {
    throw new Error("To konto nie jest jeszcze zalogowane — użyj Zaloguj OAuth.");
  }
  writeFileSecureAtomic(authPath, target.rawAuthJson);
  return synced.accounts;
}
