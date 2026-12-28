import { contextBridge, ipcRenderer } from "electron";
import type {
  ActiveView,
  AppSettings,
  HubAgentSource,
  HubAgentTarget,
  HubMessageKind,
  HubTaskInput,
  OrchestratorAPI,
  OrchestratorState,
  PlaceholderInput,
  WidgetMode
} from "./core/types";

const api: OrchestratorAPI = {
  getState: () => ipcRenderer.invoke("state:get"),
  onStateChange: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, state: OrchestratorState) => {
      listener(state);
    };
    ipcRenderer.on("state:changed", handler);
    return () => ipcRenderer.removeListener("state:changed", handler);
  },
  addPlaceholders: (entries: PlaceholderInput[]) => ipcRenderer.invoke("accounts:add-placeholders", entries),
  importCurrentAuth: (label?: string) => ipcRenderer.invoke("accounts:import-current", label),
  importAuthFile: (label?: string) => ipcRenderer.invoke("accounts:import-file", label),
  startOAuthLogin: (options) => ipcRenderer.invoke("accounts:oauth-login", options),
  cancelOAuthLogin: () => ipcRenderer.invoke("accounts:oauth-cancel"),
  switchAccount: (accountId: string) => ipcRenderer.invoke("accounts:switch", accountId),
  refreshAccount: (accountId: string) => ipcRenderer.invoke("accounts:refresh-one", accountId),
  refreshCodexAll: () => ipcRenderer.invoke("accounts:refresh-codex-all"),
  refreshAll: () => ipcRenderer.invoke("accounts:refresh-all"),
  warmupAccount: (accountId: string) => ipcRenderer.invoke("accounts:warmup", accountId),
  renameAccount: (accountId: string, label: string) => ipcRenderer.invoke("accounts:rename", accountId, label),
  setAccountEmail: (accountId: string, email: string) => ipcRenderer.invoke("accounts:set-email", accountId, email),
  toggleWarmup: (accountId: string, enabled: boolean) => ipcRenderer.invoke("accounts:toggle-warmup", accountId, enabled),
  exportAuth: (accountId: string) => ipcRenderer.invoke("accounts:export", accountId),
  deleteAccount: (accountId: string) => ipcRenderer.invoke("accounts:delete", accountId),
  addClaudePlaceholders: (entries: PlaceholderInput[]) => ipcRenderer.invoke("claude:add-placeholders", entries),
  importCurrentClaude: (label?: string) => ipcRenderer.invoke("claude:import-current", label),
  importClaudeFile: (label?: string) => ipcRenderer.invoke("claude:import-file", label),
  switchClaudeAccount: (accountId: string) => ipcRenderer.invoke("claude:switch", accountId),
  refreshClaudeAccount: (accountId: string) => ipcRenderer.invoke("claude:refresh-one", accountId),
  refreshClaudeAll: () => ipcRenderer.invoke("claude:refresh-claude-all"),
  renameClaudeAccount: (accountId: string, label: string) => ipcRenderer.invoke("claude:rename", accountId, label),
  deleteClaudeAccount: (accountId: string) => ipcRenderer.invoke("claude:delete", accountId),
  openClaudeLogin: () => ipcRenderer.invoke("claude:open-login"),
  refreshAntigravity: () => ipcRenderer.invoke("antigravity:refresh"),
  openAntigravityLogin: () => ipcRenderer.invoke("antigravity:open-login"),
  refreshResetForecast: () => ipcRenderer.invoke("forecast:refresh"),
  refreshUsageAnalytics: () => ipcRenderer.invoke("analytics:refresh"),
  toggleWidget: (visible?: boolean) => ipcRenderer.invoke("widget:toggle", visible),
  setWidgetMode: (mode: WidgetMode) => ipcRenderer.invoke("widget:set-mode", mode),
  setWidgetBounds: (pos: { x: number; y: number }) => ipcRenderer.invoke("widget:set-pos", pos),
  openNativeWidgetHelper: () => ipcRenderer.invoke("widget:open-native-helper"),
  focusMainWindow: (view?: ActiveView) => ipcRenderer.invoke("window:focus-main", view),
  openExternal: (url: string) => ipcRenderer.invoke("shell:open-external", url),
  onNavigateView: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, view: ActiveView) => {
      listener(view);
    };
    ipcRenderer.on("navigate:view", handler);
    return () => ipcRenderer.removeListener("navigate:view", handler);
  },
  checkForUpdates: () => ipcRenderer.invoke("updater:check"),
  downloadUpdate: () => ipcRenderer.invoke("updater:download"),
  installUpdate: () => ipcRenderer.invoke("updater:install"),
  updateSettings: (patch: Partial<AppSettings>) => ipcRenderer.invoke("settings:update", patch),
  hubStartHost: (opts: { roomName: string; port?: number; password?: string }) => ipcRenderer.invoke("hub:start-host", opts),
  hubJoinRoom: (opts: { inviteOrUrl: string; roomKey?: string; password?: string }) => ipcRenderer.invoke("hub:join-room", opts),
  hubSetPassword: (password: string | null) => ipcRenderer.invoke("hub:set-password", password),
  hubCreateTask: (input: HubTaskInput) => ipcRenderer.invoke("hub:create-task", input),
  hubApproveTask: (opts: { taskId: string; workingDir?: string }) => ipcRenderer.invoke("hub:approve-task", opts),
  hubRejectTask: (taskId: string) => ipcRenderer.invoke("hub:reject-task", taskId),
  hubCancelTask: (taskId: string) => ipcRenderer.invoke("hub:cancel-task", taskId),
  hubPickWorkspaceDir: () => ipcRenderer.invoke("hub:pick-workspace-dir"),
  hubSetPeerAutoApprove: (opts: { peerId: string; enabled: boolean; confirmationPhrase?: string }) =>
    ipcRenderer.invoke("hub:set-peer-auto-approve", opts),
  hubRevokeAllAutoApprove: () => ipcRenderer.invoke("hub:revoke-all-auto-approve"),
  hubDisconnect: () => ipcRenderer.invoke("hub:disconnect"),
  hubSendMessage: (input: {
    text: string;
    kind?: HubMessageKind;
    agent?: HubAgentSource;
    agentLabel?: string;
    branch?: string;
    repo?: string;
    files?: string[];
    channel?: string;
  }) => ipcRenderer.invoke("hub:send-message", input),
  hubClearMessages: () => ipcRenderer.invoke("hub:clear-messages"),
  hubSelectIp: (ip: string) => ipcRenderer.invoke("hub:select-ip", ip),
  hubRegenerateKey: () => ipcRenderer.invoke("hub:regenerate-key"),
  hubInstallIntegration: (target: HubAgentTarget) => ipcRenderer.invoke("hub:install-integration", target),
  hubUninstallIntegration: (target: HubAgentTarget) => ipcRenderer.invoke("hub:uninstall-integration", target),
  hubRefreshIntegrations: () => ipcRenderer.invoke("hub:refresh-integrations"),
  copyText: (text: string, toastMessage?: string) => ipcRenderer.invoke("clipboard:write", text, toastMessage),
  clearError: () => ipcRenderer.invoke("error:clear")
};

contextBridge.exposeInMainWorld("orchestrator", api);
