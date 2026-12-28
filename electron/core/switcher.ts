import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { identityFromAuthJson, identityOfAccount, sameIdentity, type AccountIdentity } from "./identity";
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

export function detectActiveIdentifier(authPath: string = getCodexAuthPath()): AccountIdentity {
  return identityFromAuthJson(readLiveAuthJson(authPath));
}

/** Only linked accounts can be active; placeholders never shadow the real entry. */
export function matchesActiveAccount(account: CodexAccount, active: AccountIdentity): boolean {
  if (!account.rawAuthJson) return false;
  return sameIdentity(identityOfAccount(account), active);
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
  const identifier = identityFromAuthJson(liveRaw);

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
    throw new Error("To konto nie jest jeszcze zalogowane - użyj Zaloguj OAuth.");
  }
  writeFileSecureAtomic(authPath, target.rawAuthJson);
  return synced.accounts;
}
