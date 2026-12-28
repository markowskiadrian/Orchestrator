import type { AppUpdateState } from "./types";

const GITHUB_RELEASES_API = "https://api.github.com/repos/markowskiadrian/Orchestrator/releases/latest";
export const GITHUB_RELEASES_PAGE = "https://github.com/markowskiadrian/Orchestrator/releases";

export function createInitialUpdateState(currentVersion: string, canAutoInstall: boolean): AppUpdateState {
  return {
    status: "idle",
    currentVersion,
    latestVersion: null,
    releaseUrl: null,
    releaseNotes: null,
    progress: null,
    canAutoInstall,
    errorMessage: null,
    checkedAt: null
  };
}

export function normalizeVersion(raw: string): string {
  return raw.trim().replace(/^v/i, "").split("-")[0];
}

/** Returns > 0 if `a > b`, < 0 if `a < b`, 0 if equal. */
export function compareSemver(a: string, b: string): number {
  const pa = normalizeVersion(a).split(".").map((n) => Number.parseInt(n, 10) || 0);
  const pb = normalizeVersion(b).split(".").map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i += 1) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da !== db) return da - db;
  }
  return 0;
}

export function isNewerVersion(current: string, latest: string): boolean {
  return compareSemver(latest, current) > 0;
}

export async function checkGitHubLatestRelease(
  currentVersion: string,
  canAutoInstall: boolean,
  fetchImpl: typeof fetch = fetch,
  now: Date = new Date()
): Promise<AppUpdateState> {
  const response = await fetchImpl(GITHUB_RELEASES_API, {
    method: "GET",
    headers: {
      Accept: "application/vnd.github+json",
      "User-Agent": `Orchestrator/${currentVersion}`
    },
    signal: AbortSignal.timeout(15_000)
  });

  // No published releases yet on GitHub is treated as up to date rather than an error.
  if (response.status === 404) {
    return {
      status: "upToDate",
      currentVersion,
      latestVersion: currentVersion,
      releaseUrl: GITHUB_RELEASES_PAGE,
      releaseNotes: null,
      progress: null,
      canAutoInstall,
      errorMessage: null,
      checkedAt: now.toISOString()
    };
  }

  if (!response.ok) {
    throw new Error(`GitHub API returned HTTP ${response.status}`);
  }

  const data = (await response.json()) as {
    tag_name?: string;
    html_url?: string;
    body?: string;
  };

  const tag = typeof data.tag_name === "string" ? data.tag_name.trim() : "";
  const latestVersion = tag ? normalizeVersion(tag) : currentVersion;
  const available = tag ? isNewerVersion(currentVersion, latestVersion) : false;

  return {
    status: available ? "available" : "upToDate",
    currentVersion,
    latestVersion,
    releaseUrl: typeof data.html_url === "string" ? data.html_url : GITHUB_RELEASES_PAGE,
    releaseNotes: typeof data.body === "string" && data.body.trim() ? data.body.trim().slice(0, 600) : null,
    progress: null,
    canAutoInstall,
    errorMessage: null,
    checkedAt: now.toISOString()
  };
}
