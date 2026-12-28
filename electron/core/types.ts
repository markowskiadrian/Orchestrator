import type {
  HubAgentSource,
  HubAgentTarget,
  HubMessageKind,
  HubState,
  HubTaskInput,
  HubTaskRequest
} from "./hub-types";

export * from "./hub-types";

export type AppLanguage = "en" | "pl";
export type AppTheme = "dark" | "light" | "system";
export type RefreshPolicy = "onReset" | "manual";
export type AccountSortMode = "soonestReset" | "alphabetical";
export type WarmupScheduleMode = "off" | "afterFiveHourReset" | "dailyTime" | "both";
export type ActiveView = "overview" | "codex" | "claude" | "antigravity" | "hub" | "settings";
export type ForecastConfidence = "low" | "medium" | "high" | "unknown";
export type ForecastLikelihoodTier = "unlikely" | "possible" | "likely" | "veryLikely";
export type BurnAlertLevel = "none" | "watch" | "burnSoon" | "burnNow";
export type WidgetMode = "minimal" | "compact" | "advanced";
export type WidgetProviderFilter = "all" | "codex" | "claude" | "antigravity";
export type UpdateStatus = "idle" | "checking" | "available" | "downloading" | "downloaded" | "upToDate" | "error";

export interface AppUpdateState {
  status: UpdateStatus;
  currentVersion: string;
  latestVersion: string | null;
  releaseUrl: string | null;
  releaseNotes: string | null;
  progress: number | null;
  canAutoInstall: boolean;
  errorMessage: string | null;
  checkedAt: string | null;
}

export interface ForecastTimeWindow {
  startHourUtc: number;
  endHourUtc: number;
  label: string;
}

export interface ForecastSignal {
  kind: "official" | "tease" | "commitment";
  summary: string;
  url: string | null;
  windowLabel: string | null;
  detectedAt: string | null;
}

export interface CodexResetForecastSnapshot {
  status: "idle" | "ok" | "error";
  mode: string;
  updatedAt: string | null;
  fetchedAt: string | null;
  errorMessage: string | null;
  probability24h: number | null;
  probability48h: number | null;
  outlook24h: number | null;
  outlook48h: number | null;
  confidence: ForecastConfidence;
  lastResetAt: string | null;
  ageDays: number | null;
  medianIntervalDays: number | null;
  accelerating: boolean;
  typicalWindow: ForecastTimeWindow | null;
  estimatedNextStartAt: string | null;
  estimatedNextEndAt: string | null;
  isEstimatedOverdue: boolean;
  contextState: string | null;
  contextCopy: string | null;
  activeSignal: ForecastSignal | null;
  latestAlertUrl: string | null;
}

export interface BurnCandidate {
  accountId: string;
  label: string;
  remaining5h: number | null;
  remaining7d: number | null;
  isActive: boolean;
}

export interface BurnReminderSummary {
  level: BurnAlertLevel;
  likelihoodTier: ForecastLikelihoodTier;
  effectiveProb24h: number | null;
  effectiveProb48h: number | null;
  accountsWithHeadroom: number;
  avgRemainingPct: number | null;
  bestCandidate: BurnCandidate | null;
  reasonKey: "signal" | "threshold" | "overdue" | "upcoming" | "watch" | "calm";
}

export interface RateLimitWindow {
  usedPercent: number;
  limitWindowSeconds: number;
  resetAfterSeconds: number | null;
  resetAt: string | null;
}

export interface AdditionalRateLimit {
  name: string;
  primaryWindow: RateLimitWindow | null;
  secondaryWindow: RateLimitWindow | null;
}

export interface CodexUsageSnapshot {
  planType: string | null;
  allowed: boolean;
  limitReached: boolean;
  primaryWindow: RateLimitWindow | null;
  secondaryWindow: RateLimitWindow | null;
  additionalLimits: AdditionalRateLimit[];
  fetchedAt: string;
}

export interface CodexAccount {
  id: string;
  label: string;
  email: string;
  accountId: string;
  /** ChatGPT user id - distinguishes members of the same Team workspace (which share accountId). */
  userId: string;
  planType: string;
  subscriptionUntil: string | null;
  rawAuthJson: string | null;
  warmupEnabled: boolean;
  lastWarmupAt: string | null;
  lastWarmupStatus: string | null;
  cachedUsage: CodexUsageSnapshot | null;
  addedAt: string;
}

export interface ClaudeAccount {
  id: string;
  label: string;
  email: string;
  planType: string;
  rawCredentialsJson: string | null;
  cachedUsage: CodexUsageSnapshot | null;
  addedAt: string;
}

export interface AntigravityBucket {
  id: string;
  label: string;
  window: "5h" | "weekly" | "other";
  remainingPercent: number | null;
  resetAt: string | null;
  resetLabel: string | null;
  description: string | null;
}

export interface AntigravityGroup {
  name: string;
  description: string | null;
  buckets: AntigravityBucket[];
}

export type AntigravityStatus = "connected" | "signedOut" | "cliMissing" | "error";

export interface AntigravitySnapshot {
  status: AntigravityStatus;
  description: string | null;
  groups: AntigravityGroup[];
  rawOutput: string | null;
  errorMessage: string | null;
  fetchedAt: string;
}

export interface ModelUsageBreakdown {
  model: string;
  provider: "codex" | "claude";
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedUsd: number;
  calls: number;
}

export interface DailyActivityPoint {
  date: string;
  totalTokens: number;
  estimatedUsd: number;
  calls: number;
  level: 0 | 1 | 2 | 3 | 4;
}

export interface UsageAnalyticsSnapshot {
  status: "idle" | "ok" | "disabled" | "error";
  scannedAt: string | null;
  errorMessage: string | null;
  distinctAccounts: number;
  todayUsd: number;
  last7dUsd: number;
  last30dUsd: number;
  last90dUsd: number;
  todayTokens: number;
  last7dTokens: number;
  last30dTokens: number;
  last90dTokens: number;
  cacheHitRate7dPct: number;
  cacheHitRate30dPct: number;
  cacheHitRate90dPct: number;
  activeDays90d: number;
  currentStreakDays: number;
  totalCalls30d: number;
  models7d: ModelUsageBreakdown[];
  models30d: ModelUsageBreakdown[];
  models90d: ModelUsageBreakdown[];
  heatmap90d: DailyActivityPoint[];
}

export interface AppSettings {
  profileName: string;
  language: AppLanguage;
  theme: AppTheme;
  refreshPolicy: RefreshPolicy;
  sortMode: AccountSortMode;
  restartChatGPTOnSwitch: boolean;
  warmupMode: WarmupScheduleMode;
  dailyWarmupHour: number;
  dailyWarmupMinute: number;
  maskEmails: boolean;
  resetForecastEnabled: boolean;
  resetBurnAlertsEnabled: boolean;
  resetBurnThresholdPct: number;
  widgetVisible: boolean;
  widgetMode: WidgetMode;
  widgetProviderFilter: WidgetProviderFilter;
  widgetAlwaysOnTop: boolean;
  widgetPosition: { x: number; y: number } | null;
  autoCheckUpdates: boolean;
  weeklyPctPerFiveHour: number;
  antigravityGeminiPctPerFiveHour: number;
  antigravityClaudePctPerFiveHour: number;
  usageAnalyticsEnabled: boolean;
  showCostEstimate: boolean;
  showActivityHeatmap: boolean;
  hubDisplayName: string;
  hubPort: number;
  hubNotifications: boolean;
  hubTaskWorkspaceDir: string;
}

export interface DiagnosticsInfo {
  platform: string;
  codexPath: string | null;
  claudePath: string | null;
  agyPath: string | null;
  authFilePath: string;
  authFileExists: boolean;
  vaultFilePath: string;
}

export interface ScheduledCheckInfo {
  date: string;
  accountIds: string[];
  labels: string[];
}

export interface OrchestratorState {
  profileName: string;
  accounts: CodexAccount[];
  activeAccountId: string | null;
  claudeAccounts: ClaudeAccount[];
  activeClaudeAccountId: string | null;
  antigravity: AntigravitySnapshot;
  settings: AppSettings;
  diagnostics: DiagnosticsInfo;
  nextScheduledCheck: ScheduledCheckInfo | null;
  resetForecast: CodexResetForecastSnapshot;
  isRefreshingForecast: boolean;
  usageAnalytics: UsageAnalyticsSnapshot;
  isRefreshingAnalytics: boolean;
  burnReminder: BurnReminderSummary;
  widgetOpen: boolean;
  updateState: AppUpdateState;
  isRefreshing: boolean;
  refreshingAccountIds: string[];
  refreshingClaudeIds: string[];
  isRefreshingAntigravity: boolean;
  warmingAccountIds: string[];
  loggingInSlotId: string | null;
  isLoggingInNew: boolean;
  hub: HubState;
  statusMessage: string | null;
  errorMessage: string | null;
}

export interface VaultData {
  accounts: CodexAccount[];
  claudeAccounts: ClaudeAccount[];
  settings: AppSettings;
}

export interface PlaceholderInput {
  label: string;
  email?: string;
}

export interface OrchestratorAPI {
  getState: () => Promise<OrchestratorState>;
  onStateChange: (listener: (state: OrchestratorState) => void) => () => void;
  addPlaceholders: (entries: PlaceholderInput[]) => Promise<{ added: number }>;
  importCurrentAuth: (label?: string) => Promise<boolean>;
  importAuthFile: (label?: string) => Promise<boolean>;
  startOAuthLogin: (options: {
    slotId?: string | null;
    label?: string | null;
    switchImmediately?: boolean;
  }) => Promise<boolean>;
  cancelOAuthLogin: () => Promise<void>;
  switchAccount: (accountId: string) => Promise<void>;
  refreshAccount: (accountId: string) => Promise<void>;
  refreshCodexAll: () => Promise<void>;
  refreshAll: () => Promise<void>;
  warmupAccount: (accountId: string) => Promise<void>;
  renameAccount: (accountId: string, label: string) => Promise<void>;
  setAccountEmail: (accountId: string, email: string) => Promise<void>;
  toggleWarmup: (accountId: string, enabled: boolean) => Promise<void>;
  exportAuth: (accountId: string) => Promise<boolean>;
  deleteAccount: (accountId: string) => Promise<void>;
  addClaudePlaceholders: (entries: PlaceholderInput[]) => Promise<{ added: number }>;
  importCurrentClaude: (label?: string) => Promise<boolean>;
  importClaudeFile: (label?: string) => Promise<boolean>;
  switchClaudeAccount: (accountId: string) => Promise<void>;
  refreshClaudeAccount: (accountId: string) => Promise<void>;
  refreshClaudeAll: () => Promise<void>;
  renameClaudeAccount: (accountId: string, label: string) => Promise<void>;
  deleteClaudeAccount: (accountId: string) => Promise<void>;
  openClaudeLogin: () => Promise<void>;
  refreshAntigravity: () => Promise<void>;
  openAntigravityLogin: () => Promise<void>;
  refreshResetForecast: () => Promise<void>;
  refreshUsageAnalytics: () => Promise<void>;
  toggleWidget: (visible?: boolean) => Promise<boolean>;
  setWidgetMode: (mode: WidgetMode) => Promise<void>;
  setWidgetBounds: (pos: { x: number; y: number }) => Promise<void>;
  openNativeWidgetHelper: () => Promise<{ installed: boolean; message: string }>;
  focusMainWindow: (view?: ActiveView) => Promise<void>;
  openExternal: (url: string) => Promise<boolean>;
  onNavigateView: (listener: (view: ActiveView) => void) => () => void;
  checkForUpdates: () => Promise<void>;
  downloadUpdate: () => Promise<void>;
  installUpdate: () => Promise<void>;
  updateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  hubStartHost: (opts: { roomName: string; port?: number; password?: string }) => Promise<{ ok: boolean; error?: string }>;
  hubJoinRoom: (opts: { inviteOrUrl: string; roomKey?: string; password?: string }) => Promise<{ ok: boolean; error?: string; code?: string }>;
  hubSetPassword: (password: string | null) => Promise<{ ok: boolean; error?: string }>;
  hubCreateTask: (input: HubTaskInput) => Promise<{ ok: boolean; task?: HubTaskRequest; error?: string }>;
  hubApproveTask: (opts: { taskId: string; workingDir?: string }) => Promise<{ ok: boolean; error?: string }>;
  hubRejectTask: (taskId: string) => Promise<{ ok: boolean; error?: string }>;
  hubCancelTask: (taskId: string) => Promise<{ ok: boolean; error?: string }>;
  hubPickWorkspaceDir: () => Promise<string | null>;
  hubSetPeerAutoApprove: (opts: { peerId: string; enabled: boolean; confirmationPhrase?: string }) => Promise<{ ok: boolean; error?: string }>;
  hubRevokeAllAutoApprove: () => Promise<void>;
  hubDisconnect: () => Promise<void>;
  hubSendMessage: (input: {
    text: string;
    kind?: HubMessageKind;
    agent?: HubAgentSource;
    agentLabel?: string;
    branch?: string;
    repo?: string;
    files?: string[];
    channel?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  hubClearMessages: () => Promise<void>;
  hubSelectIp: (ip: string) => Promise<void>;
  hubRegenerateKey: () => Promise<void>;
  hubInstallIntegration: (target: HubAgentTarget) => Promise<{ ok: boolean; message: string }>;
  hubUninstallIntegration: (target: HubAgentTarget) => Promise<{ ok: boolean; message: string }>;
  hubRefreshIntegrations: () => Promise<void>;
  copyText: (text: string, toastMessage?: string) => Promise<boolean>;
  clearError: () => Promise<void>;
}

export const DEFAULT_SETTINGS: AppSettings = {
  profileName: "",
  language: "en",
  theme: "dark",
  refreshPolicy: "onReset",
  sortMode: "soonestReset",
  restartChatGPTOnSwitch: true,
  warmupMode: "off",
  dailyWarmupHour: 7,
  dailyWarmupMinute: 30,
  maskEmails: false,
  resetForecastEnabled: true,
  resetBurnAlertsEnabled: true,
  resetBurnThresholdPct: 35,
  widgetVisible: false,
  widgetMode: "compact",
  widgetProviderFilter: "all",
  widgetAlwaysOnTop: false,
  widgetPosition: null,
  autoCheckUpdates: true,
  weeklyPctPerFiveHour: 16,
  antigravityGeminiPctPerFiveHour: 25,
  antigravityClaudePctPerFiveHour: 50,
  usageAnalyticsEnabled: true,
  showCostEstimate: true,
  showActivityHeatmap: true,
  hubDisplayName: "",
  hubPort: 47821,
  hubNotifications: true,
  hubTaskWorkspaceDir: ""
};
