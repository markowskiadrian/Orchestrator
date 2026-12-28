import type {
  AccountSortMode,
  AppLanguage,
  AppSettings,
  AppTheme,
  OrchestratorState,
  RefreshPolicy,
  WarmupScheduleMode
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
        <h3>{t.settings.warmup}</h3>
        <div className="panel">
          <div className="settings-row">
            <div className="settings-row__info">
              <strong>{t.settings.warmupMode}</strong>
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

          {state.accounts.map((account) => (
            <div className="settings-row" key={account.id}>
              <div className="settings-row__info">
                <strong>{account.label}</strong>
              </div>
              <button
                type="button"
                className={`toggle${account.warmupEnabled ? " is-on" : ""}`}
                aria-pressed={account.warmupEnabled}
                aria-label={account.label}
                onClick={() => onToggleWarmup(account.id, !account.warmupEnabled)}
              />
            </div>
          ))}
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
        </div>
      </div>
    </div>
  );
}
