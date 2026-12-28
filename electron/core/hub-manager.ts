import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { HubBridge } from "./hub-bridge";
import { HubClient, HubClientError } from "./hub-client";
import { formatInviteCode, generateRoomKey, parseInviteCode } from "./hub-crypto";
import { HubDiscovery } from "./hub-discovery";
import {
  deployMcpScript,
  getBridgeFilePath,
  getHubHistoryFilePath,
  getIntegrationStatuses,
  getMcpScriptPath,
  installIntegration,
  uninstallIntegration
} from "./hub-integrations";
import { detectLanIpv4Addresses } from "./hub-network";
import { HubServer } from "./hub-server";
import { detectAvailableTaskClis, runDelegatedTask } from "./hub-task-runner";
import {
  createEmptyHubState,
  HUB_DEFAULT_PORT,
  HUB_MAX_MESSAGES,
  type HubAgentTarget,
  type HubConnectionStatus,
  type HubDiscoveredRoom,
  type HubIntegrationStatus,
  type HubMessage,
  type HubMessageInput,
  type HubMode,
  type HubPeer,
  type HubState,
  type HubTaskInput,
  type HubTaskRequest,
  type HubTaskTargetAgent
} from "./hub-types";
import { writeFileSecureAtomic } from "./vault";

const AUTO_APPROVE_PHRASES = new Set(["ALLOW", "ZEZWALAM"]);

export interface HubManagerOptions {
  mcpBundleSourcePath: string;
  getPeerName: () => string;
  getWorkspaceDir?: () => string;
  onStateChange: () => void;
  onIncomingNotification?: (message: HubMessage) => void;
  onTaskNotification?: (task: HubTaskRequest) => void;
  vaultPath?: string;
}

export class HubManager {
  private options: HubManagerOptions;
  private peerId: string;
  private mode: HubMode = "off";
  private status: HubConnectionStatus = "disconnected";
  private roomName = "";
  private hostUrl: string | null = null;
  private listenPort = HUB_DEFAULT_PORT;
  private localIps: string[] = [];
  private selectedIp: string | null = null;
  private roomKey: string | null = null;
  private hasPassword = false;
  private peers: HubPeer[] = [];
  private messages: HubMessage[] = [];
  private tasks: HubTaskRequest[] = [];
  // Session-only auto-approve list: always empty by default and wiped on disconnect.
  private trustedAutoApprovePeerIds = new Set<string>();
  private availableClis: HubTaskTargetAgent[] = [];
  private runningTaskControllers = new Map<string, AbortController>();
  private handledTaskIds = new Set<string>();
  private discoveredRooms: HubDiscoveredRoom[] = [];
  private integrations: HubIntegrationStatus[] = [];
  private errorMessage: string | null = null;

  private server: HubServer | null = null;
  private client: HubClient | null = null;
  private discovery = new HubDiscovery();
  private bridge: HubBridge | null = null;
  private mcpScriptPath: string;
  private historyFilePath: string;
  private bridgeFilePath: string;
  private notifiedMessageIds = new Set<string>();

  constructor(options: HubManagerOptions) {
    this.options = options;
    this.peerId = crypto.randomUUID();
    this.mcpScriptPath = getMcpScriptPath(options.vaultPath);
    this.historyFilePath = getHubHistoryFilePath(options.vaultPath);
    this.bridgeFilePath = getBridgeFilePath(options.vaultPath);
  }

  async init(): Promise<void> {
    this.localIps = detectLanIpv4Addresses();
    this.selectedIp = this.localIps[0] ?? null;

    try {
      this.mcpScriptPath = deployMcpScript(this.options.mcpBundleSourcePath, this.options.vaultPath);
    } catch {
      // Keep default script path if bundle copy fails.
    }

    this.integrations = getIntegrationStatuses();
    this.availableClis = detectAvailableTaskClis();
    this.startBridge();
    await this.bridge?.start();
    this.discovery.startScanning((rooms) => {
      this.discoveredRooms = rooms;
      this.options.onStateChange();
    }, this.localIps);
    this.options.onStateChange();
  }

  private startBridge(): void {
    this.bridge = new HubBridge(this.bridgeFilePath, {
      getStatus: () => ({
        connected: this.status === "connected" && this.mode !== "off",
        mode: this.mode,
        status: this.status,
        roomName: this.roomName,
        peerName: this.options.getPeerName(),
        peers: this.peers
      }),
      getMessages: (query) => this.filterMessages(query),
      postMessage: async (input) => {
        const res = await this.sendMessage(input);
        return res;
      },
      getPeers: () => [...this.peers],
      getTasks: () => [...this.tasks],
      createTask: async (input) => this.createTask(input)
    });
  }

  private filterMessages(query: {
    limit?: number;
    since?: string;
    agent?: string;
    branch?: string;
    channel?: string;
  }): HubMessage[] {
    let list = this.messages;
    if (query.since) {
      const idx = list.findIndex((m) => m.id === query.since);
      if (idx >= 0) list = list.slice(idx + 1);
    }
    if (query.agent) {
      const target = query.agent.toLowerCase();
      list = list.filter((m) => m.agent.toLowerCase() === target);
    }
    if (query.branch) {
      const target = query.branch.toLowerCase();
      list = list.filter((m) => (m.branch ?? "").toLowerCase() === target);
    }
    if (query.channel) {
      const target = query.channel.toLowerCase();
      list = list.filter((m) => (m.channel ?? "").toLowerCase() === target);
    }
    const limit = query.limit && query.limit > 0 ? query.limit : 30;
    return list.slice(-limit);
  }

  private getInstalledAgentNames(): string[] {
    return this.integrations.filter((item) => item.installed).map((item) => item.target);
  }

  private buildInviteCode(): string | null {
    if (!this.roomKey) return null;
    if (this.mode === "host") {
      const host = this.selectedIp || this.localIps[0] || "127.0.0.1";
      return formatInviteCode(host, this.listenPort, this.roomKey);
    }
    if (this.mode === "client" && this.hostUrl) {
      return formatInviteCode(this.hostUrl, this.listenPort, this.roomKey);
    }
    return null;
  }

  getState(): HubState {
    if (this.mode === "off" && this.status === "disconnected") {
      const base = createEmptyHubState(this.peerId, this.options.getPeerName(), this.mcpScriptPath);
      return {
        ...base,
        listenPort: this.listenPort,
        localIps: [...this.localIps],
        selectedIp: this.selectedIp,
        availableClis: [...this.availableClis],
        workspaceDir: this.options.getWorkspaceDir?.() ?? "",
        bridgePort: this.bridge?.getPort() ?? null,
        discoveredRooms: [...this.discoveredRooms],
        integrations: [...this.integrations],
        errorMessage: this.errorMessage
      };
    }

    return {
      mode: this.mode,
      status: this.status,
      roomName: this.roomName,
      peerName: this.options.getPeerName(),
      peerId: this.peerId,
      hostUrl: this.hostUrl,
      listenPort: this.listenPort,
      localIps: [...this.localIps],
      selectedIp: this.selectedIp,
      roomKey: this.roomKey,
      inviteCode: this.buildInviteCode(),
      hasPassword: this.hasPassword,
      bridgePort: this.bridge?.getPort() ?? null,
      mcpScriptPath: this.mcpScriptPath,
      peers: [...this.peers],
      messages: [...this.messages],
      tasks: [...this.tasks],
      trustedAutoApprovePeerIds: [...this.trustedAutoApprovePeerIds],
      availableClis: [...this.availableClis],
      workspaceDir: this.options.getWorkspaceDir?.() ?? "",
      discoveredRooms: [...this.discoveredRooms],
      integrations: [...this.integrations],
      errorMessage: this.errorMessage
    };
  }

  async startHost(opts: { roomName: string; port?: number; password?: string }): Promise<{ ok: boolean; error?: string }> {
    await this.disconnect();
    this.localIps = detectLanIpv4Addresses();
    this.selectedIp = this.selectedIp && this.localIps.includes(this.selectedIp)
      ? this.selectedIp
      : this.localIps[0] ?? null;
    this.availableClis = detectAvailableTaskClis();

    const cleanName = opts.roomName.trim() || `${this.options.getPeerName()} Hub`;
    const cleanPassword = opts.password?.trim() || "";
    const requestedPort =
      typeof opts.port === "number" && opts.port >= 1024 && opts.port <= 65535
        ? Math.round(opts.port)
        : HUB_DEFAULT_PORT;
    const key = generateRoomKey();
    const initialMessages = this.loadHistory();

    this.mode = "host";
    this.status = "starting";
    this.roomName = cleanName;
    this.roomKey = key;
    this.hasPassword = Boolean(cleanPassword);
    this.errorMessage = null;
    this.options.onStateChange();

    const server = new HubServer({
      roomName: cleanName,
      roomKey: key,
      password: cleanPassword || null,
      port: requestedPort,
      allowFallbackPort: true,
      initialMessages,
      onMessagesChange: (messages) => {
        this.messages = messages;
        this.saveHistory(messages);
        this.options.onStateChange();
      },
      onPeersChange: (peers) => {
        this.peers = peers;
        this.options.onStateChange();
      },
      onTasksChange: (tasks) => {
        this.tasks = tasks;
        this.options.onStateChange();
      },
      onIncomingMessage: (message) => this.maybeNotify(message),
      onTaskEvent: (task) => this.handleIncomingTaskEvent(task)
    });

    try {
      const boundPort = await server.start();
      this.server = server;
      this.listenPort = boundPort;
      this.hostUrl = null;
      this.messages = server.getMessages();
      this.tasks = server.getTasks();
      server.registerLocalPeer({
        peerId: this.peerId,
        name: this.options.getPeerName(),
        platform: process.platform,
        agents: this.getInstalledAgentNames(),
        availableClis: this.availableClis
      });
      this.peers = server.getPeers();
      this.status = "connected";
      this.discovery.startAnnouncing({
        roomName: cleanName,
        hostName: this.options.getPeerName(),
        port: boundPort,
        localIps: this.localIps
      });
      this.options.onStateChange();
      return { ok: true };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.mode = "off";
      this.status = "error";
      this.roomKey = null;
      this.hasPassword = false;
      this.errorMessage = message;
      this.options.onStateChange();
      return { ok: false, error: message };
    }
  }

  async joinRoom(opts: { inviteOrUrl: string; roomKey?: string; password?: string }): Promise<{ ok: boolean; error?: string; code?: string }> {
    let parsed: { hostUrl: string; roomKey: string };
    try {
      parsed = parseInviteCode(opts.inviteOrUrl, opts.roomKey);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.errorMessage = message;
      this.options.onStateChange();
      return { ok: false, error: message };
    }

    await this.disconnect();
    this.availableClis = detectAvailableTaskClis();
    this.mode = "client";
    this.status = "starting";
    this.hostUrl = parsed.hostUrl;
    this.roomKey = parsed.roomKey;
    this.errorMessage = null;
    this.options.onStateChange();

    const client = new HubClient({
      hostUrl: parsed.hostUrl,
      roomKey: parsed.roomKey,
      password: opts.password?.trim() || undefined,
      peerId: this.peerId,
      peerName: this.options.getPeerName(),
      platform: process.platform,
      agents: this.getInstalledAgentNames(),
      availableClis: this.availableClis,
      onStatusChange: (status, err) => {
        this.status = status;
        this.errorMessage = err ?? null;
        this.options.onStateChange();
      },
      onSync: (data) => {
        this.roomName = data.roomName;
        this.hasPassword = Boolean(data.hasPassword);
        this.peers = data.peers;
        this.messages = data.messages;
        if (data.tasks) this.tasks = data.tasks;
        this.options.onStateChange();
      },
      onMessage: (message, peers) => {
        if (!this.messages.some((m) => m.id === message.id)) {
          this.messages = [...this.messages, message].slice(-HUB_MAX_MESSAGES);
        }
        if (peers) this.peers = peers;
        this.maybeNotify(message);
        this.options.onStateChange();
      },
      onPeers: (peers) => {
        this.peers = peers;
        this.options.onStateChange();
      },
      onTask: (task, tasks) => {
        this.tasks = tasks;
        this.handleIncomingTaskEvent(task);
        this.options.onStateChange();
      },
      onMeta: (meta) => {
        this.hasPassword = Boolean(meta.hasPassword);
        this.options.onStateChange();
      },
      onCleared: () => {
        this.messages = [];
        this.options.onStateChange();
      }
    });

    try {
      await client.connect();
      this.client = client;
      return { ok: true };
    } catch (err) {
      await client.disconnect();
      const message = err instanceof Error ? err.message : String(err);
      const code = err instanceof HubClientError ? err.code : undefined;
      this.mode = "off";
      this.status = "error";
      this.hostUrl = null;
      this.roomKey = null;
      this.hasPassword = false;
      this.errorMessage = message;
      this.options.onStateChange();
      return { ok: false, error: message, code };
    }
  }

  async disconnect(): Promise<void> {
    this.discovery.stopAnnouncing();
    for (const controller of this.runningTaskControllers.values()) {
      controller.abort();
    }
    this.runningTaskControllers.clear();
    this.trustedAutoApprovePeerIds.clear();
    this.handledTaskIds.clear();

    if (this.client) {
      const c = this.client;
      this.client = null;
      await c.disconnect();
    }
    if (this.server) {
      const s = this.server;
      this.server = null;
      await s.stop();
    }
    this.mode = "off";
    this.status = "disconnected";
    this.roomName = "";
    this.hostUrl = null;
    this.roomKey = null;
    this.hasPassword = false;
    this.peers = [];
    this.messages = [];
    this.tasks = [];
    this.errorMessage = null;
    this.options.onStateChange();
  }

  setPassword(password: string | null): { ok: boolean; error?: string } {
    if (this.mode !== "host" || !this.server) {
      return { ok: false, error: "Only the room host can change the room password." };
    }
    this.server.setPassword(password);
    this.hasPassword = this.server.hasPassword();
    this.options.onStateChange();
    return { ok: true };
  }

  async createTask(input: HubTaskInput): Promise<{ ok: boolean; task?: HubTaskRequest; error?: string }> {
    const prompt = input.prompt.trim();
    if (!prompt) {
      return { ok: false, error: "Task prompt is required." };
    }
    if (this.mode === "host" && this.server) {
      try {
        const task = this.server.createLocalTask(
          {
            peerId: this.peerId,
            name: this.options.getPeerName(),
            platform: process.platform
          },
          { ...input, prompt }
        );
        return { ok: true, task };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }
    if (this.mode === "client" && this.client) {
      try {
        const task = await this.client.createTask({ ...input, prompt });
        if (!this.tasks.some((t) => t.id === task.id)) {
          this.tasks = [...this.tasks, task];
          this.options.onStateChange();
        }
        return { ok: true, task };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }
    return { ok: false, error: "Not connected to an Agent Hub room." };
  }

  async approveTask(opts: { taskId: string; workingDir?: string; autoApproved?: boolean }): Promise<{ ok: boolean; error?: string }> {
    const task = this.tasks.find((t) => t.id === opts.taskId);
    if (!task) return { ok: false, error: "Task not found." };
    if (task.toPeerId !== this.peerId) {
      return { ok: false, error: "This task is not addressed to you." };
    }
    if (task.status !== "pending") {
      return { ok: false, error: `Task is already ${task.status}.` };
    }
    const workspaceDir = (opts.workingDir ?? this.options.getWorkspaceDir?.() ?? "").trim();
    if (!workspaceDir) {
      return { ok: false, error: "Select a local workspace folder before running a delegated task." };
    }
    try {
      if (!fs.statSync(workspaceDir).isDirectory()) {
        return { ok: false, error: "Selected workspace path is not a directory." };
      }
    } catch {
      return { ok: false, error: "Selected workspace folder does not exist." };
    }

    await this.updateTaskStatus(task.id, {
      status: "running",
      autoApproved: Boolean(opts.autoApproved)
    });

    const controller = new AbortController();
    this.runningTaskControllers.set(task.id, controller);

    void runDelegatedTask({
      agent: task.targetAgent,
      prompt: task.prompt,
      workingDir: workspaceDir,
      signal: controller.signal
    }).then(async (result) => {
      this.runningTaskControllers.delete(task.id);
      if (result.ok) {
        await this.updateTaskStatus(task.id, {
          status: "completed",
          autoApproved: Boolean(opts.autoApproved),
          outputSummary: result.outputSummary
        });
      } else {
        await this.updateTaskStatus(task.id, {
          status: "failed",
          autoApproved: Boolean(opts.autoApproved),
          outputSummary: result.outputSummary,
          errorMessage: result.errorMessage ?? "Task failed."
        });
      }
    });

    return { ok: true };
  }

  async rejectTask(taskId: string): Promise<{ ok: boolean; error?: string }> {
    const task = this.tasks.find((t) => t.id === taskId);
    if (!task) return { ok: false, error: "Task not found." };
    if (task.toPeerId !== this.peerId) {
      return { ok: false, error: "This task is not addressed to you." };
    }
    if (task.status !== "pending") {
      return { ok: false, error: `Task is already ${task.status}.` };
    }
    await this.updateTaskStatus(taskId, { status: "rejected" });
    return { ok: true };
  }

  async cancelTask(taskId: string): Promise<{ ok: boolean; error?: string }> {
    const controller = this.runningTaskControllers.get(taskId);
    if (!controller) return { ok: false, error: "Task is not running on this machine." };
    controller.abort();
    return { ok: true };
  }

  setPeerAutoApprove(opts: {
    peerId: string;
    enabled: boolean;
    confirmationPhrase?: string;
  }): { ok: boolean; error?: string } {
    if (!opts.enabled) {
      this.trustedAutoApprovePeerIds.delete(opts.peerId);
      this.options.onStateChange();
      return { ok: true };
    }
    const workspaceDir = (this.options.getWorkspaceDir?.() ?? "").trim();
    if (!workspaceDir) {
      return { ok: false, error: "Select a local workspace folder before enabling auto-approve." };
    }
    try {
      if (!fs.statSync(workspaceDir).isDirectory()) {
        return { ok: false, error: "Workspace path is not a valid directory." };
      }
    } catch {
      return { ok: false, error: "Workspace folder does not exist." };
    }
    const phrase = (opts.confirmationPhrase ?? "").trim().toUpperCase();
    if (!AUTO_APPROVE_PHRASES.has(phrase)) {
      return { ok: false, error: "Type ALLOW or ZEZWALAM to confirm session auto-approve." };
    }
    if (opts.peerId === this.peerId) {
      return { ok: false, error: "Cannot auto-approve yourself." };
    }
    this.trustedAutoApprovePeerIds.add(opts.peerId);
    this.options.onStateChange();
    return { ok: true };
  }

  revokeAllAutoApprove(): void {
    this.trustedAutoApprovePeerIds.clear();
    this.options.onStateChange();
  }

  private async updateTaskStatus(
    taskId: string,
    patch: { status: HubTaskRequest["status"]; autoApproved?: boolean; outputSummary?: string; errorMessage?: string }
  ): Promise<void> {
    if (this.mode === "host" && this.server) {
      try {
        this.server.updateLocalTaskStatus(this.peerId, taskId, patch);
      } catch {
        // Ignore stale updates after disconnect.
      }
      return;
    }
    if (this.mode === "client" && this.client) {
      try {
        await this.client.updateTaskStatus(taskId, patch);
      } catch {
        // Ignore transient network errors; reconnect sync restores state.
      }
    }
  }

  private handleIncomingTaskEvent(task: HubTaskRequest): void {
    if (task.toPeerId !== this.peerId || task.status !== "pending") return;
    if (this.handledTaskIds.has(task.id)) return;
    this.handledTaskIds.add(task.id);

    if (this.trustedAutoApprovePeerIds.has(task.fromPeerId)) {
      const workspaceDir = (this.options.getWorkspaceDir?.() ?? "").trim();
      if (workspaceDir && fs.existsSync(workspaceDir)) {
        this.options.onTaskNotification?.({ ...task, autoApproved: true });
        void this.approveTask({ taskId: task.id, workingDir: workspaceDir, autoApproved: true });
        return;
      }
    }
    this.options.onTaskNotification?.(task);
  }

  async sendMessage(input: HubMessageInput): Promise<{ ok: boolean; message?: HubMessage; error?: string }> {
    const text = input.text.trim();
    if (!text) {
      return { ok: false, error: "Message text is required." };
    }
    if (this.mode === "host" && this.server) {
      try {
        const message = this.server.addLocalMessage(
          {
            peerId: this.peerId,
            name: this.options.getPeerName(),
            platform: process.platform
          },
          { ...input, text }
        );
        return { ok: true, message };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }
    if (this.mode === "client" && this.client) {
      try {
        const message = await this.client.sendMessage({ ...input, text });
        if (!this.messages.some((m) => m.id === message.id)) {
          this.messages = [...this.messages, message].slice(-HUB_MAX_MESSAGES);
          this.options.onStateChange();
        }
        return { ok: true, message };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }
    return { ok: false, error: "Not connected to an Agent Hub room. Open Agent Hub in Orchestrator to host or join a room." };
  }

  async clearMessages(): Promise<void> {
    if (this.mode === "host" && this.server) {
      this.server.clearMessages();
    } else if (this.mode === "client" && this.client) {
      await this.client.clearMessages();
    }
  }

  selectIp(ip: string): void {
    if (this.localIps.includes(ip)) {
      this.selectedIp = ip;
      this.options.onStateChange();
    }
  }

  regenerateKey(): void {
    if (this.mode !== "host" || !this.server) return;
    const nextKey = generateRoomKey();
    this.roomKey = nextKey;
    this.server.rotateRoomKey(nextKey);
    this.options.onStateChange();
  }

  refreshIntegrations(): void {
    this.integrations = getIntegrationStatuses();
    this.availableClis = detectAvailableTaskClis();
    if (this.mode === "host" && this.server) {
      this.server.registerLocalPeer({
        peerId: this.peerId,
        name: this.options.getPeerName(),
        platform: process.platform,
        agents: this.getInstalledAgentNames(),
        availableClis: this.availableClis
      });
      this.peers = this.server.getPeers();
    }
    this.options.onStateChange();
  }

  installIntegrationTarget(target: HubAgentTarget): { ok: boolean; message: string } {
    const result = installIntegration(target, this.mcpScriptPath);
    this.refreshIntegrations();
    return { ok: result.ok, message: result.message };
  }

  uninstallIntegrationTarget(target: HubAgentTarget): { ok: boolean; message: string } {
    const result = uninstallIntegration(target);
    this.refreshIntegrations();
    return { ok: result.ok, message: result.message };
  }

  getDefaultPeerName(): string {
    try {
      return os.userInfo().username || os.hostname() || "Local";
    } catch {
      return "Local";
    }
  }

  async dispose(): Promise<void> {
    this.discovery.stopAll();
    if (this.client) {
      await this.client.disconnect();
      this.client = null;
    }
    if (this.server) {
      await this.server.stop();
      this.server = null;
    }
    if (this.bridge) {
      await this.bridge.stop();
      this.bridge = null;
    }
  }

  private maybeNotify(message: HubMessage): void {
    if (message.senderId === this.peerId) return;
    if (message.kind !== "blocked" && message.kind !== "handoff") return;
    if (this.notifiedMessageIds.has(message.id)) return;
    this.notifiedMessageIds.add(message.id);
    if (this.notifiedMessageIds.size > 200) {
      const first = this.notifiedMessageIds.values().next().value;
      if (first) this.notifiedMessageIds.delete(first);
    }
    this.options.onIncomingNotification?.(message);
  }

  private loadHistory(): HubMessage[] {
    try {
      if (!fs.existsSync(this.historyFilePath)) return [];
      const parsed = JSON.parse(fs.readFileSync(this.historyFilePath, "utf8"));
      return Array.isArray(parsed) ? (parsed as HubMessage[]).slice(-HUB_MAX_MESSAGES) : [];
    } catch {
      return [];
    }
  }

  private saveHistory(messages: HubMessage[]): void {
    try {
      fs.mkdirSync(path.dirname(this.historyFilePath), { recursive: true, mode: 0o700 });
      writeFileSecureAtomic(this.historyFilePath, JSON.stringify(messages.slice(-HUB_MAX_MESSAGES), null, 2));
    } catch {
      // Ignore transient disk errors so live chat keeps running.
    }
  }
}
