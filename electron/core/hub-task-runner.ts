import { spawn } from "node:child_process";
import fs from "node:fs";
import { buildCliEnv, resolveCli } from "./cli-resolver";
import type { HubTaskTargetAgent } from "./hub-types";

const MAX_CAPTURE_BYTES = 16 * 1024;
const DEFAULT_TIMEOUT_MS = 300_000;

function cliBinaryName(agent: HubTaskTargetAgent): "codex" | "claude" | "agy" {
  if (agent === "antigravity") return "agy";
  return agent;
}

export function detectAvailableTaskClis(): HubTaskTargetAgent[] {
  const found: HubTaskTargetAgent[] = [];
  if (resolveCli("codex")) found.push("codex");
  if (resolveCli("claude")) found.push("claude");
  if (resolveCli("agy")) found.push("antigravity");
  return found;
}

export interface RunDelegatedTaskOptions {
  agent: HubTaskTargetAgent;
  prompt: string;
  workingDir: string;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface RunDelegatedTaskResult {
  ok: boolean;
  outputSummary: string;
  errorMessage?: string;
}

function buildCliArgs(agent: HubTaskTargetAgent, prompt: string): string[] {
  if (agent === "codex") {
    return ["exec", "--skip-git-repo-check", prompt];
  }
  if (agent === "claude") {
    return ["-p", prompt];
  }
  return ["--print", prompt];
}

function appendCapped(current: Buffer, chunk: Buffer): Buffer {
  if (current.length >= MAX_CAPTURE_BYTES) return current;
  const remaining = MAX_CAPTURE_BYTES - current.length;
  return Buffer.concat([current, chunk.subarray(0, remaining)]);
}

function summarizeOutput(stdout: string, stderr: string): string {
  const primary = stdout.trim() || stderr.trim();
  if (!primary) return "Completed with no output.";
  return primary.length > 1500 ? `${primary.slice(0, 1497)}...` : primary;
}

export async function runDelegatedTask(options: RunDelegatedTaskOptions): Promise<RunDelegatedTaskResult> {
  const trimmedDir = options.workingDir.trim();
  if (!trimmedDir) {
    return { ok: false, outputSummary: "", errorMessage: "No workspace folder selected." };
  }
  try {
    if (!fs.statSync(trimmedDir).isDirectory()) {
      return { ok: false, outputSummary: "", errorMessage: "Workspace path is not a directory." };
    }
  } catch {
    return { ok: false, outputSummary: "", errorMessage: "Workspace folder does not exist." };
  }

  const binName = cliBinaryName(options.agent);
  const binPath = resolveCli(binName);
  if (!binPath) {
    return {
      ok: false,
      outputSummary: "",
      errorMessage: `CLI "${binName}" is not installed on this machine.`
    };
  }

  const args = buildCliArgs(options.agent, options.prompt);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return new Promise<RunDelegatedTaskResult>((resolve) => {
    let stdoutBuf: Buffer = Buffer.alloc(0);
    let stderrBuf: Buffer = Buffer.alloc(0);
    let settled = false;
    let timedOut = false;
    let aborted = false;

    const child = spawn(binPath, args, {
      cwd: trimmedDir,
      env: buildCliEnv(),
      shell: false,
      stdio: ["ignore", "pipe", "pipe"]
    });

    const finish = (result: RunDelegatedTaskResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (options.signal) options.signal.removeEventListener("abort", onAbort);
      resolve(result);
    };

    const killChild = () => {
      try { child.kill("SIGTERM"); } catch { /* ignore */ }
      setTimeout(() => {
        if (!settled) {
          try { child.kill("SIGKILL"); } catch { /* ignore */ }
        }
      }, 2_000).unref?.();
    };

    const onAbort = () => {
      aborted = true;
      killChild();
    };

    const timer = setTimeout(() => {
      timedOut = true;
      killChild();
    }, timeoutMs);
    timer.unref?.();

    if (options.signal) {
      if (options.signal.aborted) {
        onAbort();
      } else {
        options.signal.addEventListener("abort", onAbort, { once: true });
      }
    }

    child.stdout?.on("data", (chunk: Buffer) => {
      stdoutBuf = appendCapped(stdoutBuf, chunk);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderrBuf = appendCapped(stderrBuf, chunk);
    });

    child.once("error", (err) => {
      finish({
        ok: false,
        outputSummary: "",
        errorMessage: err.message
      });
    });

    child.once("close", (code) => {
      const stdout = stdoutBuf.toString("utf8");
      const stderr = stderrBuf.toString("utf8");
      if (aborted) {
        finish({ ok: false, outputSummary: summarizeOutput(stdout, stderr), errorMessage: "Task canceled." });
        return;
      }
      if (timedOut) {
        finish({
          ok: false,
          outputSummary: summarizeOutput(stdout, stderr),
          errorMessage: `Task timed out after ${Math.round(timeoutMs / 1000)}s.`
        });
        return;
      }
      if (code === 0) {
        finish({ ok: true, outputSummary: summarizeOutput(stdout, stderr) });
        return;
      }
      const errLine = stderr.trim().split("\n").filter(Boolean).pop() ?? `Exit code ${code}`;
      finish({
        ok: false,
        outputSummary: summarizeOutput(stdout, stderr),
        errorMessage: errLine.slice(0, 400)
      });
    });
  });
}
