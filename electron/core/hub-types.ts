export type HubMode = "off" | "host" | "client";
export type HubConnectionStatus = "disconnected" | "starting" | "connected" | "reconnecting" | "error";
export type HubMessageKind = "chat" | "started" | "done" | "blocked" | "handoff" | "status";
export type HubAgentSource = "human" | "codex" | "antigravity" | "claude" | "cursor" | "chatgpt" | "custom";
export type HubAgentTarget = "codex" | "antigravity" | "claude";
export type HubTaskStatus = "pending" | "approved" | "running" | "completed" | "rejected" | "failed";
export type HubTaskTargetAgent = "codex" | "claude" | "antigravity";

export const VALID_TASK_AGENTS: readonly HubTaskTargetAgent[] = ["codex", "claude", "antigravity"];
export const HUB_MAX_TASKS = 100;

export interface HubTaskRequest {
  id: string;
  createdAt: string;
  updatedAt: string;
  fromPeerId: string;
  fromPeerName: string;
  toPeerId: string;
  toPeerName: string;
  targetAgent: HubTaskTargetAgent;
  prompt: string;
  branch?: string;
  status: HubTaskStatus;
  autoApproved?: boolean;
  outputSummary?: string;
  errorMessage?: string;
}

export interface HubTaskInput {
  toPeerId: string;
  targetAgent: HubTaskTargetAgent;
  prompt: string;
  branch?: string;
}

export interface HubMessage {
  id: string;
  timestamp: string;
  senderId: string;
  senderName: string;
  platform: string;
  agent: HubAgentSource;
  agentLabel?: string;
  kind: HubMessageKind;
  text: string;
  branch?: string;
  repo?: string;
  files?: string[];
  channel?: string;
}

export interface HubMessageInput {
  text: string;
  kind?: HubMessageKind;
  agent?: HubAgentSource;
  agentLabel?: string;
  branch?: string;
  repo?: string;
  files?: string[];
  channel?: string;
}

export interface HubPeer {
  peerId: string;
  name: string;
  platform: string;
  role: "host" | "client";
  agents: string[];
  availableClis?: HubTaskTargetAgent[];
  lastBranch: string | null;
  lastStatus: string | null;
  lastSeenAt: string;
}

export interface HubDiscoveredRoom {
  roomName: string;
  hostName: string;
  ip: string;
  port: number;
  version: number;
  lastSeenAt: string;
}

export interface HubIntegrationStatus {
  target: HubAgentTarget;
  label: string;
  configPath: string;
  detected: boolean;
  installed: boolean;
  error?: string | null;
}

export interface HubState {
  mode: HubMode;
  status: HubConnectionStatus;
  roomName: string;
  peerName: string;
  peerId: string;
  hostUrl: string | null;
  listenPort: number;
  localIps: string[];
  selectedIp: string | null;
  roomKey: string | null;
  inviteCode: string | null;
  hasPassword: boolean;
  bridgePort: number | null;
  mcpScriptPath: string;
  peers: HubPeer[];
  messages: HubMessage[];
  tasks: HubTaskRequest[];
  trustedAutoApprovePeerIds: string[];
  availableClis: HubTaskTargetAgent[];
  workspaceDir: string;
  discoveredRooms: HubDiscoveredRoom[];
  integrations: HubIntegrationStatus[];
  errorMessage: string | null;
}

export interface EncryptedEnvelope {
  v: 1;
  iv: string;
  tag: string;
  data: string;
}

export const HUB_DEFAULT_PORT = 47821;
export const HUB_DISCOVERY_PORT = 47822;
export const HUB_DEFAULT_BRIDGE_PORT = 47820;
export const HUB_MAX_MESSAGES = 500;
export const HUB_MAX_TEXT_LENGTH = 2000;
export const HUB_MAX_FILES = 20;

export const VALID_MESSAGE_KINDS: readonly HubMessageKind[] = [
  "chat",
  "started",
  "done",
  "blocked",
  "handoff",
  "status"
];

export const VALID_AGENT_SOURCES: readonly HubAgentSource[] = [
  "human",
  "codex",
  "antigravity",
  "claude",
  "cursor",
  "chatgpt",
  "custom"
];

export function createEmptyHubState(peerId: string, peerName: string, mcpScriptPath: string): HubState {
  return {
    mode: "off",
    status: "disconnected",
    roomName: "",
    peerName,
    peerId,
    hostUrl: null,
    listenPort: HUB_DEFAULT_PORT,
    localIps: [],
    selectedIp: null,
    roomKey: null,
    inviteCode: null,
    hasPassword: false,
    bridgePort: null,
    mcpScriptPath,
    peers: [],
    messages: [],
    tasks: [],
    trustedAutoApprovePeerIds: [],
    availableClis: [],
    workspaceDir: "",
    discoveredRooms: [],
    integrations: [],
    errorMessage: null
  };
}
