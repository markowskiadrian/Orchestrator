import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function isChatGPTRunning(): Promise<boolean> {
  try {
    if (process.platform === "darwin") {
      await execFileAsync("pgrep", ["-x", "ChatGPT"], { timeout: 3000 });
      return true;
    }
    if (process.platform === "win32") {
      const { stdout } = await execFileAsync("tasklist", ["/FI", "IMAGENAME eq ChatGPT.exe", "/NH"], {
        timeout: 3000,
        windowsHide: true
      });
      return stdout.toLowerCase().includes("chatgpt.exe");
    }
  } catch {
    return false;
  }
  return false;
}

async function quitChatGPT(): Promise<void> {
  if (process.platform === "darwin") {
    try {
      await execFileAsync("osascript", ["-e", 'tell application "ChatGPT" to quit'], { timeout: 4000 });
    } catch {
      // Ignore if app is not scriptable or already exiting.
    }
    for (let i = 0; i < 10; i += 1) {
      if (!(await isChatGPTRunning())) return;
      await sleep(250);
    }
    try {
      await execFileAsync("pkill", ["-x", "ChatGPT"], { timeout: 3000 });
    } catch {
      // Ignore if already exited.
    }
    await sleep(250);
  } else if (process.platform === "win32") {
    try {
      await execFileAsync("taskkill", ["/IM", "ChatGPT.exe", "/T", "/F"], {
        timeout: 4000,
        windowsHide: true
      });
    } catch {
      // Ignore if not running.
    }
    await sleep(300);
  }
}

async function relaunchChatGPT(): Promise<void> {
  try {
    if (process.platform === "darwin") {
      await execFileAsync("open", ["-a", "ChatGPT"], { timeout: 4000 });
    } else if (process.platform === "win32") {
      await execFileAsync("cmd.exe", ["/c", "start", "", "ChatGPT"], {
        timeout: 4000,
        windowsHide: true
      });
    }
  } catch {
    // Do not fail the account switch if the desktop app path cannot be reopened.
  }
}

/**
 * Closes the ChatGPT desktop app before replacing auth.json and reopens it afterward,
 * because a running instance can hold stale credentials or block re-login.
 */
export async function withChatGPTRestart<T>(enabled: boolean, action: () => Promise<T>): Promise<T> {
  if (!enabled) return action();

  const wasRunning = await isChatGPTRunning();
  if (wasRunning) {
    await quitChatGPT();
  }

  try {
    return await action();
  } finally {
    if (wasRunning) {
      await sleep(300);
      await relaunchChatGPT();
    }
  }
}
