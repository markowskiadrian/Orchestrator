import type {
  AccountSortMode,
  AppSettings,
  AppTheme,
  OrchestratorState,
  RefreshPolicy,
  WarmupScheduleMode
} from "../../electron/core/types";
import { formatCountdown, formatTimeShort } from "../lib/format";

interface Props {
  state: OrchestratorState;
  nowMs: number;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onToggleWarmup: (accountId: string, enabled: boolean) => void;
}

export function SettingsView({ state, nowMs, onUpdateSettings, onToggleWarmup }: Props) {
  const { settings, diagnostics, nextScheduledCheck } = state;
  const nextLabel = (() => {
    if (settings.refreshPolicy === "manual") return "Brak — tylko ręcznie";
    if (!nextScheduledCheck) return "Brak zaplanowanych resetów (odśwież ręcznie, aby pobrać czasy)";
    const time = formatTimeShort(nextScheduledCheck.date);
    const countdown = formatCountdown(nextScheduledCheck.date, null, nowMs);
    return `${time} (za ${countdown}) · ${nextScheduledCheck.labels.join(", ")}`;
  })();

  const timeValue = `${String(settings.dailyWarmupHour).padStart(2, "0")}:${String(settings.dailyWarmupMinute).padStart(2, "0")}`;

  return (
    <div style={{ display: "grid", gap: 18 }}>
      <div className="settings-group">
        <h3>Odświeżanie i kolejność</h3>
        <div className="panel" style={{ gap: 4 }}>
          <div className="settings-row">
            <div className="settings-row__info">
              <strong>Polityka odczytu limitów</strong>
              <span>Następne sprawdzenie: {nextLabel}</span>
            </div>
            <select
              value={settings.refreshPolicy}
              onChange={(e) => onUpdateSettings({ refreshPolicy: e.target.value as RefreshPolicy })}
            >
              <option value="onReset">Przy resecie (zalecane)</option>
              <option value="manual">Tylko ręcznie</option>
            </select>
          </div>

          <div className="settings-row">
            <div className="settings-row__info">
              <strong>Domyślne sortowanie puli</strong>
              <span>Kolejność kont na liście i w zasobniku systemowym.</span>
            </div>
            <select
              value={settings.sortMode}
              onChange={(e) => onUpdateSettings({ sortMode: e.target.value as AccountSortMode })}
            >
              <option value="recommended">Zalecane</option>
              <option value="soonestReset">Najbliższy reset</option>
            </select>
          </div>

          <div className="settings-row">
            <div className="settings-row__info">
              <strong>Motyw interfejsu</strong>
              <span>Chłodny grafit lub jasne studio.</span>
            </div>
            <div className="segmented">
              {(["dark", "light", "system"] as AppTheme[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className={settings.theme === mode ? "is-selected" : ""}
                  onClick={() => onUpdateSettings({ theme: mode })}
                >
                  {mode === "dark" ? "Ciemny" : mode === "light" ? "Jasny" : "System"}
                </button>
              ))}
            </div>
          </div>

          <div className="settings-row">
            <div className="settings-row__info">
              <strong>Maskowanie adresów e-mail</strong>
              <span>Przydatne podczas udostępniania ekranu.</span>
            </div>
            <button
              type="button"
              className={`toggle${settings.maskEmails ? " is-on" : ""}`}
              aria-pressed={settings.maskEmails}
              aria-label="Maskuj adresy e-mail"
              onClick={() => onUpdateSettings({ maskEmails: !settings.maskEmails })}
            />
          </div>
        </div>
      </div>

      <div className="settings-group">
        <h3>Harmonogram warm-upów</h3>
        <div className="panel" style={{ gap: 4 }}>
          <div className="settings-row">
            <div className="settings-row__info">
              <strong>Tryb automatyczny</strong>
              <span>Minimalne wywołanie `codex exec --ephemeral` w izolowanym `CODEX_HOME`.</span>
            </div>
            <select
              value={settings.warmupMode}
              onChange={(e) => onUpdateSettings({ warmupMode: e.target.value as WarmupScheduleMode })}
            >
              <option value="off">Wyłączony</option>
              <option value="afterFiveHourReset">Po resecie okna 5 godz.</option>
              <option value="dailyTime">Codziennie o godzinie</option>
              <option value="both">Po resecie i codziennie</option>
            </select>
          </div>

          {(settings.warmupMode === "dailyTime" || settings.warmupMode === "both") && (
            <div className="settings-row">
              <div className="settings-row__info">
                <strong>Godzina codziennego warm-upu</strong>
                <span>Uruchamiany raz dziennie dla włączonych kont.</span>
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
                <span>{account.rawAuthJson ? "Aktywne w harmonogramie" : "Wymaga podpięcia OAuth"}</span>
              </div>
              <button
                type="button"
                className={`toggle${account.warmupEnabled ? " is-on" : ""}`}
                aria-pressed={account.warmupEnabled}
                aria-label={`Warm-up dla ${account.label}`}
                onClick={() => onToggleWarmup(account.id, !account.warmupEnabled)}
              />
            </div>
          ))}
        </div>
      </div>

      <div className="settings-group">
        <h3>Diagnostyka lokalna</h3>
        <div className="panel" style={{ gap: 4 }}>
          <div className="settings-row">
            <div className="settings-row__info">
              <strong>Codex CLI</strong>
              <span className="mono-path">{diagnostics.codexPath ?? "Nie znaleziono"}</span>
            </div>
            <span className={`pill${diagnostics.codexPath ? " pill--accent" : " pill--warning"}`}>
              {diagnostics.codexPath ? "OK" : "Brak"}
            </span>
          </div>

          <div className="settings-row">
            <div className="settings-row__info">
              <strong>Antigravity CLI</strong>
              <span className="mono-path">{diagnostics.agyPath ?? "Nie znaleziono"}</span>
            </div>
            <span className={`pill${diagnostics.agyPath ? " pill--lilac" : " pill--warning"}`}>
              {diagnostics.agyPath ? "OK" : "Brak"}
            </span>
          </div>

          <div className="settings-row">
            <div className="settings-row__info">
              <strong>Aktywna sesja Codex</strong>
              <span className="mono-path">{diagnostics.authFilePath}</span>
            </div>
            <span className={`pill${diagnostics.authFileExists ? " pill--accent" : ""}`}>
              {diagnostics.authFileExists ? "Obecny" : "Brak"}
            </span>
          </div>

          <div className="settings-row">
            <div className="settings-row__info">
              <strong>Lokalny sejf Orchestrator</strong>
              <span className="mono-path">{diagnostics.vaultFilePath}</span>
            </div>
            <span className="pill">0600</span>
          </div>
        </div>
      </div>
    </div>
  );
}
