import { useEffect, useState } from "react";
import type { ActiveView, OrchestratorState } from "../electron/core/types";
import { AddAccountsModal } from "./components/AddAccountsModal";
import { AccountRow } from "./components/AccountRow";
import { AntigravityPanel } from "./components/AntigravityPanel";
import { DigitField } from "./components/DigitField";
import { Icon } from "./components/Icons";
import { SettingsView } from "./components/SettingsView";
import { Sidebar } from "./components/Sidebar";
import { isExhausted, remainingPct } from "./lib/format";

export function App() {
  const [state, setState] = useState<OrchestratorState | null>(null);
  const [view, setView] = useState<ActiveView>("overview");
  const [collapsed, setCollapsed] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    void window.orchestrator.getState().then(setState);
    const unsub = window.orchestrator.onStateChange(setState);
    return unsub;
  }, []);

  // Local tick keeps reset countdowns fresh without triggering network requests.
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!state) return;
    const pref = state.settings.theme;
    const resolved =
      pref === "system"
        ? window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"
        : pref;
    document.documentElement.dataset.theme = resolved;
  }, [state?.settings.theme]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      if (e.key === "1") { e.preventDefault(); setView("overview"); }
      else if (e.key === "2") { e.preventDefault(); setView("codex"); }
      else if (e.key === "3") { e.preventDefault(); setView("antigravity"); }
      else if (e.key === ",") { e.preventDefault(); setView("settings"); }
      else if (e.key.toLowerCase() === "r") { e.preventDefault(); void window.orchestrator.refreshAll(); }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  if (!state) return null;

  const readyCount = state.accounts.filter((a) => a.rawAuthJson && !isExhausted(a)).length;
  const unlinkedCount = state.accounts.filter((a) => !a.rawAuthJson).length;
  const activeAccount = state.accounts.find((a) => a.id === state.activeAccountId) ?? null;
  const active5h = activeAccount?.cachedUsage?.primaryWindow
    ? `${Math.round(remainingPct(activeAccount.cachedUsage.primaryWindow.usedPercent))}%`
    : "—";

  const viewTitle: Record<ActiveView, string> = {
    overview: "Przegląd",
    codex: "Pula kont Codex",
    antigravity: "Antigravity",
    settings: "Ustawienia"
  };

  return (
    <div className="shell">
      <Sidebar currentView={view} collapsed={collapsed} state={state} onSelect={setView} />

      <div className="main">
        <header className="toolbar">
          <button
            type="button"
            className="icon-btn"
            onClick={() => setCollapsed((v) => !v)}
            aria-label={collapsed ? "Rozwiń panel boczny" : "Zwiń panel boczny"}
          >
            <Icon name="sidebar" size={16} />
          </button>

          <div className="toolbar__title">
            <span style={{ color: "var(--ink-soft)", fontWeight: 500 }}>Orchestrator</span>
            <Icon name="chevron" size={12} />
            <span>{viewTitle[view]}</span>
          </div>

          <div className="toolbar__actions">
            <button
              type="button"
              className="icon-btn"
              onClick={() => void window.orchestrator.updateSettings({ maskEmails: !state.settings.maskEmails })}
              title={state.settings.maskEmails ? "Pokaż adresy e-mail" : "Ukryj adresy e-mail"}
              aria-label="Maskowanie e-maili"
            >
              <Icon name={state.settings.maskEmails ? "eyeOff" : "eye"} size={15} />
            </button>

            <button
              type="button"
              className="icon-btn"
              onClick={() => {
                const current = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
                void window.orchestrator.updateSettings({ theme: current === "dark" ? "light" : "dark" });
              }}
              title="Przełącz motyw"
              aria-label="Przełącz motyw"
            >
              <Icon name={document.documentElement.dataset.theme === "dark" ? "sun" : "moon"} size={15} />
            </button>

            <button
              type="button"
              className="icon-btn"
              disabled={state.isRefreshing}
              onClick={() => void window.orchestrator.refreshAll()}
              title="Odśwież limity teraz"
              aria-label="Odśwież wszystko"
            >
              <Icon name="refresh" size={15} className={state.isRefreshing ? "spin" : ""} />
            </button>

            <button type="button" className="btn btn--primary" onClick={() => setShowAdd(true)}>
              <Icon name="plus" size={14} />
              Dodaj konta
            </button>
          </div>
        </header>

        <main className="content">
          <div className="content__inner">
            {state.errorMessage && (
              <div className="banner">
                <span>{state.errorMessage}</span>
                <button type="button" className="icon-btn" onClick={() => void window.orchestrator.clearError()}>
                  <Icon name="close" size={13} />
                </button>
              </div>
            )}

            {view === "overview" && (
              <section className="hero-strip">
                <DigitField />
                <div>
                  <p className="hero-strip__eyebrow">
                    {state.settings.refreshPolicy === "onReset" ? "Odczyt przy resecie okna" : "Odczyt ręczny"}
                  </p>
                  <h1>
                    {activeAccount ? activeAccount.label : "Wszystkie limity w jednym miejscu"}
                  </h1>
                  <p className="hero-strip__sub">
                    {activeAccount
                      ? `Aktywna sesja Codex · pozostało ${active5h} w oknie 5 godz.`
                      : "Dodaj swoją pulę kont, aby zestawiać limity i przełączać się jednym kliknięciem na OAuth."}
                  </p>
                </div>

                <div className="hero-metrics">
                  <div className="metric-chip">
                    <span>Aktywne 5h</span>
                    <strong style={{ color: "var(--accent)" }}>{active5h}</strong>
                  </div>
                  <div className="metric-chip">
                    <span>Gotowe</span>
                    <strong>{readyCount}</strong>
                  </div>
                  <div className="metric-chip">
                    <span>Do OAuth</span>
                    <strong style={{ color: unlinkedCount > 0 ? "var(--warning)" : "var(--ink-strong)" }}>
                      {unlinkedCount}
                    </strong>
                  </div>
                </div>
              </section>
            )}

            {(view === "overview" || view === "codex") && (
              <section style={{ display: "grid", gap: 10 }}>
                <div className="section-bar">
                  <h2>Konta Codex ({state.accounts.length})</h2>
                  <div className="section-bar__right">
                    <div className="segmented">
                      <button
                        type="button"
                        className={state.settings.sortMode === "recommended" ? "is-selected" : ""}
                        onClick={() => void window.orchestrator.updateSettings({ sortMode: "recommended" })}
                      >
                        Zalecane
                      </button>
                      <button
                        type="button"
                        className={state.settings.sortMode === "soonestReset" ? "is-selected" : ""}
                        onClick={() => void window.orchestrator.updateSettings({ sortMode: "soonestReset" })}
                      >
                        Najbliższy reset
                      </button>
                    </div>
                  </div>
                </div>

                <div className="roster">
                  {state.accounts.length === 0 ? (
                    <div style={{ padding: 26, display: "grid", gap: 10 }}>
                      <strong style={{ fontSize: 15 }}>Brak zapisanych kont Codex</strong>
                      <span style={{ fontSize: 13, color: "var(--ink-soft)" }}>
                        Dodaj od razu całą pulę (np. 5 kont) — zobaczysz wszystkie wiersze naraz i każde podepniesz jednym kliknięciem przez OAuth w przeglądarce.
                      </span>
                      <div>
                        <button type="button" className="btn btn--primary" onClick={() => setShowAdd(true)}>
                          Dodaj pulę kont
                        </button>
                      </div>
                    </div>
                  ) : (
                    state.accounts.map((account) => (
                      <AccountRow
                        key={account.id}
                        account={account}
                        isActive={account.id === state.activeAccountId}
                        isRecommendedNext={account.id === state.recommendedNextId}
                        isRefreshing={state.refreshingAccountIds.includes(account.id)}
                        isWarming={state.warmingAccountIds.includes(account.id)}
                        isLoggingIn={state.loggingInSlotId === account.id}
                        maskEmails={state.settings.maskEmails}
                        nowMs={nowMs}
                        onSwitch={() => void window.orchestrator.switchAccount(account.id)}
                        onOAuthLink={(switchImmediately) =>
                          void window.orchestrator.startOAuthLogin({ slotId: account.id, switchImmediately })
                        }
                        onCancelOAuth={() => void window.orchestrator.cancelOAuthLogin()}
                        onRefresh={() => void window.orchestrator.refreshAccount(account.id)}
                        onWarmup={() => void window.orchestrator.warmupAccount(account.id)}
                        onRename={(label) => void window.orchestrator.renameAccount(account.id, label)}
                        onExport={() => void window.orchestrator.exportAuth(account.id)}
                        onDelete={() => void window.orchestrator.deleteAccount(account.id)}
                      />
                    ))
                  )}
                </div>
              </section>
            )}

            {(view === "overview" || view === "antigravity") && (
              <AntigravityPanel
                snapshot={state.antigravity}
                isRefreshing={state.isRefreshingAntigravity}
                nowMs={nowMs}
                onRefresh={() => void window.orchestrator.refreshAntigravity()}
                onOpenLogin={() => void window.orchestrator.openAntigravityLogin()}
              />
            )}

            {view === "settings" && (
              <SettingsView
                state={state}
                nowMs={nowMs}
                onUpdateSettings={(patch) => void window.orchestrator.updateSettings(patch)}
                onToggleWarmup={(id, enabled) => void window.orchestrator.toggleWarmup(id, enabled)}
              />
            )}
          </div>
        </main>
      </div>

      {showAdd && (
        <AddAccountsModal
          accountCount={state.accounts.length}
          isLoggingIn={state.isLoggingInNew}
          codexAvailable={Boolean(state.diagnostics.codexPath)}
          authFileExists={state.diagnostics.authFileExists}
          onAddBatch={(entries) => window.orchestrator.addPlaceholders(entries)}
          onStartOAuth={(label) => window.orchestrator.startOAuthLogin({ label, switchImmediately: false })}
          onCancelOAuth={() => void window.orchestrator.cancelOAuthLogin()}
          onImportCurrent={(label) => window.orchestrator.importCurrentAuth(label)}
          onImportFile={(label) => window.orchestrator.importAuthFile(label)}
          onClose={() => setShowAdd(false)}
        />
      )}

      {state.statusMessage && <div className="toast">{state.statusMessage}</div>}
    </div>
  );
}
