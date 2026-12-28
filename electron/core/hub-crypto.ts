import crypto from "node:crypto";
import type { EncryptedEnvelope } from "./hub-types";

const CROCKFORD_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const HKDF_SALT = Buffer.from("orchestrator-hub-salt-v1", "utf8");
const HKDF_INFO = Buffer.from("auth-and-enc", "utf8");

export function generateRoomKey(): string {
  const bytes = crypto.randomBytes(10);
  let bits = 0;
  let value = 0;
  let out = "";

  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += CROCKFORD_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  const key = out.slice(0, 16);
  return `${key.slice(0, 4)}-${key.slice(4, 8)}-${key.slice(8, 12)}-${key.slice(12, 16)}`;
}

export function normalizeRoomKey(raw: string): string {
  const cleaned = raw.trim().toUpperCase().replace(/[\s-]+/g, "");
  if (cleaned.length < 8) {
    throw new Error("Room key must be at least 8 characters long.");
  }
  if (cleaned.length === 16) {
    return `${cleaned.slice(0, 4)}-${cleaned.slice(4, 8)}-${cleaned.slice(8, 12)}-${cleaned.slice(12, 16)}`;
  }
  return cleaned;
}

export function deriveHubKeys(roomKey: string): { authToken: string; encKey: Buffer } {
  const canonical = normalizeRoomKey(roomKey).replace(/-/g, "");
  const derived = Buffer.from(
    crypto.hkdfSync("sha256", Buffer.from(canonical, "utf8"), HKDF_SALT, HKDF_INFO, 64)
  );
  return {
    authToken: derived.subarray(0, 32).toString("hex"),
    encKey: derived.subarray(32, 64)
  };
}

export interface PasswordHashRecord {
  salt: string;
  hash: string;
}

export function hashRoomPassword(password: string): PasswordHashRecord {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 32).toString("hex");
  return { salt, hash };
}

export function verifyRoomPassword(
  password: string | undefined,
  record: PasswordHashRecord | null
): boolean {
  if (!record) return true;
  if (typeof password !== "string" || !password) return false;
  try {
    const derived = crypto.scryptSync(password, record.salt, 32);
    const expected = Buffer.from(record.hash, "hex");
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function verifyAuthToken(provided: string | undefined, expected: string): boolean {
  if (!provided || !expected) return false;
  const hashA = crypto.createHash("sha256").update(provided, "utf8").digest();
  const hashB = crypto.createHash("sha256").update(expected, "utf8").digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export function encryptEnvelope(payload: unknown, encKey: Buffer): EncryptedEnvelope {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encKey, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), "utf8");
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    v: 1,
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    data: encrypted.toString("base64")
  };
}

export function decryptEnvelope<T>(envelope: unknown, encKey: Buffer): T {
  if (!envelope || typeof envelope !== "object" || Array.isArray(envelope)) {
    throw new Error("Invalid encrypted payload envelope.");
  }
  const env = envelope as Partial<EncryptedEnvelope>;
  if (
    env.v !== 1 ||
    typeof env.iv !== "string" ||
    typeof env.tag !== "string" ||
    typeof env.data !== "string"
  ) {
    throw new Error("Unsupported encrypted payload format.");
  }

  try {
    const iv = Buffer.from(env.iv, "base64");
    const tag = Buffer.from(env.tag, "base64");
    const data = Buffer.from(env.data, "base64");
    if (iv.length !== 12 || tag.length !== 16) {
      throw new Error("Invalid cipher metadata length.");
    }
    const decipher = crypto.createDecipheriv("aes-256-gcm", encKey, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
    return JSON.parse(decrypted) as T;
  } catch {
    throw new Error("Could not decrypt message. Check that the room key matches.");
  }
}

export function formatInviteCode(hostOrUrl: string, port: number, roomKey: string): string {
  const key = normalizeRoomKey(roomKey);
  const trimmed = hostOrUrl.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    return `${trimmed.replace(/\/+$/, "")}#${key}`;
  }
  const host = trimmed.includes(":") && !trimmed.startsWith("[") ? `[${trimmed}]` : trimmed;
  return `orch://${host}:${port}#${key}`;
}

export function parseInviteCode(raw: string, fallbackKey?: string): { hostUrl: string; roomKey: string } {
  const input = raw.trim();
  if (!input) {
    throw new Error("Enter an invite code or host address.");
  }

  const hashIdx = input.indexOf("#");
  const basePart = hashIdx >= 0 ? input.slice(0, hashIdx).trim() : input;
  const hashKey = hashIdx >= 0 ? input.slice(hashIdx + 1).trim() : "";
  const rawKey = hashKey || (fallbackKey?.trim() ?? "");

  if (!rawKey) {
    throw new Error("Room key is required.");
  }
  const roomKey = normalizeRoomKey(rawKey);

  let normalizedUrl = basePart;
  if (/^orch:\/\//i.test(normalizedUrl)) {
    normalizedUrl = `http://${normalizedUrl.slice("orch://".length)}`;
  } else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(normalizedUrl)) {
    if (!/^https?:\/\//i.test(normalizedUrl)) {
      throw new Error("Only http://, https://, and orch:// room links are supported.");
    }
  } else {
    normalizedUrl = `http://${normalizedUrl}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(normalizedUrl);
  } catch {
    throw new Error("Invalid host URL or invite code.");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Only http://, https://, and orch:// room links are supported.");
  }
  if (!parsed.hostname) {
    throw new Error("Host address is missing.");
  }

  const origin = `${parsed.protocol}//${parsed.host}`;
  const cleanPath = parsed.pathname && parsed.pathname !== "/" ? parsed.pathname.replace(/\/+$/, "") : "";
  return {
    hostUrl: `${origin}${cleanPath}`,
    roomKey
  };
}
