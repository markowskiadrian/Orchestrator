import { Activity, Layers, LayoutGrid, Lock, Settings, Sparkles } from "lucide-react";
import type { ActiveView, OrchestratorState } from "../../electron/core/types";
import { getStrings } from "../lib/i18n";

interface SidebarProps {
  currentView: ActiveView;
  collapsed: boolean;
  state: OrchestratorState;
  onSelect: (view: ActiveView) => void;
}

export function Sidebar({ currentView, collapsed, state, onSelect }: SidebarProps) {
  const t = getStrings(state.settings.language);
  const isMac = state.diagnostics.platform === "darwin";

  const navItems: Array<{ id: ActiveView; label: string; icon: typeof LayoutGrid; kbd: string }> = [
    { id: "overview", label: t.views.overview, icon: LayoutGrid, kbd: "1" },
    { id: "codex", label: t.views.codex, icon: Layers, kbd: "2" },
    { id: "claude", label: t.views.claude, icon: Sparkles, kbd: "3" },
    { id: "antigravity", label: t.views.antigravity, icon: Activity, kbd: "4" },
    { id: "settings", label: t.views.settings, icon: Settings, kbd: "," }
  ];

  return (
    <aside className={`sidebar${collapsed ? " sidebar--collapsed" : ""}`}>
      {isMac && <div className="sidebar__traffic" />}

      <div className="sidebar__brand" style={isMac ? undefined : { marginTop: 12 }}>
        {collapsed ? (
          <img src="./icon.png" alt="Orchestrator" className="sidebar__app-icon" />
        ) : (
          <span className="sidebar__wordmark">Orchestrator</span>
        )}
      </div>

      <nav className="sidebar__nav" aria-label="Navigation">
        {navItems.map((item) => {
          const IconComponent = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              className={`nav-item${currentView === item.id ? " nav-item--active" : ""}`}
              onClick={() => onSelect(item.id)}
              title={item.label}
              aria-label={item.label}
            >
              <IconComponent size={16} strokeWidth={1.75} />
              <span className="nav-item__label">{item.label}</span>
              <span className="nav-item__kbd tabular">{isMac ? `⌘${item.kbd}` : `^${item.kbd}`}</span>
            </button>
          );
        })}
      </nav>

      <div className="sidebar__footer" title={t.nav.local}>
        <Lock size={13} strokeWidth={1.75} />
        <span>{t.nav.local}</span>
      </div>
    </aside>
  );
}
