import { constants, existsSync, accessSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export function getSearchDirectories(platform: NodeJS.Platform = process.platform): string[] {
  const home = os.homedir();
  const dirs: string[] = [];

  for (const entry of (process.env.PATH || "").split(path.delimiter)) {
    const trimmed = entry.trim();
    if (trimmed) dirs.push(path.normalize(trimmed));
  }

  if (platform === "win32") {
    const appData = process.env.APPDATA || path.join(home, "AppData", "Roaming");
    const localAppData = process.env.LOCALAPPDATA || path.join(home, "AppData", "Local");
    const programFiles = process.env.ProgramFiles || "C:\\Program Files";
    dirs.push(
      path.join(home, ".local", "bin"),
      path.join(appData, "npm"),
      path.join(localAppData, "Programs", "Antigravity"),
      path.join(localAppData, "Programs", "codex"),
      path.join(localAppData, "Microsoft", "WinGet", "Links"),
      path.join(programFiles, "nodejs")
    );
  } else {
    dirs.push(
      path.join(home, ".local", "bin"),
      "/opt/homebrew/bin",
      "/usr/local/bin",
      "/usr/bin",
      "/bin",
      path.join(home, ".volta", "bin"),
      path.join(home, ".npm-global", "bin")
    );
  }

  return [...new Set(dirs)];
}

export function resolveCli(name: "codex" | "claude" | "agy", platform: NodeJS.Platform = process.platform): string | null {
  const dirs = getSearchDirectories(platform);
  const extensions = platform === "win32" ? [".exe", ".cmd", ".bat", ""] : [""];
  const candidates: string[] = [];

  if (name === "codex" && platform === "darwin") {
    candidates.push("/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex");
  }

  for (const dir of dirs) {
    for (const ext of extensions) {
      candidates.push(path.join(dir, `${name}${ext}`));
    }
  }

  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue;
    if (platform === "win32") return candidate;
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      continue;
    }
  }
  return null;
}

export function buildCliEnv(extra: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  const home = os.homedir();
  const dirs = getSearchDirectories();
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HOME: process.env.HOME || home,
    USERPROFILE: process.env.USERPROFILE || home,
    PATH: dirs.join(path.delimiter),
    ...extra
  };
  return env;
}
