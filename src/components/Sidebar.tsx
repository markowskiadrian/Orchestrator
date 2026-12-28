import { LayoutGrid, Lock, Radio, Settings } from "lucide-react";
import type { ActiveView, OrchestratorState } from "../../electron/core/types";
import { getStrings } from "../lib/i18n";

interface SidebarProps {
  currentView: ActiveView;
  collapsed: boolean;
  state: OrchestratorState;
  hubUnreadCount?: number;
  onSelect: (view: ActiveView) => void;
}

type NavItem = {
  id: ActiveView;
  label: string;
  kbd: string;
  icon?: typeof LayoutGrid;
  monogram?: string;
  tone?: "codex" | "claude" | "antigravity";
  statusDot?: "connected" | "reconnecting" | null;
  badgeCount?: number;
};

export function Sidebar({ currentView, collapsed, state, hubUnreadCount = 0, onSelect }: SidebarProps) {
  const t = getStrings(state.settings.language);
  const isMac = state.diagnostics.platform === "darwin";

  const hasPendingTask = state.hub.tasks.some(
    (task) => task.toPeerId === state.hub.peerId && task.status === "pending"
  );
  const hubDot = hasPendingTask
    ? "reconnecting"
    : state.hub.status === "connected"
      ? "connected"
      : state.hub.status === "reconnecting" || state.hub.status === "starting"
        ? "reconnecting"
        : null;

  const quotaItems: NavItem[] = [
    { id: "overview", label: t.views.overview, icon: LayoutGrid, kbd: "1" },
    { id: "codex", label: t.views.codex, monogram: "CX", tone: "codex", kbd: "2" },
    { id: "claude", label: t.views.claude, monogram: "CC", tone: "claude", kbd: "3" },
    { id: "antigravity", label: t.views.antigravity, monogram: "AGY", tone: "antigravity", kbd: "4" }
  ];

  const collabItems: NavItem[] = [
    {
      id: "hub",
      label: t.views.hub,
      icon: Radio,
      kbd: "5",
      statusDot: hubDot,
      badgeCount: hubUnreadCount
    }
  ];

  const settingsItem: NavItem = {
    id: "settings",
    label: t.views.settings,
    icon: Settings,
    kbd: ","
  };

  const renderItem = (item: NavItem) => {
    const isActive = currentView === item.id;
    const IconComponent = item.icon;
    return (
      <button
        key={item.id}
        type="button"
        className={`nav-item${isActive ? " nav-item--active" : ""}`}
        onClick={() => onSelect(item.id)}
        title={item.label}
        aria-label={item.label}
      >
        {item.monogram ? (
          <span
            className={`provider-monogram provider-monogram--${item.tone}${isActive ? " is-active" : ""}`}
            aria-hidden="true"
          >
            {item.monogram}
          </span>
        ) : IconComponent ? (
          <span className="nav-item__icon" aria-hidden="true">
            <IconComponent size={16} strokeWidth={1.75} />
            {item.statusDot && (
              <span className={`nav-item__dot nav-item__dot--${item.statusDot}`} aria-hidden="true" />
            )}
          </span>
        ) : null}
        <span className="nav-item__label">{item.label}</span>
        {item.badgeCount && item.badgeCount > 0 && !isActive ? (
          <span className="nav-item__badge tabular">{item.badgeCount > 99 ? "99+" : item.badgeCount}</span>
        ) : (
          <span className="nav-item__kbd tabular">{isMac ? `⌘${item.kbd}` : `^${item.kbd}`}</span>
        )}
      </button>
    );
  };

  return (
    <aside className={`sidebar${collapsed ? " sidebar--collapsed" : ""}`}>
      {isMac && <div className="sidebar__traffic" />}

      <div className="sidebar__brand" style={isMac ? undefined : { marginTop: 12 }}>
        <img
          src="./icon.png"
          alt="Orchestrator"
          className={`sidebar__app-icon${collapsed ? "" : " sidebar__app-icon--sm"}`}
        />
        {!collapsed && <span className="sidebar__wordmark">Orchestrator</span>}
      </div>

      <nav className="sidebar__nav" aria-label="Navigation">
        {!collapsed && <span className="sidebar__group-label">{t.nav.quotasGroup}</span>}
        {quotaItems.map(renderItem)}

        {collapsed ? (
          <div className="sidebar__divider" aria-hidden="true" />
        ) : (
          <span className="sidebar__group-label sidebar__group-label--spaced">{t.nav.collabGroup}</span>
        )}
        {collabItems.map(renderItem)}

        <div className="sidebar__divider" aria-hidden="true" />
        {renderItem(settingsItem)}
      </nav>

      <div className="sidebar__footer" title={t.nav.localTooltip} aria-label={t.nav.localTooltip}>
        <Lock size={13} strokeWidth={1.85} className="sidebar__lock-icon" aria-hidden="true" />
        <span>{t.nav.local}</span>
      </div>
    </aside>
  );
}
