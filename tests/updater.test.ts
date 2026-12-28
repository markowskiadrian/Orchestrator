import { describe, expect, it } from "vitest";
import { checkGitHubLatestRelease, compareSemver, isNewerVersion } from "../electron/core/updater";

describe("updater", () => {
  it("compares semantic versions properly", () => {
    expect(compareSemver("0.2.0", "0.2.0")).toBe(0);
    expect(compareSemver("v0.3.0", "0.2.9")).toBeGreaterThan(0);
    expect(isNewerVersion("0.2.0", "v0.2.1")).toBe(true);
    expect(isNewerVersion("0.3.0", "0.2.9")).toBe(false);
  });

  it("reports update available when GitHub latest release is newer", async () => {
    const mockFetch = async () =>
      new Response(JSON.stringify({
        tag_name: "v0.3.0",
        html_url: "https://github.com/markowskiadrian/Orchestrator/releases/tag/v0.3.0",
        body: "Desktop widget and forecast."
      }), { status: 200 });

    const state = await checkGitHubLatestRelease("0.2.0", false, mockFetch as unknown as typeof fetch);
    expect(state.status).toBe("available");
    expect(state.latestVersion).toBe("0.3.0");
  });

  it("treats 404 (no releases yet) as up to date", async () => {
    const mockFetch = async () => new Response("", { status: 404 });
    const state = await checkGitHubLatestRelease("0.2.0", false, mockFetch as unknown as typeof fetch);
    expect(state.status).toBe("upToDate");
  });
});
