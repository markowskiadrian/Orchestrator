import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { buildCliEnv, resolveCli } from "./cli-resolver";
import type { AntigravityBucket, AntigravityGroup, AntigravitySnapshot } from "./types";

const execFileAsync = promisify(execFile);

export async function fetchAntigravityUsage(): Promise<AntigravitySnapshot> {
  const agyPath = resolveCli("agy");
  if (!agyPath) {
    return {
      status: "cliMissing",
      description: null,
      groups: [],
      rawOutput: null,
      errorMessage: "Nie znaleziono CLI agy w systemie.",
      fetchedAt: new Date().toISOString()
    };
  }

  try {
    const { stdout, stderr } = await execFileAsync(agyPath, ["usage", "--json"], {
      env: buildCliEnv(),
      timeout: 20_000,
      maxBuffer: 512 * 1024,
      windowsHide: true
    });
    return parseAntigravityOutput(stdout, stderr);
  } catch (error) {
    const err = error as { stdout?: string; stderr?: string; message?: string };
    const stdout = err.stdout || "";
    const stderr = err.stderr || "";
    const combined = `${stdout}\n${stderr}`.trim();

    if (looksSignedOut(combined)) {
      return {
        status: "signedOut",
        description: null,
        groups: [],
        rawOutput: combined || null,
        errorMessage: null,
        fetchedAt: new Date().toISOString()
      };
    }

    // Fallback to plain tabular output if a CLI build rejects --json.
    try {
      const fallback = await execFileAsync(agyPath, ["usage"], {
        env: buildCliEnv(),
        timeout: 20_000,
        maxBuffer: 512 * 1024,
        windowsHide: true
      });
      return parseAntigravityOutput(fallback.stdout, fallback.stderr);
    } catch {
      return {
        status: "error",
        description: null,
        groups: [],
        rawOutput: combined || null,
        errorMessage: err.message || "Nie udało się odczytać limitów Antigravity.",
        fetchedAt: new Date().toISOString()
      };
    }
  }
}

export function looksSignedOut(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    lower.includes("please sign in") ||
    lower.includes("not signed in") ||
    lower.includes("not logged in") ||
    lower.includes("launch the cli without arguments to sign in")
  );
}

export function normalizeAntigravityGroupName(name: string): string {
  const lower = name.toLowerCase();
  if (lower.includes("gemini")) return "Gemini";
  if (lower.includes("claude") || lower.includes("gpt") || lower.includes("3p")) return "Claude / GPT";
  return name.trim() || "Other";
}

/** Parses the live `agy usage --json` schema (`command.data.groups[].buckets[]`) with a plain-text fallback. */
export function parseAntigravityOutput(
  stdout: string,
  stderr: string = "",
  fetchedAt: Date = new Date()
): AntigravitySnapshot {
  const combined = [stdout, stderr].map((s) => s.trim()).filter(Boolean).join("\n");
  const timestamp = fetchedAt.toISOString();

  if (looksSignedOut(combined)) {
    return {
      status: "signedOut",
      description: null,
      groups: [],
      rawOutput: combined || null,
      errorMessage: null,
      fetchedAt: timestamp
    };
  }

  const trimmedOut = stdout.trim();
  if (trimmedOut) {
    try {
      const root = JSON.parse(trimmedOut) as Record<string, unknown>;
      const command = isRecord(root.command) ? root.command : null;
      const data = isRecord(command?.data) ? command.data : isRecord(root.data) ? root.data : root;
      const description = typeof data.description === "string" ? data.description : null;
      const rawGroups = Array.isArray(data.groups) ? data.groups : [];

      const groups: AntigravityGroup[] = [];
      for (const rawGroup of rawGroups) {
        if (!isRecord(rawGroup)) continue;
        const name = normalizeAntigravityGroupName(typeof rawGroup.name === "string" ? rawGroup.name : "Other");
        const rawBuckets = Array.isArray(rawGroup.buckets) ? rawGroup.buckets : [];

        const buckets: AntigravityBucket[] = rawBuckets
          .filter(isRecord)
          .map((bucket, idx) => {
            const fraction = typeof bucket.remaining_fraction === "number"
              ? bucket.remaining_fraction
              : null;
            const remainingPercent = fraction !== null
              ? Math.max(0, Math.min(100, fraction * 100))
              : typeof bucket.remaining_percent === "number"
                ? Math.max(0, Math.min(100, bucket.remaining_percent))
                : null;
            const windowRaw = typeof bucket.window === "string" ? bucket.window.toLowerCase() : "";
            const windowKind: AntigravityBucket["window"] =
              windowRaw === "5h" ? "5h" : windowRaw === "weekly" ? "weekly" : "other";
            const resetAt = typeof bucket.reset_time === "string" && bucket.reset_time.trim()
              ? bucket.reset_time
              : typeof bucket.reset_at === "string" && bucket.reset_at.trim()
                ? bucket.reset_at
                : null;

            return {
              id: typeof bucket.id === "string" ? bucket.id : `${name}-${idx}`,
              label: typeof bucket.name === "string" ? bucket.name : windowKind === "5h" ? "Okno 5 godz." : "Tydzień",
              window: windowKind,
              remainingPercent,
              resetAt,
              resetLabel: null,
              description: typeof bucket.description === "string" ? bucket.description : null
            };
          });

        if (buckets.length > 0) {
          groups.push({ name, description: null, buckets });
        }
      }

      if (groups.length > 0) {
        return {
          status: "connected",
          description,
          groups,
          rawOutput: typeof root.response === "string" && root.response.trim() ? root.response.trim() : trimmedOut,
          errorMessage: null,
          fetchedAt: timestamp
        };
      }

      // If `response` contains TSV lines from agy, fall through to plain text parser.
      if (typeof root.response === "string" && root.response.trim()) {
        return parsePlainText(root.response, timestamp);
      }
    } catch {
      // Non-JSON output falls through to plain-text parsing below.
    }
  }

  return parsePlainText(combined, timestamp);
}

function parsePlainText(text: string, fetchedAt: string): AntigravitySnapshot {
  const clean = text
    .replace(/\r/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏].*?Fetching usage\.*/gi, "").trim())
    .filter((line) => line.length > 0 && line.toLowerCase() !== "quota:");

  const groupMap = new Map<string, AntigravityBucket[]>();

  for (const [idx, line] of clean.entries()) {
    const pctMatch = line.match(/(\d+(?:[.,]\d+)?)\s*%/);
    if (!pctMatch) continue;
    const pct = Number(pctMatch[1].replace(",", "."));
    if (!Number.isFinite(pct)) continue;

    const parts = line.includes("\t")
      ? line.split("\t").map((p) => p.trim())
      : line.split(/\s{2,}/).map((p) => p.trim());

    const groupName = normalizeAntigravityGroupName(parts[0] || "Other");
    const bucketName = parts[1] || "Limit";
    const resetLabel = parts[3] && parts[3].trim() ? parts[3].trim() : null;
    const lowerBucket = bucketName.toLowerCase();
    const windowKind: AntigravityBucket["window"] =
      lowerBucket.includes("5") || lowerBucket.includes("five")
        ? "5h"
        : lowerBucket.includes("week")
          ? "weekly"
          : "other";

    const list = groupMap.get(groupName) ?? [];
    list.push({
      id: `${groupName}-${idx}`,
      label: bucketName,
      window: windowKind,
      remainingPercent: Math.max(0, Math.min(100, pct)),
      resetAt: resetLabel && !Number.isNaN(Date.parse(resetLabel)) ? resetLabel : null,
      resetLabel: resetLabel && Number.isNaN(Date.parse(resetLabel)) ? resetLabel : null,
      description: null
    });
    groupMap.set(groupName, list);
  }

  const groups: AntigravityGroup[] = [...groupMap.entries()].map(([name, buckets]) => ({
    name,
    description: null,
    buckets
  }));

  return {
    status: "connected",
    description: null,
    groups,
    rawOutput: clean.join("\n") || null,
    errorMessage: null,
    fetchedAt
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
