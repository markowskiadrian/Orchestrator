import type { OrchestratorAPI } from "../electron/core/types";

declare global {
  interface Window {
    orchestrator: OrchestratorAPI;
  }
}

export {};
