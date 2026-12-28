import { contextBridge, ipcRenderer } from "electron";
import type { ActiveView, AppSettings, OrchestratorAPI, OrchestratorState, PlaceholderInput, WidgetMode } from "./core/types";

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
  clearError: () => ipcRenderer.invoke("error:clear")
};

contextBridge.exposeInMainWorld("orchestrator", api);
