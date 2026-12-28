import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { HubManager } from "../electron/core/hub-manager";

const tempDirs: string[] = [];
const managers: HubManager[] = [];

afterEach(async () => {
  while (managers.length > 0) {
    await managers.pop()!.dispose();
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("HubManager auto-approve safeguards", () => {
  it("requires valid workspace directory and exact confirmation phrase, and wipes trust on disconnect", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orch-trust-"));
    tempDirs.push(dir);
    let workspaceDir = "";

    const manager = new HubManager({
      mcpBundleSourcePath: path.join(dir, "missing.cjs"),
      getPeerName: () => "Adrian",
      getWorkspaceDir: () => workspaceDir,
      onStateChange: () => {},
      vaultPath: path.join(dir, "vault.json")
    });
    managers.push(manager);

    const hosted = await manager.startHost({ roomName: "Guard Test", port: 0 });
    expect(hosted.ok).toBe(true);

    // Fails without workspace directory.
    expect(
      manager.setPeerAutoApprove({ peerId: "peer-1", enabled: true, confirmationPhrase: "ALLOW" }).ok
    ).toBe(false);

    workspaceDir = dir;

    // Fails without exact confirmation word.
    expect(
      manager.setPeerAutoApprove({ peerId: "peer-1", enabled: true, confirmationPhrase: "yes" }).ok
    ).toBe(false);

    // Succeeds with Polish or English phrase.
    expect(
      manager.setPeerAutoApprove({ peerId: "peer-1", enabled: true, confirmationPhrase: "zezwalam" }).ok
    ).toBe(true);
    expect(manager.getState().trustedAutoApprovePeerIds).toEqual(["peer-1"]);

    // Disconnect wipes all session auto-approvals.
    await manager.disconnect();
    expect(manager.getState().trustedAutoApprovePeerIds).toEqual([]);
  });
});
