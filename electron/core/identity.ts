import { parseJwtMetadata } from "./jwt";
import type { CodexAccount } from "./types";

/**
 * Who a set of Codex credentials belongs to.
 * `accountId` is the ChatGPT workspace id - shared by every member of a Team/Business
 * workspace - so a person is identified by `userId` (or email) scoped to that workspace.
 */
export interface AccountIdentity {
  accountId: string | null;
  userId: string | null;
  email: string | null;
}

export const EMPTY_IDENTITY: AccountIdentity = { accountId: null, userId: null, email: null };

export function identityFromAuthJson(rawAuthJson: string | null | undefined): AccountIdentity {
  if (!rawAuthJson) return EMPTY_IDENTITY;
  try {
    const payload = JSON.parse(rawAuthJson) as { tokens?: { id_token?: string; account_id?: string } };
    const meta = parseJwtMetadata(payload?.tokens?.id_token);
    return {
      accountId: payload?.tokens?.account_id || meta.accountId || null,
      userId: meta.userId,
      email: meta.email
    };
  } catch {
    return EMPTY_IDENTITY;
  }
}

export function identityOfAccount(account: CodexAccount): AccountIdentity {
  const fromAuth = identityFromAuthJson(account.rawAuthJson);
  return {
    accountId: fromAuth.accountId || account.accountId || null,
    userId: fromAuth.userId || account.userId || null,
    email: fromAuth.email || account.email || null
  };
}

export function sameIdentity(a: AccountIdentity, b: AccountIdentity): boolean {
  const sameWorkspace = !a.accountId || !b.accountId || a.accountId === b.accountId;
  if (a.userId && b.userId) return a.userId === b.userId && sameWorkspace;
  if (a.email && b.email) return a.email.toLowerCase() === b.email.toLowerCase() && sameWorkspace;
  // Workspace id alone is only trusted when neither side carries a person-level identity.
  return !a.userId && !b.userId && !a.email && !b.email && Boolean(a.accountId) && a.accountId === b.accountId;
}
