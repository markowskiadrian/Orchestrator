import { describe, expect, it } from "vitest";
import {
  decryptEnvelope,
  deriveHubKeys,
  encryptEnvelope,
  formatInviteCode,
  generateRoomKey,
  hashRoomPassword,
  normalizeRoomKey,
  parseInviteCode,
  verifyAuthToken,
  verifyRoomPassword
} from "../electron/core/hub-crypto";

describe("hub-crypto", () => {
  it("generates and normalizes Crockford room keys", () => {
    const key = generateRoomKey();
    expect(key).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
    const spaced = key.toLowerCase().replace(/-/g, " ");
    expect(normalizeRoomKey(spaced)).toBe(key);
    expect(() => normalizeRoomKey("short")).toThrow();
  });

  it("derives stable auth tokens and rejects mismatches safely", () => {
    const keyA = generateRoomKey();
    const keyB = generateRoomKey();
    const a1 = deriveHubKeys(keyA);
    const a2 = deriveHubKeys(keyA.replace(/-/g, "").toLowerCase());
    const b = deriveHubKeys(keyB);

    expect(a1.authToken).toBe(a2.authToken);
    expect(verifyAuthToken(a1.authToken, a2.authToken)).toBe(true);
    expect(verifyAuthToken(b.authToken, a1.authToken)).toBe(false);
    expect(verifyAuthToken(undefined, a1.authToken)).toBe(false);
  });

  it("encrypts and decrypts payloads with AES-256-GCM and rejects wrong keys or tampering", () => {
    const keyA = deriveHubKeys(generateRoomKey());
    const keyB = deriveHubKeys(generateRoomKey());
    const payload = { text: "Auth refactor started", branch: "feat/auth", files: ["src/auth.ts"] };

    const env = encryptEnvelope(payload, keyA.encKey);
    expect(decryptEnvelope<typeof payload>(env, keyA.encKey)).toEqual(payload);
    expect(() => decryptEnvelope(env, keyB.encKey)).toThrow();

    const tampered = { ...env, data: `${env.data.slice(0, -2)}AA` };
    expect(() => decryptEnvelope(tampered, keyA.encKey)).toThrow();
  });

  it("formats and parses orch://, http://, https:// and host:port invites", () => {
    const key = generateRoomKey();
    const invite = formatInviteCode("192.168.1.42", 47821, key);
    expect(invite).toBe(`orch://192.168.1.42:47821#${key}`);
    expect(parseInviteCode(invite)).toEqual({
      hostUrl: "http://192.168.1.42:47821",
      roomKey: key
    });

    const httpsInvite = formatInviteCode("https://hub.example.local/team/", 443, key);
    expect(parseInviteCode(httpsInvite)).toEqual({
      hostUrl: "https://hub.example.local/team",
      roomKey: key
    });

    expect(parseInviteCode("10.0.0.5:47821", key)).toEqual({
      hostUrl: "http://10.0.0.5:47821",
      roomKey: key
    });

    expect(() => parseInviteCode("ftp://10.0.0.5:21", key)).toThrow();
    expect(() => parseInviteCode("orch://10.0.0.5:47821")).toThrow();
  });

  it("hashes and verifies optional room passwords with salted scrypt", () => {
    const rec = hashRoomPassword("tajne-haslo-123");
    expect(rec.salt).toHaveLength(32);
    expect(rec.hash).toHaveLength(64);
    expect(verifyRoomPassword("tajne-haslo-123", rec)).toBe(true);
    expect(verifyRoomPassword("zle-haslo", rec)).toBe(false);
    expect(verifyRoomPassword("", rec)).toBe(false);
    expect(verifyRoomPassword(undefined, rec)).toBe(false);
    expect(verifyRoomPassword(undefined, null)).toBe(true);
  });
});
