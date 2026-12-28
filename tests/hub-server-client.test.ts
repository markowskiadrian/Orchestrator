import http from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { HubClient } from "../electron/core/hub-client";
import { generateRoomKey } from "../electron/core/hub-crypto";
import { HubServer } from "../electron/core/hub-server";
import type { HubMessage, HubTaskRequest } from "../electron/core/hub-types";

const servers: HubServer[] = [];
const clients: HubClient[] = [];

afterEach(async () => {
  while (clients.length > 0) {
    await clients.pop()!.disconnect();
  }
  while (servers.length > 0) {
    await servers.pop()!.stop();
  }
});

describe("HubServer & HubClient", () => {
  it("rejects unauthorized requests and delivers encrypted live SSE messages", async () => {
    const key = generateRoomKey();
    const persisted: HubMessage[][] = [];
    const server = new HubServer({
      roomName: "Test Hackathon",
      roomKey: key,
      host: "127.0.0.1",
      port: 0,
      onMessagesChange: (msgs) => persisted.push(msgs)
    });
    servers.push(server);
    const port = await server.start();

    server.registerLocalPeer({
      peerId: "host-1",
      name: "Adrian",
      platform: "darwin",
      agents: ["codex"]
    });

    // Unauthorized request must return 401.
    const status401 = await new Promise<number>((resolve, reject) => {
      const req = http.request(
        { host: "127.0.0.1", port, path: "/v1/messages", method: "GET" },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        }
      );
      req.on("error", reject);
      req.end();
    });
    expect(status401).toBe(401);

    const received: HubMessage[] = [];
    let resolveLive!: (msg: HubMessage) => void;
    const livePromise = new Promise<HubMessage>((resolve) => {
      resolveLive = resolve;
    });

    const client = new HubClient({
      hostUrl: `http://127.0.0.1:${port}`,
      roomKey: key,
      peerId: "win-peer-1",
      peerName: "Kuba",
      platform: "win32",
      agents: ["antigravity"],
      onMessage: (msg) => {
        received.push(msg);
        resolveLive(msg);
      }
    });
    clients.push(client);

    const joined = await client.connect();
    expect(joined.roomName).toBe("Test Hackathon");
    expect(joined.peers.length).toBe(2);

    // Wait briefly for SSE stream registration.
    await new Promise((r) => setTimeout(r, 80));

    const hostMsg = server.addLocalMessage(
      { peerId: "host-1", name: "Adrian", platform: "darwin" },
      { text: "Starting API auth branch", kind: "started", agent: "codex", branch: "feat/auth" }
    );

    const liveMsg = await Promise.race([
      livePromise,
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("SSE timeout")), 2_000))
    ]);

    expect(liveMsg.id).toBe(hostMsg.id);
    expect(liveMsg.text).toBe("Starting API auth branch");
    expect(liveMsg.branch).toBe("feat/auth");

    const clientMsg = await client.sendMessage({
      text: "Working on login UI",
      kind: "started",
      agent: "antigravity",
      branch: "feat/ui"
    });
    expect(clientMsg.senderName).toBe("Kuba");
    expect(server.getMessages().length).toBe(2);
    expect(persisted.length).toBe(2);
    expect(received.length).toBeGreaterThanOrEqual(1);
  });

  it("rejects clients with a mismatched room key", async () => {
    const server = new HubServer({
      roomName: "Locked Room",
      roomKey: generateRoomKey(),
      host: "127.0.0.1",
      port: 0
    });
    servers.push(server);
    const port = await server.start();

    const wrongClient = new HubClient({
      hostUrl: `http://127.0.0.1:${port}`,
      roomKey: generateRoomKey(),
      peerId: "bad-peer",
      peerName: "Eve",
      platform: "linux"
    });
    await expect(wrongClient.connect()).rejects.toThrow();
    await wrongClient.disconnect();
  });

  it("enforces optional room password and lets host remove it", async () => {
    const key = generateRoomKey();
    const server = new HubServer({
      roomName: "Protected Room",
      roomKey: key,
      password: "secret-password",
      host: "127.0.0.1",
      port: 0
    });
    servers.push(server);
    const port = await server.start();

    const noPw = new HubClient({
      hostUrl: `http://127.0.0.1:${port}`,
      roomKey: key,
      peerId: "p1",
      peerName: "Ala",
      platform: "darwin"
    });
    await expect(noPw.connect()).rejects.toMatchObject({
      code: "PASSWORD_REQUIRED"
    });
    await noPw.disconnect();

    const badPw = new HubClient({
      hostUrl: `http://127.0.0.1:${port}`,
      roomKey: key,
      password: "wrong",
      peerId: "p2",
      peerName: "Ala",
      platform: "darwin"
    });
    await expect(badPw.connect()).rejects.toMatchObject({
      code: "INVALID_PASSWORD"
    });
    await badPw.disconnect();

    const goodPw = new HubClient({
      hostUrl: `http://127.0.0.1:${port}`,
      roomKey: key,
      password: "secret-password",
      peerId: "p3",
      peerName: "Ala",
      platform: "darwin"
    });
    clients.push(goodPw);
    const joined = await goodPw.connect();
    expect(joined.hasPassword).toBe(true);

    server.setPassword(null);
    const openClient = new HubClient({
      hostUrl: `http://127.0.0.1:${port}`,
      roomKey: key,
      peerId: "p4",
      peerName: "Ola",
      platform: "win32"
    });
    clients.push(openClient);
    const joinedOpen = await openClient.connect();
    expect(joinedOpen.hasPassword).toBe(false);
  });

  it("delivers delegated tasks via SSE and prevents non-target peers from updating status", async () => {
    const key = generateRoomKey();
    const server = new HubServer({
      roomName: "Task Room",
      roomKey: key,
      host: "127.0.0.1",
      port: 0
    });
    servers.push(server);
    const port = await server.start();

    server.registerLocalPeer({ peerId: "host-1", name: "Adrian", platform: "darwin", availableClis: ["codex"] });

    let resolveTask!: (t: HubTaskRequest) => void;
    const taskPromise = new Promise<HubTaskRequest>((resolve) => {
      resolveTask = resolve;
    });

    const peer = new HubClient({
      hostUrl: `http://127.0.0.1:${port}`,
      roomKey: key,
      peerId: "peer-1",
      peerName: "Kuba",
      platform: "win32",
      availableClis: ["antigravity"],
      onTask: (task) => resolveTask(task)
    });
    clients.push(peer);
    await peer.connect();
    await new Promise((r) => setTimeout(r, 60));

    const created = server.createLocalTask(
      { peerId: "host-1", name: "Adrian", platform: "darwin" },
      { toPeerId: "peer-1", targetAgent: "antigravity", prompt: "Fix header spacing", branch: "feat/ui" }
    );
    expect(created.status).toBe("pending");

    const received = await Promise.race([
      taskPromise,
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("task SSE timeout")), 2_000))
    ]);
    expect(received.id).toBe(created.id);
    expect(received.prompt).toBe("Fix header spacing");

    // Host (requester) must NOT be allowed to self-approve a task meant for peer-1.
    expect(() => server.updateLocalTaskStatus("host-1", created.id, { status: "running" })).toThrow();

    // Also verify HTTP enforcement when another client tries to update status.
    const bystander = new HubClient({
      hostUrl: `http://127.0.0.1:${port}`,
      roomKey: key,
      peerId: "peer-2",
      peerName: "Ewa",
      platform: "linux"
    });
    clients.push(bystander);
    await bystander.connect();
    await expect(bystander.updateTaskStatus(created.id, { status: "running" })).rejects.toMatchObject({
      statusCode: 403
    });

    const done = await peer.updateTaskStatus(created.id, { status: "completed", outputSummary: "Spacing fixed." });
    expect(done.status).toBe("completed");
  });
});
