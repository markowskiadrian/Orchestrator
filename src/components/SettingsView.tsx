import { useState } from "react";
import { accountDisplayName } from "../../electron/core/account-display";
import type {
  AccountSortMode,
  AppLanguage,
  AppSettings,
  AppTheme,
  OrchestratorState,
  RefreshPolicy,
  WarmupScheduleMode,
  WidgetProviderFilter
} from "../../electron/core/types";
import { formatCountdown, formatTimeShort } from "../lib/format";
import { getStrings } from "../lib/i18n";

interface Props {
  state: OrchestratorState;
  nowMs: number;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onToggleWarmup: (accountId: string, enabled: boolean) => void;
}

export function SettingsView({ state, nowMs, onUpdateSettings, onToggleWarmup }: Props) {
  const { settings, diagnostics, nextScheduledCheck } = state;
  const t = getStrings(settings.language);
  const lang = settings.language;
  const [nativeWidgetStatus, setNativeWidgetStatus] = useState<string | null>(null);

  const nextLabel = (() => {
    if (settings.refreshPolicy === "manual") return t.settings.noChecks;
    if (!nextScheduledCheck) return t.settings.noChecks;
    const time = formatTimeShort(nextScheduledCheck.date, lang);
    const countdown = formatCountdown(nextScheduledCheck.date, null, nowMs, lang);
    return `${time} (${countdown}) · ${nextScheduledCheck.labels.join(", ")}`;
  })();

  const timeValue = `${String(settings.dailyWarmupHour).padStart(2, "0")}:${String(settings.dailyWarmupMinute).padStart(2, "0")}`;

  return (
    <div style={{ display: "grid", gap: 18 }}>
      <div className="settings-group">
        <h3>{t.settings.general}</h3>
        <div className="panel">
          <div className="settings-row">
            <div className="settings-row__info">
              <strong>{t.settings.language}</strong>
            </div>
            <div className="segmented">
              {(["en", "pl"] as AppLanguage[]).map((code) => (
                <button
                  key={code}
                  type="button"
                  className={settings.language === code ? "is-selected" : ""}
                  onClick={() => onUpdateSettings({ language: code })}
                >
                  {code === "en" ? "English" : "Polski"}
                </button>
              ))}
            </div>
          </div>

          <div className="settings-row">
            <div className="settings-row__info">
              <strong>{t.settings.theme}</strong>
            </div>
            <div className="segmented">
              {(["dark", "light", "system"] as AppTheme[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className={settings.theme === mode ? "is-selected" : ""}
                  onClick={() => onUpdateSettings({ theme: mode })}
                >
                  {mode === "dark" ? t.settings.dark : mode === "light" ? t.settings.light : t.settings.system}
                </button>
              ))}
            </div>
          </div>

          <div className="settings-row">
            <div className="settings-row__info">
              <strong>{t.settings.refreshPolicy}</strong>
              <span>{t.settings.nextCheck} {nextLabel}</span>
            </div>
            <select
              value={settings.refreshPolicy}
              onChange={(e) => onUpdateSettings({ refreshPolicy: e.target.value as RefreshPolicy })}
            >
              <option value="onReset">{t.settings.onReset}</option>
              <option value="manual">{t.settings.manual}</option>
            </select>
          </div>

          <div className="settings-row">
            <div className="settings-row__info">
              <strong>{t.settings.sortMode}</strong>
            </div>
            <select
              value={settings.sortMode}
              onChange={(e) => onUpdateSettings({ sortMode: e.target.value as AccountSortMode })}
            >
              <option value="soonestReset">{t.sort.soonestReset}</option>
              <option value="alphabetical">{t.sort.alphabetical}</option>
            </select>
          </div>

          <div className="settings-row">
            <div className="settings-row__info">
              <strong>{t.settings.restartChatGPT}</strong>
              <span>{t.settings.restartChatGPTSub}</span>
            </div>
            <button
              type="button"
              className={`toggle${settings.restartChatGPTOnSwitch ? " is-on" : ""}`}
              aria-pressed={settings.restartChatGPTOnSwitch}
              aria-label={t.settings.restartChatGPT}
              onClick={() => onUpdateSettings({ restartChatGPTOnSwitch: !settings.restartChatGPTOnSwitch })}
            />
          </div>

          <div className="settings-row">
            <div className="settings-row__info">
              <strong>{t.settings.maskEmails}</strong>
            </div>
            <button
              type="button"
              className={`toggle${settings.maskEmails ? " is-on" : ""}`}
              aria-pressed={settings.maskEmails}
              aria-label={t.settings.maskEmails}
              onClick={() => onUpdateSettings({ maskEmails: !settings.maskEmails })}
            />
          </div>
        </div>
      </div>

      <div className="settings-group">
        <h3>{t.settings.analyticsSection}</h3>
        <div className="panel">
          <div className="settings-row">
            <div className="settings-row__info">
              <strong>{t.settings.analyticsEnabled}</strong>
              <span>{t.settings.analyticsEnabledSub}</span>
            </div>
            <button
              type="button"
              className={`toggle${settings.usageAnalyticsEnabled ? " is-on" : ""}`}
              aria-pressed={settings.usageAnalyticsEnabled}
              aria-label={t.settings.analyticsEnabled}
              onClick={() => onUpdateSettings({ usageAnalyticsEnabled: !settings.usageAnalyticsEnabled })}
            />
          </div>

          {settings.usageAnalyticsEnabled && (
            <>
              <div className="settings-row">
                <div className="settings-row__info">
                  <strong>{t.settings.showCostEstimate}</strong>
                </div>
                <button
                  type="button"
                  className={`toggle${settings.showCostEstimate ? " is-on" : ""}`}
                  aria-pressed={settings.showCostEstimate}
                  aria-label={t.settings.showCostEstimate}
                  onClick={() => onUpdateSettings({ showCostEstimate: !settings.showCostEstimate })}
                />
              </div>

              <div className="settings-row">
                <div className="settings-row__info">
                  <strong>{t.settings.showActivityHeatmap}</strong>
                </div>
                <button
                  type="button"
                  className={`toggle${settings.showActivityHeatmap ? " is-on" : ""}`}
                  aria-pressed={settings.showActivityHeatmap}
                  aria-label={t.settings.showActivityHeatmap}
                  onClick={() => onUpdateSettings({ showActivityHeatmap: !settings.showActivityHeatmap })}
                />
              </div>
            </>
          )}
        </div>
      </div>

      <div className="settings-group">
        <h3>{t.settings.forecastSection}</h3>
        <div className="panel">
          <div className="settings-row">
            <div className="settings-row__info">
              <strong>{t.settings.forecastEnabled}</strong>
            </div>
            <button
              type="button"
              className={`toggle${settings.resetForecastEnabled ? " is-on" : ""}`}
              aria-pressed={settings.resetForecastEnabled}
              onClick={() => onUpdateSettings({ resetForecastEnabled: !settings.resetForecastEnabled })}
            />
          </div>

          <div className="settings-row">
            <div className="settings-row__info">
              <strong>{t.settings.forecastAlerts}</strong>
            </div>
            <button
              type="button"
              className={`toggle${settings.resetBurnAlertsEnabled ? " is-on" : ""}`}
              aria-pressed={settings.resetBurnAlertsEnabled}
              onClick={() => onUpdateSettings({ resetBurnAlertsEnabled: !settings.resetBurnAlertsEnabled })}
            />
          </div>

          <div className="settings-row">
            <div className="settings-row__info">
              <strong>{t.settings.forecastThreshold}</strong>
            </div>
            <input
              type="number"
              min={10}
              max={90}
              step={5}
              value={settings.resetBurnThresholdPct}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v)) onUpdateSettings({ resetBurnThresholdPct: Math.max(10, Math.min(90, Math.round(v))) });
              }}
              style={{ width: 72 }}
            />
          </div>

          <div className="settings-row">
            <div className="settings-row__info">
              <strong>{t.settings.burnEstimate}</strong>
              <span>{t.settings.burnEstimateSub}</span>
            </div>
            <input
              type="number"
              min={5}
              max={100}
              step={1}
              value={settings.weeklyPctPerFiveHour}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v)) onUpdateSettings({ weeklyPctPerFiveHour: Math.max(5, Math.min(100, Math.round(v))) });
              }}
              style={{ width: 72 }}
            />
          </div>

          <div className="settings-row">
            <div className="settings-row__info">
              <strong>{t.settings.burnEstimateAgGemini}</strong>
              <span>{t.settings.burnEstimateAgGeminiSub}</span>
            </div>
            <input
              type="number"
              min={5}
              max={100}
              step={1}
              value={settings.antigravityGeminiPctPerFiveHour}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v)) {
                  onUpdateSettings({ antigravityGeminiPctPerFiveHour: Math.max(5, Math.min(100, Math.round(v))) });
                }
              }}
              style={{ width: 72 }}
            />
          </div>

          <div className="settings-row">
            <div className="settings-row__info">
              <strong>{t.settings.burnEstimateAgClaude}</strong>
              <span>{t.settings.burnEstimateAgClaudeSub}</span>
            </div>
            <input
              type="number"
              min={5}
              max={100}
              step={1}
              value={settings.antigravityClaudePctPerFiveHour}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v)) {
                  onUpdateSettings({ antigravityClaudePctPerFiveHour: Math.max(5, Math.min(100, Math.round(v))) });
                }
              }}
              style={{ width: 72 }}
            />
          </div>
        </div>
      </div>

      <div className="settings-group">
        <h3>{t.settings.widgetSection}</h3>
        <div className="panel">
          <div className="settings-row">
            <div className="settings-row__info">
              <strong>{t.settings.widgetShow}</strong>
            </div>
            <button
              type="button"
              className={`toggle${state.widgetOpen ? " is-on" : ""}`}
              aria-pressed={state.widgetOpen}
              onClick={() => void window.orchestrator.toggleWidget()}
            />
          </div>

          <div className="settings-row">
            <div className="settings-row__info">
              <strong>{t.settings.widgetMode}</strong>
            </div>
            <div className="segmented">
              <button
                type="button"
                className={settings.widgetMode === "minimal" ? "is-selected" : ""}
                onClick={() => void window.orchestrator.setWidgetMode("minimal")}
              >
                {t.widget.minimal}
              </button>
              <button
                type="button"
                className={settings.widgetMode === "compact" ? "is-selected" : ""}
                onClick={() => void window.orchestrator.setWidgetMode("compact")}
              >
                {t.widget.compact}
              </button>
              <button
                type="button"
                className={settings.widgetMode === "advanced" ? "is-selected" : ""}
                onClick={() => void window.orchestrator.setWidgetMode("advanced")}
              >
                {t.widget.advanced}
              </button>
            </div>
          </div>

          <div className="settings-row">
            <div className="settings-row__info">
              <strong>{t.settings.widgetFilter}</strong>
            </div>
            <select
              value={settings.widgetProviderFilter}
              onChange={(e) => onUpdateSettings({ widgetProviderFilter: e.target.value as WidgetProviderFilter })}
            >
              <option value="all">{t.widget.allProviders}</option>
              <option value="codex">Codex</option>
              <option value="claude">Claude</option>
              <option value="antigravity">Antigravity</option>
            </select>
          </div>

          <div className="settings-row">
            <div className="settings-row__info">
              <strong>{t.settings.widgetTop}</strong>
            </div>
            <button
              type="button"
              className={`toggle${settings.widgetAlwaysOnTop ? " is-on" : ""}`}
              aria-pressed={settings.widgetAlwaysOnTop}
              onClick={() => onUpdateSettings({ widgetAlwaysOnTop: !settings.widgetAlwaysOnTop })}
            />
          </div>

          {diagnostics.platform === "darwin" && (
            <div className="settings-row">
              <div className="settings-row__info">
                <strong>{t.widget.nativeWidgetTitle}</strong>
                <span>{nativeWidgetStatus ?? t.widget.nativeWidgetSub}</span>
              </div>
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => {
                  void window.orchestrator.openNativeWidgetHelper().then((res) => {
                    setNativeWidgetStatus(res.message);
                  });
                }}
              >
                {t.widget.nativeWidgetOpen}
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="settings-group">
        <h3>{t.settings.hubSection}</h3>
        <div className="panel">
          <div className="settings-row">
            <div className="settings-row__info">
              <strong>{t.settings.hubName}</strong>
              <span>{t.settings.hubNameSub}</span>
            </div>
            <input
              type="text"
              value={settings.hubDisplayName}
              maxLength={64}
              placeholder={state.profileName}
              onChange={(e) => onUpdateSettings({ hubDisplayName: e.target.value })}
              style={{ width: 170 }}
            />
          </div>

          <div className="settings-row">
            <div className="settings-row__info">
              <strong>{t.settings.hubPort}</strong>
              <span>{t.settings.hubPortSub}</span>
            </div>
            <input
              type="number"
              min={1024}
              max={65535}
              value={settings.hubPort}
              onChange={(e) => {
                const n = Number(e.target.value);
                if (Number.isFinite(n) && n >= 1024 && n <= 65535) {
                  onUpdateSettings({ hubPort: Math.round(n) });
                }
              }}
              style={{ width: 92 }}
            />
          </div>

          <div className="settings-row">
            <div className="settings-row__info">
              <strong>{t.settings.hubNotify}</strong>
              <span>{t.settings.hubNotifySub}</span>
            </div>
            <button
              type="button"
              className={`toggle${settings.hubNotifications ? " is-on" : ""}`}
              aria-pressed={settings.hubNotifications}
              aria-label={t.settings.hubNotify}
              onClick={() => onUpdateSettings({ hubNotifications: !settings.hubNotifications })}
            />
          </div>
        </div>
      </div>

      <div className="settings-group">
        <h3>{t.settings.updatesSection}</h3>
        <div className="panel">
          <div className="settings-row">
            <div className="settings-row__info">
              <strong>{t.settings.autoCheckUpdates}</strong>
              <span>
                {t.settings.currentVersion}: {state.updateState.currentVersion}
                {state.updateState.status === "upToDate" ? ` · ${t.settings.upToDate}` : ""}
                {state.updateState.status === "available" && state.updateState.latestVersion
                  ? ` · ${t.settings.updateAvailable(state.updateState.latestVersion)}`
                  : ""}
                {state.updateState.status === "downloading" && state.updateState.progress !== null
                  ? ` · ${state.updateState.progress}%`
                  : ""}
                {state.updateState.errorMessage ? ` · ${state.updateState.errorMessage}` : ""}
              </span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              {state.updateState.status === "downloaded" ? (
                <button type="button" className="btn btn--sm btn--primary" onClick={() => void window.orchestrator.installUpdate()}>
                  {t.settings.install}
                </button>
              ) : state.updateState.status === "available" ? (
                <button type="button" className="btn btn--sm btn--primary" onClick={() => void window.orchestrator.downloadUpdate()}>
                  {state.updateState.canAutoInstall ? t.settings.download : t.settings.openRelease}
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn--sm"
                  disabled={state.updateState.status === "checking" || state.updateState.status === "downloading"}
                  onClick={() => void window.orchestrator.checkForUpdates()}
                >
                  {state.updateState.status === "checking" ? t.settings.checking : t.settings.checkNow}
                </button>
              )}
              <button
                type="button"
                className={`toggle${settings.autoCheckUpdates ? " is-on" : ""}`}
                aria-pressed={settings.autoCheckUpdates}
                onClick={() => onUpdateSettings({ autoCheckUpdates: !settings.autoCheckUpdates })}
              />
            </div>
          </div>
        </div>
      </div>

      <div className="settings-group">
        <h3>{t.settings.warmup}</h3>
        <div className="panel">
          <div className="settings-row">
            <div className="settings-row__info">
              <strong>{t.settings.warmupMode}</strong>
              <span>
                {t.settings.warmupModeSub}
                {settings.refreshPolicy === "manual" && (settings.warmupMode === "afterFiveHourReset" || settings.warmupMode === "both")
                  ? ` ${t.settings.warmupManualNote}`
                  : ""}
              </span>
            </div>
            <select
              value={settings.warmupMode}
              onChange={(e) => onUpdateSettings({ warmupMode: e.target.value as WarmupScheduleMode })}
            >
              <option value="off">{t.settings.warmupOff}</option>
              <option value="afterFiveHourReset">{t.settings.warmupAfterReset}</option>
              <option value="dailyTime">{t.settings.warmupDaily}</option>
              <option value="both">{t.settings.warmupBoth}</option>
            </select>
          </div>

          {(settings.warmupMode === "dailyTime" || settings.warmupMode === "both") && (
            <div className="settings-row">
              <div className="settings-row__info">
                <strong>{t.settings.warmupTime}</strong>
              </div>
              <input
                type="time"
                value={timeValue}
                onChange={(e) => {
                  const [h, m] = e.target.value.split(":").map(Number);
                  if (Number.isFinite(h) && Number.isFinite(m)) {
                    onUpdateSettings({ dailyWarmupHour: h, dailyWarmupMinute: m });
                  }
                }}
              />
            </div>
          )}

          {state.accounts.map((account) => {
            const display = accountDisplayName(account, settings.maskEmails);
            return (
              <div className="settings-row" key={account.id}>
                <div className="settings-row__info">
                  <strong>{display}</strong>
                </div>
                <button
                  type="button"
                  className={`toggle${account.warmupEnabled ? " is-on" : ""}`}
                  aria-pressed={account.warmupEnabled}
                  aria-label={display}
                  onClick={() => onToggleWarmup(account.id, !account.warmupEnabled)}
                />
              </div>
            );
          })}
        </div>
      </div>

      <div className="settings-group">
        <h3>{t.settings.diagnostics}</h3>
        <div className="panel">
          <div className="settings-row">
            <div className="settings-row__info">
              <strong>Codex CLI</strong>
              <span className="mono-path">{diagnostics.codexPath ?? t.settings.notFound}</span>
            </div>
            <span className={`pill${diagnostics.codexPath ? " pill--accent" : " pill--warning"}`}>
              {diagnostics.codexPath ? "OK" : t.settings.missing}
            </span>
          </div>

          <div className="settings-row">
            <div className="settings-row__info">
              <strong>Claude CLI</strong>
              <span className="mono-path">{diagnostics.claudePath ?? t.settings.notFound}</span>
            </div>
            <span className={`pill${diagnostics.claudePath ? " pill--claude" : ""}`}>
              {diagnostics.claudePath ? "OK" : t.settings.missing}
            </span>
          </div>

          <div className="settings-row">
            <div className="settings-row__info">
              <strong>Antigravity CLI</strong>
              <span className="mono-path">{diagnostics.agyPath ?? t.settings.notFound}</span>
            </div>
            <span className={`pill${diagnostics.agyPath ? " pill--lilac" : " pill--warning"}`}>
              {diagnostics.agyPath ? "OK" : t.settings.missing}
            </span>
          </div>

          <div className="settings-row">
            <div className="settings-row__info">
              <strong>auth.json</strong>
              <span className="mono-path">{diagnostics.authFilePath}</span>
            </div>
            <span className={`pill${diagnostics.authFileExists ? " pill--accent" : ""}`}>
              {diagnostics.authFileExists ? t.settings.present : t.settings.missing}
            </span>
          </div>

          <div className="settings-row">
            <div className="settings-row__info">
              <strong>vault.json</strong>
              <span className="mono-path">{diagnostics.vaultFilePath}</span>
            </div>
            <span className="pill">0600</span>
          </div>

          <div className="settings-row">
            <div className="settings-row__info">
              <strong>{t.settings.hubBridge}</strong>
              <span className="mono-path">
                {state.hub.bridgePort ? `http://127.0.0.1:${state.hub.bridgePort}` : t.settings.hubBridgeOff}
              </span>
            </div>
            <span className={`pill${state.hub.bridgePort ? " pill--accent" : ""}`}>
              {state.hub.bridgePort ? "OK" : t.settings.missing}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
