import { useEffect, useRef, useState } from "react";
import { ArrowUpCircle, Eye, EyeOff, Moon, PanelLeft, PictureInPicture2, Plug, Plus, RefreshCw, Sun, X } from "lucide-react";
import { accountDisplayName } from "../electron/core/account-display";
import { getAntigravityPctPerFiveHour } from "../electron/core/burn-calc";
import type { AccountSortMode, ActiveView, OrchestratorState } from "../electron/core/types";
import { AddAccountsModal } from "./components/AddAccountsModal";
import { AgentHubView } from "./components/AgentHubView";
import { HubIntegrationsModal } from "./components/HubIntegrationsModal";
import { ProfileHeader } from "./components/ProfileHeader";
import { QuotaRow } from "./components/QuotaRow";
import { ResetForecastCard } from "./components/ResetForecastCard";
import { SettingsView } from "./components/SettingsView";
import { Sidebar } from "./components/Sidebar";
import { UsageAnalyticsCard } from "./components/UsageAnalyticsCard";
import { formatPlan, isExhausted, remainingPct } from "./lib/format";
import { getStrings } from "./lib/i18n";

export function App() {
  const [state, setState] = useState<OrchestratorState | null>(null);
  const [view, setView] = useState<ActiveView>("overview");
  const [collapsed, setCollapsed] = useState(true);
  const [addModalProvider, setAddModalProvider] = useState<"codex" | "claude" | null>(null);
  const [hubIntegrationsOpen, setHubIntegrationsOpen] = useState(false);
  const [hubUnreadCount, setHubUnreadCount] = useState(0);
  const lastSeenHubMsgIdRef = useRef<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    void window.orchestrator.getState().then(setState);
    const unsubState = window.orchestrator.onStateChange(setState);
    const unsubNav = window.orchestrator.onNavigateView(setView);
    return () => {
      unsubState();
      unsubNav();
    };
  }, []);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!state) return;
    document.documentElement.dataset.platform = state.diagnostics.platform;
    const pref = state.settings.theme;
    const resolved =
      pref === "system"
        ? window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"
        : pref;
    document.documentElement.dataset.theme = resolved;
  }, [state?.settings.theme, state?.diagnostics.platform]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      if (e.key === "1") { e.preventDefault(); setView("overview"); }
      else if (e.key === "2") { e.preventDefault(); setView("codex"); }
      else if (e.key === "3") { e.preventDefault(); setView("claude"); }
      else if (e.key === "4") { e.preventDefault(); setView("antigravity"); }
      else if (e.key === "5") { e.preventDefault(); setView("hub"); }
      else if (e.key === ",") { e.preventDefault(); setView("settings"); }
      else if (e.key.toLowerCase() === "r") { e.preventDefault(); void window.orchestrator.refreshAll(); }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (!state) return;
    const msgs = state.hub.messages;
    const latestId = msgs.length > 0 ? msgs[msgs.length - 1].id : null;
    if (view === "hub") {
      lastSeenHubMsgIdRef.current = latestId;
      if (hubUnreadCount !== 0) setHubUnreadCount(0);
      return;
    }
    if (!latestId) {
      lastSeenHubMsgIdRef.current = null;
      return;
    }
    if (lastSeenHubMsgIdRef.current === null) {
      lastSeenHubMsgIdRef.current = latestId;
      return;
    }
    const prevIdx = msgs.findIndex((m) => m.id === lastSeenHubMsgIdRef.current);
    const newCount = prevIdx === -1 ? msgs.length : msgs.length - prevIdx - 1;
    if (newCount > 0) {
      setHubUnreadCount((c) => c + newCount);
      lastSeenHubMsgIdRef.current = latestId;
    }
  }, [state?.hub.messages, view, hubUnreadCount]);

  if (!state) return null;

  const lang = state.settings.language;
  const t = getStrings(lang);

  const sortToggle = (
    <div className="segmented">
      {(["soonestReset", "alphabetical"] as AccountSortMode[]).map((mode) => (
        <button
          key={mode}
          type="button"
          className={state.settings.sortMode === mode ? "is-selected" : ""}
          onClick={() => void window.orchestrator.updateSettings({ sortMode: mode })}
        >
          {t.sort[mode]}
        </button>
      ))}
    </div>
  );

  const isDark = document.documentElement.dataset.theme !== "light";

  const showCodex = view === "overview" || view === "codex";
  const showClaude = view === "claude" || (view === "overview" && state.claudeAccounts.length > 0);
  const showAntigravity = view === "overview" || view === "antigravity";

  const pendingHubTasks = state.hub.tasks.filter(
    (task) => task.toPeerId === state.hub.peerId && task.status === "pending"
  ).length;
  const hubBadgeTotal = view === "hub" ? pendingHubTasks : hubUnreadCount + pendingHubTasks;

  return (
    <div className="shell">
      <Sidebar
        currentView={view}
        collapsed={collapsed}
        state={state}
        hubUnreadCount={hubBadgeTotal}
        onSelect={setView}
      />

      <div className="main">
        <header className="toolbar">
          <button
            type="button"
            className="icon-btn"
            onClick={() => setCollapsed((v) => !v)}
            title={collapsed ? t.nav.expand : t.nav.collapse}
            aria-label={collapsed ? t.nav.expand : t.nav.collapse}
          >
            <PanelLeft size={16} strokeWidth={1.75} />
          </button>

          <span className="toolbar__title">{t.views[view]}</span>

          <div className="toolbar__actions">
            {(state.updateState.status === "available" || state.updateState.status === "downloaded") && (
              <button
                type="button"
                className="btn btn--sm update-pill"
                onClick={() => {
                  if (state.updateState.status === "downloaded") {
                    void window.orchestrator.installUpdate();
                  } else {
                    void window.orchestrator.downloadUpdate();
                  }
                }}
              >
                <ArrowUpCircle size={13} />
                {state.updateState.status === "downloaded"
                  ? t.settings.install
                  : t.toolbar.updateReady(state.updateState.latestVersion ?? "")}
              </button>
            )}

            <button
              type="button"
              className="icon-btn"
              onClick={() => void window.orchestrator.toggleWidget()}
              title={t.toolbar.widget}
              aria-label={t.toolbar.widget}
            >
              <PictureInPicture2 size={15} strokeWidth={1.75} />
            </button>

            <button
              type="button"
              className="icon-btn"
              onClick={() => void window.orchestrator.updateSettings({ maskEmails: !state.settings.maskEmails })}
              title={state.settings.maskEmails ? t.toolbar.showEmails : t.toolbar.maskEmails}
              aria-label={state.settings.maskEmails ? t.toolbar.showEmails : t.toolbar.maskEmails}
            >
              {state.settings.maskEmails ? <EyeOff size={15} strokeWidth={1.75} /> : <Eye size={15} strokeWidth={1.75} />}
            </button>

            <button
              type="button"
              className="icon-btn"
              onClick={() => void window.orchestrator.updateSettings({ theme: isDark ? "light" : "dark" })}
              title={t.toolbar.theme}
              aria-label={t.toolbar.theme}
            >
              {isDark ? <Sun size={15} strokeWidth={1.75} /> : <Moon size={15} strokeWidth={1.75} />}
            </button>

            <button
              type="button"
              className="icon-btn"
              disabled={state.isRefreshing}
              onClick={() => void window.orchestrator.refreshAll()}
              title={t.toolbar.refreshAll}
              aria-label={t.toolbar.refreshAll}
            >
              <RefreshCw size={15} strokeWidth={1.75} className={state.isRefreshing ? "spin" : ""} />
            </button>

            {view === "hub" ? (
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => setHubIntegrationsOpen(true)}
              >
                <Plug size={13} strokeWidth={2} aria-hidden="true" />
                {t.hub.configureAgents}
              </button>
            ) : (
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => setAddModalProvider(view === "claude" ? "claude" : "codex")}
              >
                <Plus size={14} strokeWidth={2} />
                {t.toolbar.add}
              </button>
            )}
          </div>
        </header>

        <main className={`content${view === "hub" && state.hub.mode !== "off" ? " content--hub" : ""}`}>
          <div className={`content__inner${view === "hub" && state.hub.mode !== "off" ? " content__inner--hub" : ""}`}>
            {state.errorMessage && (
              <div className="banner">
                <span>{state.errorMessage}</span>
                <button type="button" className="icon-btn" onClick={() => void window.orchestrator.clearError()}>
                  <X size={14} />
                </button>
              </div>
            )}

            {view === "overview" && (
              <ProfileHeader
                state={state}
                nowMs={nowMs}
                onRenameProfile={(profileName) => void window.orchestrator.updateSettings({ profileName })}
              />
            )}

            {(view === "overview" || view === "codex") && state.settings.resetForecastEnabled && (
              <ResetForecastCard
                state={state}
                nowMs={nowMs}
                onRefresh={() => void window.orchestrator.refreshResetForecast()}
              />
            )}

            {showCodex && (
              <section className="section">
                <div className="section-bar">
                  <div className="section-bar__title">
                    <h2>Codex</h2>
                    <span className="section-bar__count tabular">{state.accounts.length}</span>
                  </div>
                  <div className="section-bar__actions">
                    {state.accounts.length > 1 && sortToggle}
                    <button
                      type="button"
                      className="icon-btn"
                      disabled={state.refreshingAccountIds.length > 0 || state.accounts.length === 0}
                      onClick={() => void window.orchestrator.refreshCodexAll()}
                      title={t.row.refresh}
                      aria-label={t.row.refresh}
                    >
                      <RefreshCw
                        size={14}
                        strokeWidth={1.75}
                        className={state.refreshingAccountIds.length > 0 ? "spin" : ""}
                      />
                    </button>
                  </div>
                </div>

                <div className="roster">
                  {state.accounts.length === 0 ? (
                    <div className="empty-state">
                      <div>
                        <strong>{t.empty.codexTitle}</strong>
                        <span>{t.empty.codexBody}</span>
                      </div>
                      <button type="button" className="btn btn--primary" onClick={() => setAddModalProvider("codex")}>
                        {t.empty.addAccounts}
                      </button>
                    </div>
                  ) : (
                    state.accounts.map((account) => {
                      const linked = Boolean(account.rawAuthJson);
                      const isActive = account.id === state.activeAccountId;
                      const exhausted = isExhausted(account.cachedUsage);
                      const isLoggingIn = state.loggingInSlotId === account.id;
                      const primary = account.cachedUsage?.primaryWindow ?? null;
                      const secondary = account.cachedUsage?.secondaryWindow ?? null;

                      const badge = isActive
                        ? { text: t.row.active, variant: "accent" as const, icon: "active" as const }
                        : !linked
                          ? { text: t.row.oauth, variant: "warning" as const, icon: "oauth" as const }
                          : exhausted
                            ? { text: t.row.limit, variant: "danger" as const, icon: "limit" as const }
                            : null;

                      return (
                        <QuotaRow
                          key={account.id}
                          lang={lang}
                          dotClass={
                            isActive
                              ? "dot dot--codex"
                              : !linked
                                ? "dot dot--pending"
                                : exhausted
                                  ? "dot dot--exhausted"
                                  : "dot dot--codex"
                          }
                          title={accountDisplayName(account, state.settings.maskEmails)}
                          subtitle={null}
                          plan={formatPlan(account.planType) || null}
                          badge={badge}
                          isActive={isActive}
                          isLinked={linked}
                          unlinkedNote={t.row.unlinkedNote}
                          nowMs={nowMs}
                          meters={[
                            {
                              label: t.row.window5h,
                              remainingPercent: primary ? remainingPct(primary.usedPercent) : null,
                              resetAt: primary?.resetAt ?? null,
                              resetAfterSeconds: primary?.resetAfterSeconds ?? null,
                              baseColor: "var(--accent)"
                            },
                            {
                              label: t.row.window7d,
                              remainingPercent: secondary ? remainingPct(secondary.usedPercent) : null,
                              resetAt: secondary?.resetAt ?? null,
                              resetAfterSeconds: secondary?.resetAfterSeconds ?? null,
                              baseColor: "var(--weekly)",
                              showPacing: true,
                              windowSeconds: secondary?.limitWindowSeconds || 604_800,
                              weeklyPctPerFiveHour: state.settings.weeklyPctPerFiveHour
                            }
                          ]}
                          primaryAction={
                            isLoggingIn
                              ? { label: t.row.cancel, onClick: () => void window.orchestrator.cancelOAuthLogin() }
                              : !linked
                                ? {
                                    label: t.row.signIn,
                                    primary: true,
                                    onClick: () =>
                                      void window.orchestrator.startOAuthLogin({ slotId: account.id, switchImmediately: true })
                                  }
                                : !isActive
                                  ? {
                                      label: t.row.switch,
                                      primary: !exhausted,
                                      onClick: () => void window.orchestrator.switchAccount(account.id)
                                    }
                                  : null
                          }
                          isRefreshing={state.refreshingAccountIds.includes(account.id)}
                          isWarming={state.warmingAccountIds.includes(account.id)}
                          onRefresh={linked ? () => void window.orchestrator.refreshAccount(account.id) : undefined}
                          onWarmup={linked ? () => void window.orchestrator.warmupAccount(account.id) : undefined}
                          onReauth={
                            linked
                              ? () =>
                                  void window.orchestrator.startOAuthLogin({ slotId: account.id, switchImmediately: true })
                              : undefined
                          }
                          onRename={(name) => void window.orchestrator.renameAccount(account.id, name)}
                          onExport={linked ? () => void window.orchestrator.exportAuth(account.id) : undefined}
                          onDelete={() => void window.orchestrator.deleteAccount(account.id)}
                        />
                      );
                    })
                  )}
                </div>
              </section>
            )}

            {showClaude && (
              <section className="section">
                <div className="section-bar">
                  <div className="section-bar__title">
                    <h2>Claude</h2>
                    <span className="section-bar__count tabular">{state.claudeAccounts.length}</span>
                  </div>
                  <div className="section-bar__actions">
                    {view === "claude" && state.claudeAccounts.length > 1 && sortToggle}
                    <button
                      type="button"
                      className="icon-btn"
                      disabled={state.refreshingClaudeIds.length > 0 || state.claudeAccounts.length === 0}
                      onClick={() => void window.orchestrator.refreshClaudeAll()}
                      title={t.row.refresh}
                      aria-label={t.row.refresh}
                    >
                      <RefreshCw
                        size={14}
                        strokeWidth={1.75}
                        className={state.refreshingClaudeIds.length > 0 ? "spin" : ""}
                      />
                    </button>
                  </div>
                </div>

                <div className="roster">
                  {state.claudeAccounts.length === 0 ? (
                    <div className="empty-state">
                      <div>
                        <strong>{t.empty.claudeTitle}</strong>
                        <span>{t.empty.claudeBody}</span>
                      </div>
                      <button type="button" className="btn btn--primary" onClick={() => setAddModalProvider("claude")}>
                        {t.empty.addAccounts}
                      </button>
                    </div>
                  ) : (
                    state.claudeAccounts.map((account) => {
                      const linked = Boolean(account.rawCredentialsJson);
                      const isActive = account.id === state.activeClaudeAccountId;
                      const exhausted = isExhausted(account.cachedUsage);
                      const primary = account.cachedUsage?.primaryWindow ?? null;
                      const secondary = account.cachedUsage?.secondaryWindow ?? null;

                      const badge = isActive
                        ? { text: t.row.active, variant: "claude" as const, icon: "active" as const }
                        : !linked
                          ? { text: t.row.oauth, variant: "warning" as const, icon: "oauth" as const }
                          : exhausted
                            ? { text: t.row.limit, variant: "danger" as const, icon: "limit" as const }
                            : null;

                      return (
                        <QuotaRow
                          key={account.id}
                          lang={lang}
                          dotClass={!linked ? "dot dot--pending" : exhausted ? "dot dot--exhausted" : "dot dot--claude"}
                          title={accountDisplayName(account, state.settings.maskEmails)}
                          subtitle={null}
                          plan={formatPlan(account.planType) || null}
                          badge={badge}
                          isActive={isActive}
                          isLinked={linked}
                          unlinkedNote={t.row.unlinkedNote}
                          nowMs={nowMs}
                          meters={[
                            {
                              label: t.row.window5h,
                              remainingPercent: primary ? remainingPct(primary.usedPercent) : null,
                              resetAt: primary?.resetAt ?? null,
                              baseColor: "var(--claude)"
                            },
                            {
                              label: t.row.window7d,
                              remainingPercent: secondary ? remainingPct(secondary.usedPercent) : null,
                              resetAt: secondary?.resetAt ?? null,
                              baseColor: "var(--weekly)",
                              showPacing: true,
                              windowSeconds: secondary?.limitWindowSeconds || 604_800,
                              weeklyPctPerFiveHour: state.settings.weeklyPctPerFiveHour
                            }
                          ]}
                          primaryAction={
                            !linked
                              ? { label: t.row.signIn, primary: true, onClick: () => void window.orchestrator.openClaudeLogin() }
                              : !isActive
                                ? { label: t.row.switch, onClick: () => void window.orchestrator.switchClaudeAccount(account.id) }
                                : null
                          }
                          isRefreshing={state.refreshingClaudeIds.includes(account.id)}
                          onRefresh={linked ? () => void window.orchestrator.refreshClaudeAccount(account.id) : undefined}
                          onRename={(name) => void window.orchestrator.renameClaudeAccount(account.id, name)}
                          onDelete={() => void window.orchestrator.deleteClaudeAccount(account.id)}
                        />
                      );
                    })
                  )}
                </div>
              </section>
            )}

            {showAntigravity && (
              <section className="section">
                <div className="section-bar">
                  <div className="section-bar__title">
                    <h2>Antigravity</h2>
                  </div>
                  <button
                    type="button"
                    className="icon-btn"
                    disabled={state.isRefreshingAntigravity}
                    onClick={() => void window.orchestrator.refreshAntigravity()}
                    title={t.row.refresh}
                    aria-label={t.row.refresh}
                  >
                    <RefreshCw size={14} strokeWidth={1.75} className={state.isRefreshingAntigravity ? "spin" : ""} />
                  </button>
                </div>

                <div className="roster">
                  {state.antigravity.status === "connected" && state.antigravity.groups.length > 0 ? (
                    state.antigravity.groups.map((group) => {
                      const fiveHour = group.buckets.find((b) => b.window === "5h") ?? null;
                      const weekly = group.buckets.find((b) => b.window === "weekly") ?? null;
                      return (
                        <QuotaRow
                          key={group.name}
                          lang={lang}
                          dotClass="dot dot--antigravity"
                          title={group.name}
                          nowMs={nowMs}
                          isRefreshing={state.isRefreshingAntigravity}
                          meters={[
                            {
                              label: t.row.window5h,
                              remainingPercent: fiveHour?.remainingPercent ?? null,
                              resetAt: fiveHour?.resetAt ?? null,
                              resetLabel: fiveHour?.resetLabel ?? null,
                              baseColor: "var(--antigravity)"
                            },
                            {
                              label: t.row.window7d,
                              remainingPercent: weekly?.remainingPercent ?? null,
                              resetAt: weekly?.resetAt ?? null,
                              resetLabel: weekly?.resetLabel ?? null,
                              baseColor: "var(--weekly)",
                              showPacing: true,
                              windowSeconds: 604_800,
                              weeklyPctPerFiveHour: getAntigravityPctPerFiveHour(group.name, state.settings)
                            }
                          ]}
                        />
                      );
                    })
                  ) : (
                    <QuotaRow
                      lang={lang}
                      dotClass={state.antigravity.status === "signedOut" ? "dot dot--pending" : "dot dot--exhausted"}
                      title="Antigravity"
                      badge={{
                        text:
                          state.antigravity.status === "signedOut"
                            ? t.antigravity.signedOut
                            : state.antigravity.status === "cliMissing"
                              ? t.antigravity.cliMissing
                              : t.antigravity.error,
                        variant: state.antigravity.status === "signedOut" ? "warning" : "danger",
                        icon: state.antigravity.status === "signedOut" ? "warn" : "error"
                      }}
                      isLinked={false}
                      unlinkedNote={state.antigravity.errorMessage ?? t.antigravity.signedOut}
                      meters={[]}
                      nowMs={nowMs}
                      primaryAction={
                        state.antigravity.status === "signedOut"
                          ? { label: t.row.signIn, onClick: () => void window.orchestrator.openAntigravityLogin() }
                          : null
                      }
                    />
                  )}
                </div>

                {view === "antigravity" && state.antigravity.rawOutput && (
                  <details className="raw-output">
                    <summary>{t.antigravity.rawOutput}</summary>
                    <pre>{state.antigravity.rawOutput}</pre>
                  </details>
                )}
              </section>
            )}

            {view === "overview" &&
              state.settings.usageAnalyticsEnabled &&
              (state.settings.showCostEstimate || state.settings.showActivityHeatmap) && (
                <UsageAnalyticsCard
                  state={state}
                  onRefresh={() => void window.orchestrator.refreshUsageAnalytics()}
                />
              )}

            {view === "hub" && (
              <AgentHubView
                state={state}
                onOpenIntegrations={() => setHubIntegrationsOpen(true)}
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

      {addModalProvider && (
        <AddAccountsModal
          lang={lang}
          initialProvider={addModalProvider}
          codexAvailable={Boolean(state.diagnostics.codexPath)}
          authFileExists={state.diagnostics.authFileExists}
          isLoggingIn={state.isLoggingInNew}
          onAddCodexBatch={(entries) => window.orchestrator.addPlaceholders(entries)}
          onStartCodexOAuth={(label) => window.orchestrator.startOAuthLogin({ label, switchImmediately: false })}
          onCancelCodexOAuth={() => void window.orchestrator.cancelOAuthLogin()}
          onImportCodexCurrent={(label) => window.orchestrator.importCurrentAuth(label)}
          onImportCodexFile={(label) => window.orchestrator.importAuthFile(label)}
          onAddClaudeBatch={(entries) => window.orchestrator.addClaudePlaceholders(entries)}
          onImportClaudeCurrent={(label) => window.orchestrator.importCurrentClaude(label)}
          onImportClaudeFile={(label) => window.orchestrator.importClaudeFile(label)}
          onOpenClaudeLogin={() => void window.orchestrator.openClaudeLogin()}
          onClose={() => setAddModalProvider(null)}
        />
      )}

      {hubIntegrationsOpen && (
        <HubIntegrationsModal
          lang={lang}
          hub={state.hub}
          onClose={() => setHubIntegrationsOpen(false)}
        />
      )}

      {state.statusMessage && <div className="toast">{state.statusMessage}</div>}
    </div>
  );
}
