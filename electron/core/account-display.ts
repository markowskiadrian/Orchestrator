export function maskEmailAddress(email: string): string {
  const trimmed = email.trim();
  if (!trimmed) return "";
  const at = trimmed.indexOf("@");
  if (at === -1) return "••••";
  return `${trimmed.slice(0, 2)}•••${trimmed.slice(at)}`;
}

/**
 * Prefers email over display label so accounts sharing the same user name stay distinguishable.
 */
export function accountDisplayName(
  account: { email?: string | null; label?: string | null },
  maskEmails: boolean = false
): string {
  const email = account.email?.trim() ?? "";
  if (email) {
    return maskEmails ? maskEmailAddress(email) : email;
  }
  const label = account.label?.trim() ?? "";
  if (label) return label;
  return "Account";
}
