import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { buildCliEnv, resolveCli } from "./cli-resolver";
import { getCodexAuthPath } from "./switcher";
import { writeFileSecureAtomic } from "./vault";
import type { CodexAccount } from "./types";

export interface OAuthLoginResult {
  rawAuthJson: string;
}

export interface WarmupResult {
  succeeded: boolean;
  message: string;
  updatedAuthJson: string | null;
}

/**
 * Waits until outbound TCP connectivity to chatgpt.com:443 succeeds after a system wake.
 * Uses fast IPv4/IPv6 Happy Eyeballs fallback so DarkWake Wi-Fi hiccups don't burn the probe.
 */
export async function waitForNetworkReady(options: {
  host?: string;
  port?: number;
  timeoutMs?: number;
  probeTimeoutMs?: number;
  retryDelayMs?: number;
  shouldStop?: () => boolean;
} = {}): Promise<{ ok: boolean; lastError: string | null }> {
  const {
    host = "chatgpt.com",
    port = 443,
    timeoutMs = 45_000,
    probeTimeoutMs = 5_000,
    retryDelayMs = 2_000,
    shouldStop
  } = options;

  const deadline = Date.now() + timeoutMs;
  let lastError: string | null = null;
  while (Date.now() < deadline) {
    if (shouldStop?.()) return { ok: false, lastError: "aborted" };
    const probe = await probeTcp(host, port, probeTimeoutMs);
    if (probe.ok) return { ok: true, lastError: null };
    lastError = probe.error;
    const remaining = deadline - Date.now();
    if (remaining <= 0 || shouldStop?.()) return { ok: false, lastError };
    await new Promise((resolve) => setTimeout(resolve, Math.min(retryDelayMs, remaining)));
  }
  return { ok: false, lastError };
}

function probeTcp(host: string, port: number, timeoutMs: number): Promise<{ ok: boolean; error: string | null }> {
  return new Promise((resolve) => {
    let settled = false;
    const socket = net.createConnection({
      host,
      port,
      autoSelectFamily: true,
      autoSelectFamilyAttemptTimeout: 1_000
    });
    const finish = (ok: boolean, error: string | null) => {
      if (settled) return;
      settled = true;
      socket.removeAllListeners();
      try { socket.destroy(); } catch { /* ignore */ }
      resolve({ ok, error });
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(true, null));
    socket.once("timeout", () => finish(false, "ETIMEDOUT"));
    socket.once("error", (err: NodeJS.ErrnoException) => finish(false, err.code || err.message || "error"));
  });
}

/**
 * Runs `codex login` (opens browser OAuth automatically).
 * Uses an isolated CODEX_HOME when linking a secondary account, or the live CODEX_HOME when switching directly.
 */
export async function runCodexOAuthLogin(options: {
  targetMode: "isolated" | "live";
  signal?: AbortSignal;
}): Promise<OAuthLoginResult> {
  const codexPath = resolveCli("codex");
  if (!codexPath) {
    throw new Error("Nie znaleziono CLI codex w systemie. Zainstaluj Codex CLI.");
  }

  const isIsolated = options.targetMode === "isolated";
  const workDir = isIsolated
    ? path.join(os.tmpdir(), `orchestrator-login-${crypto.randomUUID()}`)
    : path.dirname(getCodexAuthPath());
  const authPath = path.join(workDir, "auth.json");

  fs.mkdirSync(workDir, { recursive: true, mode: 0o700 });

  try {
    const exitCode = await spawnWithAbort(
      codexPath,
      ["login"],
      buildCliEnv({ CODEX_HOME: workDir }),
      180_000,
      options.signal
    );

    if (exitCode !== 0) {
      throw new Error("Logowanie OAuth zostało przerwane lub zakończyło się błędem.");
    }

    if (!fs.existsSync(authPath)) {
      throw new Error("Logowanie zakończyło się bez zapisania pliku auth.json.");
    }

    const rawAuthJson = fs.readFileSync(authPath, "utf8");
    return { rawAuthJson };
  } finally {
    if (isIsolated) {
      try { fs.rmSync(workDir, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  }
}

/** Runs an isolated ephemeral prompt so warming up an idle account never disturbs the active session. */
export async function runCodexWarmup(account: CodexAccount): Promise<WarmupResult> {
  if (!account.rawAuthJson) {
    return { succeeded: false, message: "Konto nie jest zalogowane.", updatedAuthJson: null };
  }
  const codexPath = resolveCli("codex");
  if (!codexPath) {
    return { succeeded: false, message: "Brak CLI codex w systemie.", updatedAuthJson: null };
  }

  const tempDir = path.join(os.tmpdir(), `orchestrator-warmup-${crypto.randomUUID()}`);
  const authPath = path.join(tempDir, "auth.json");

  try {
    writeFileSecureAtomic(authPath, account.rawAuthJson);
    const { code, stderr, timedOut } = await spawnCollect(
      codexPath,
      [
        "exec",
        "--ephemeral",
        "--ignore-user-config",
        "--ignore-rules",
        "--skip-git-repo-check",
        "-s",
        "read-only",
        "Reply with ok"
      ],
      buildCliEnv({ CODEX_HOME: tempDir }),
      45_000
    );

    let updatedAuthJson: string | null = null;
    try {
      const after = fs.readFileSync(authPath, "utf8");
      if (after !== account.rawAuthJson) updatedAuthJson = after;
    } catch { /* ignore */ }

    if (timedOut) {
      return { succeeded: false, message: "Przekroczono czas (45 s).", updatedAuthJson };
    }
    if (code === 0) {
      return { succeeded: true, message: "Rozgrzane", updatedAuthJson };
    }
    const lastLine = stderr.trim().split("\n").filter(Boolean).pop() ?? `kod ${code}`;
    return { succeeded: false, message: lastLine, updatedAuthJson };
  } catch (error) {
    return {
      succeeded: false,
      message: error instanceof Error ? error.message : String(error),
      updatedAuthJson: null
    };
  } finally {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

function spawnWithAbort(
  command: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      env,
      stdio: "ignore",
      shell: process.platform === "win32",
      windowsHide: false
    });

    const onAbort = () => {
      try { child.kill(); } catch { /* ignore */ }
      reject(new Error("Logowanie anulowane."));
    };

    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* ignore */ }
      reject(new Error("Logowanie OAuth przekroczyło limit czasu (3 min)."));
    }, timeoutMs);

    signal?.addEventListener("abort", onAbort, { once: true });

    child.once("error", (err) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      reject(err);
    });

    child.once("exit", (code) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      resolve(code ?? 1);
    });
  });
}

function spawnCollect(
  command: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  timeoutMs: number
): Promise<{ code: number; stderr: string; timedOut: boolean }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      env,
      stdio: ["ignore", "ignore", "pipe"],
      shell: process.platform === "win32",
      windowsHide: true
    });

    let stderr = "";
    let timedOut = false;

    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });

    let killTimer: NodeJS.Timeout | null = null;
    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill("SIGTERM"); } catch { /* ignore */ }
      killTimer = setTimeout(() => {
        try { child.kill("SIGKILL"); } catch { /* ignore */ }
      }, 5_000);
    }, timeoutMs);

    const clearTimers = () => {
      clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
    };

    child.once("error", (err) => {
      clearTimers();
      reject(err);
    });

    child.once("exit", (code) => {
      clearTimers();
      resolve({ code: code ?? 1, stderr, timedOut });
    });
  });
}
