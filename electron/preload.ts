import { contextBridge, ipcRenderer } from "electron";
import type { AppSettings, OrchestratorAPI, OrchestratorState, PlaceholderInput } from "./core/types";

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
  refreshAll: () => ipcRenderer.invoke("accounts:refresh-all"),
  warmupAccount: (accountId: string) => ipcRenderer.invoke("accounts:warmup", accountId),
  renameAccount: (accountId: string, label: string) => ipcRenderer.invoke("accounts:rename", accountId, label),
  setAccountEmail: (accountId: string, email: string) => ipcRenderer.invoke("accounts:set-email", accountId, email),
  toggleWarmup: (accountId: string, enabled: boolean) => ipcRenderer.invoke("accounts:toggle-warmup", accountId, enabled),
  exportAuth: (accountId: string) => ipcRenderer.invoke("accounts:export", accountId),
  deleteAccount: (accountId: string) => ipcRenderer.invoke("accounts:delete", accountId),
  refreshAntigravity: () => ipcRenderer.invoke("antigravity:refresh"),
  openAntigravityLogin: () => ipcRenderer.invoke("antigravity:open-login"),
  updateSettings: (patch: Partial<AppSettings>) => ipcRenderer.invoke("settings:update", patch),
  clearError: () => ipcRenderer.invoke("error:clear")
};

contextBridge.exposeInMainWorld("orchestrator", api);
