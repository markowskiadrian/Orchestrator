import type { ActiveView, OrchestratorState } from "../../electron/core/types";
import { remainingPct } from "../lib/format";
import { Icon } from "./Icons";

interface SidebarProps {
  currentView: ActiveView;
  collapsed: boolean;
  state: OrchestratorState;
  onSelect: (view: ActiveView) => void;
}

const NAV_ITEMS: Array<{ id: ActiveView; label: string; icon: "grid" | "layers" | "pulse" | "settings"; kbd: string }> = [
  { id: "overview", label: "Przegląd", icon: "grid", kbd: "1" },
  { id: "codex", label: "Codex", icon: "layers", kbd: "2" },
  { id: "antigravity", label: "Antigravity", icon: "pulse", kbd: "3" },
  { id: "settings", label: "Ustawienia", icon: "settings", kbd: "," }
];

export function Sidebar({ currentView, collapsed, state, onSelect }: SidebarProps) {
  const active = state.accounts.find((a) => a.id === state.activeAccountId) ?? null;
  const active5h = active?.cachedUsage?.primaryWindow
    ? `${Math.round(remainingPct(active.cachedUsage.primaryWindow.usedPercent))}%`
    : "—";
  const agFirst = state.antigravity.groups[0]?.buckets.find((b) => b.window === "5h")?.remainingPercent;
  const agText =
    state.antigravity.status === "connected" && agFirst !== null && agFirst !== undefined
      ? `${Math.round(agFirst)}%`
      : state.antigravity.status === "signedOut"
        ? "Brak"
        : "—";

  const isMac = state.diagnostics.platform === "darwin";

  return (
    <aside className={`sidebar${collapsed ? " sidebar--collapsed" : ""}`}>
      {isMac && <div className="sidebar__drag" />}
      <div className="sidebar__brand" style={isMac ? undefined : { paddingTop: 18 }}>
        <span className="brand-mark" aria-hidden="true">o.</span>
        <div className="brand-wordmark">
          <strong>Orchestrator</strong>
          <span>Local quota console</span>
        </div>
      </div>

      <p className="sidebar__group-label">Widoki</p>
      <nav className="sidebar__nav" aria-label="Nawigacja">
        {NAV_ITEMS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`nav-item${currentView === item.id ? " nav-item--active" : ""}`}
            onClick={() => onSelect(item.id)}
            title={item.label}
          >
            <Icon name={item.icon} size={16} />
            <span className="nav-item__label">{item.label}</span>
            <span className="nav-item__kbd">{isMac ? `⌘${item.kbd}` : `Ctrl+${item.kbd}`}</span>
          </button>
        ))}
      </nav>

      <div className="sidebar__snapshot">
        <div className="sidebar__snapshot-row">
          <span>Aktywne 5h</span>
          <strong style={{ color: active ? "var(--accent)" : "var(--ink-soft)" }}>{active5h}</strong>
        </div>
        <div className="sidebar__snapshot-row">
          <span>Pula kont</span>
          <strong>{state.accounts.length}</strong>
        </div>
        <div className="sidebar__snapshot-row">
          <span>Antigravity</span>
          <strong style={{ color: state.antigravity.status === "connected" ? "var(--antigravity)" : "var(--ink-soft)" }}>
            {agText}
          </strong>
        </div>
      </div>

      <div className="sidebar__footer">
        <Icon name="lock" size={13} />
        <span>Lokalnie · {state.diagnostics.platform === "win32" ? "AppData" : "0600"}</span>
      </div>
    </aside>
  );
}
