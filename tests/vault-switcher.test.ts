import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { switchToAccount } from "../electron/core/switcher";
import {
  addPlaceholderAccounts,
  loadVault,
  normalizeSettings,
  saveVault,
  upsertAccountFromAuthJson
} from "../electron/core/vault";
import { DEFAULT_SETTINGS } from "../electron/core/types";

function makeAuth(accountId: string, email: string, access: string, lastRefresh: string, userId?: string): string {
  const b64url = (obj: unknown) =>
    Buffer.from(JSON.stringify(obj))
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
  const idToken = `${b64url({ alg: "none" })}.${b64url({
    email,
    "https://api.openai.com/auth": {
      chatgpt_account_id: accountId,
      chatgpt_plan_type: "plus",
      ...(userId ? { chatgpt_user_id: userId } : {})
    }
  })}.sig`;

  return JSON.stringify({
    auth_mode: "chatgpt",
    last_refresh: lastRefresh,
    tokens: { account_id: accountId, id_token: idToken, access_token: access, refresh_token: `rt_${accountId}` }
  });
}

describe("vault & atomic switcher", () => {
  it("adds batch placeholder slots and links one via auth JSON", () => {
    const { added, accounts } = addPlaceholderAccounts([], [
      { label: "Konto 1", email: "one@example.test" },
      { label: "Konto 2" },
      { label: "Konto 3" }
    ]);
    expect(added).toBe(3);
    expect(accounts.every((a) => a.rawAuthJson === null)).toBe(true);

    const auth = makeAuth("acct_1", "one@example.test", "at_1", "2026-12-28T10:00:00Z");
    const linked = upsertAccountFromAuthJson(accounts, auth, { targetSlotId: accounts[0].id });
    expect(linked.accounts).toHaveLength(3);
    expect(linked.account.label).toBe("Konto 1");
    expect(linked.account.rawAuthJson).toBe(auth);
  });

  it("saves vault with 0600 on POSIX and syncs live tokens before switch", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orch-vault-test-"));
    try {
      const vaultPath = path.join(dir, "vault.json");
      const authPath = path.join(dir, "auth.json");

      const oldA = makeAuth("acct_a", "a@example.test", "at_old", "2026-12-01T10:00:00Z");
      const rotatedA = makeAuth("acct_a", "a@example.test", "at_rotated", "2026-12-05T10:00:00Z");
      const dataB = makeAuth("acct_b", "b@example.test", "at_b", "2026-12-02T10:00:00Z");

      let accs = upsertAccountFromAuthJson([], oldA, { preferredLabel: "A" }).accounts;
      const b = upsertAccountFromAuthJson(accs, dataB, { preferredLabel: "B" });
      accs = b.accounts;

      fs.writeFileSync(authPath, rotatedA, "utf8");
      const after = switchToAccount(b.account.id, accs, authPath);

      expect(after[0].rawAuthJson).toBe(rotatedA);
      expect(fs.readFileSync(authPath, "utf8")).toBe(dataB);

      saveVault({ accounts: after, claudeAccounts: [], settings: DEFAULT_SETTINGS }, vaultPath);
      if (process.platform !== "win32") {
        const mode = fs.statSync(vaultPath).mode & 0o777;
        expect(mode).toBe(0o600);
      }
      expect(loadVault(vaultPath).accounts).toHaveLength(2);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("keeps separate members of the same Team workspace (shared account_id)", () => {
    const a = makeAuth("ws_team", "a@example.test", "at_a", "2026-12-28T10:00:00Z", "user-a");
    const b = makeAuth("ws_team", "b@example.test", "at_b", "2026-12-28T10:05:00Z", "user-b");
    const first = upsertAccountFromAuthJson([], a, { preferredLabel: "A" });
    const second = upsertAccountFromAuthJson(first.accounts, b, { preferredLabel: "B" });
    expect(second.accounts).toHaveLength(2);
    expect(second.accounts.map((x) => x.label)).toEqual(["A", "B"]);
    expect(second.alreadyLinked).toBe(false);
  });

  it("keeps the same person in personal and Team workspaces apart", () => {
    const personal = makeAuth("ws_personal", "a@example.test", "at_p", "2026-12-28T10:00:00Z", "user-a");
    const team = makeAuth("ws_team", "a@example.test", "at_t", "2026-12-28T10:05:00Z", "user-a");
    const first = upsertAccountFromAuthJson([], personal);
    expect(upsertAccountFromAuthJson(first.accounts, team).accounts).toHaveLength(2);
  });

  it("never overwrites a slot linked to another account and flags re-logins of an existing one", () => {
    const a = makeAuth("ws_team", "a@example.test", "at_a", "2026-12-28T10:00:00Z", "user-a");
    const a2 = makeAuth("ws_team", "a@example.test", "at_a2", "2026-12-28T11:00:00Z", "user-a");
    const b = makeAuth("ws_team", "b@example.test", "at_b", "2026-12-28T10:05:00Z", "user-b");
    const first = upsertAccountFromAuthJson([], a, { preferredLabel: "A" });

    const intoA = upsertAccountFromAuthJson(first.accounts, b, { targetSlotId: first.account.id, preferredLabel: "B" });
    expect(intoA.accounts).toHaveLength(2);
    expect(intoA.accounts[0].rawAuthJson).toBe(a);

    const again = upsertAccountFromAuthJson(intoA.accounts, a2, { preferredLabel: "Nowe" });
    expect(again.alreadyLinked).toBe(true);
    expect(again.accounts).toHaveLength(2);
    expect(again.account.label).toBe("A");
    expect(again.account.rawAuthJson).toBe(a2);
  });

  it("migrates legacy refreshInterval and sortMode safely", () => {
    expect(normalizeSettings({ refreshInterval: "fiveMinutes" }).refreshPolicy).toBe("onReset");
    expect(normalizeSettings({ refreshInterval: "manual" }).refreshPolicy).toBe("manual");
    expect(normalizeSettings({ sortMode: "recommended" }).sortMode).toBe("soonestReset");
    expect(normalizeSettings({ sortMode: "alphabetical" }).sortMode).toBe("alphabetical");
  });

  it("migrates legacy base64 rawAuthJSON vault entries", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orch-legacy-vault-"));
    try {
      const vaultPath = path.join(dir, "vault.json");
      const rawAuth = makeAuth("acct_leg", "leg@example.test", "at_leg", "2026-12-01T10:00:00Z");
      fs.writeFileSync(vaultPath, JSON.stringify({
        accounts: [{
          id: "legacy-1",
          label: "Legacy",
          email: "leg@example.test",
          accountId: "acct_leg",
          planType: "plus",
          rawAuthJSON: Buffer.from(rawAuth).toString("base64"),
          warmupEnabled: true,
          addedAt: "2026-12-01T10:00:00Z"
        }],
        settings: { refreshInterval: "fiveMinutes" }
      }), "utf8");

      const loaded = loadVault(vaultPath);
      expect(loaded.accounts).toHaveLength(1);
      expect(loaded.accounts[0].rawAuthJson).toBe(rawAuth);
      expect(loaded.settings.refreshPolicy).toBe("onReset");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
