import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Copy,
  KeyRound,
  Lock,
  LogOut,
  Play,
  Plug,
  RefreshCw,
  Search,
  Send,
  Share2,
  Shield,
  ShieldAlert,
  Square,
  Trash2,
  Wifi
} from "lucide-react";
import type {
  HubAgentSource,
  HubMessage,
  HubMessageKind,
  HubTaskRequest,
  OrchestratorState
} from "../../electron/core/types";
import { getStrings } from "../lib/i18n";
import { HubDelegateTaskModal } from "./HubDelegateTaskModal";
import { HubTaskApprovalModal } from "./HubTaskApprovalModal";
import { HubTaskTrustModal } from "./HubTaskTrustModal";

interface AgentHubViewProps {
  state: OrchestratorState;
  onOpenIntegrations: () => void;
}

type FeedFilter = "all" | "agents" | "chat";

function formatClock(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

function osLabel(platform: string): string {
  if (platform === "darwin") return "macOS";
  if (platform === "win32") return "Win";
  if (platform === "linux") return "Linux";
  return platform;
}

function agentBadgeClass(agent: HubAgentSource): string {
  if (agent === "codex") return "pill pill--accent";
  if (agent === "claude") return "pill pill--claude";
  if (agent === "antigravity") return "pill pill--lilac";
  return "pill";
}

function kindBadgeClass(kind: HubMessageKind): string {
  if (kind === "blocked") return "pill pill--danger";
  if (kind === "handoff") return "pill pill--warning";
  if (kind === "done") return "pill pill--accent";
  if (kind === "started") return "pill pill--lilac";
  return "pill";
}

function agentDisplayName(msg: HubMessage): string {
  if (msg.agentLabel) return msg.agentLabel;
  if (msg.agent === "codex") return "Codex";
  if (msg.agent === "claude") return "Claude";
  if (msg.agent === "antigravity") return "Antigravity";
  if (msg.agent === "cursor") return "Cursor";
  if (msg.agent === "chatgpt") return "ChatGPT";
  if (msg.agent === "human") return "Human";
  return msg.agent;
}

export function AgentHubView({ state, onOpenIntegrations }: AgentHubViewProps) {
  const { hub, settings, diagnostics } = state;
  const lang = settings.language;
  const t = getStrings(lang);

  const [roomName, setRoomName] = useState("Hackathon");
  const [portInput, setPortInput] = useState(String(settings.hubPort || 47821));
  const [hostPassword, setHostPassword] = useState("");
  const [inviteInput, setInviteInput] = useState("");
  const [manualKey, setManualKey] = useState("");
  const [joinPassword, setJoinPassword] = useState("");
  const [roomPasswordDraft, setRoomPasswordDraft] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [filter, setFilter] = useState<FeedFilter>("all");
  const [search, setSearch] = useState("");
  const [selectedPeerId, setSelectedPeerId] = useState<string | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [delegateOpen, setDelegateOpen] = useState(false);
  const [trustOpen, setTrustOpen] = useState(false);
  const [trustInitialPeerId, setTrustInitialPeerId] = useState<string | null>(null);
  const [approvalTaskId, setApprovalTaskId] = useState<string | null>(null);
  const [tasksExpanded, setTasksExpanded] = useState(false);
  const autoOpenedTaskIdsRef = useRef<Set<string>>(new Set());

  const [composerText, setComposerText] = useState("");
  const [composerKind, setComposerKind] = useState<HubMessageKind>("chat");
  const [composerBranch, setComposerBranch] = useState("");
  const [isSending, setIsSending] = useState(false);

  const feedRef = useRef<HTMLDivElement | null>(null);
  const inviteRef = useRef<HTMLDivElement | null>(null);

  const isActiveRoom = hub.mode !== "off";
  const installedCount = hub.integrations.filter((i) => i.installed).length;
  const remotePeers = hub.peers.filter((p) => p.peerId !== hub.peerId);
  const pendingIncomingTasks = useMemo(
    () => hub.tasks.filter((task) => task.toPeerId === hub.peerId && task.status === "pending"),
    [hub.tasks, hub.peerId]
  );
  const approvalTask: HubTaskRequest | null = approvalTaskId
    ? pendingIncomingTasks.find((tItem) => tItem.id === approvalTaskId) ?? null
    : null;

  useEffect(() => {
    if (pendingIncomingTasks.length === 0) return;
    const newest = pendingIncomingTasks[pendingIncomingTasks.length - 1];
    if (!autoOpenedTaskIdsRef.current.has(newest.id)) {
      autoOpenedTaskIdsRef.current.add(newest.id);
      setApprovalTaskId(newest.id);
    }
  }, [pendingIncomingTasks]);

  useEffect(() => {
    setPortInput(String(settings.hubPort || 47821));
  }, [settings.hubPort]);

  useEffect(() => {
    if (!inviteOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (inviteRef.current && !inviteRef.current.contains(e.target as Node)) {
        setInviteOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setInviteOpen(false);
    };
    document.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [inviteOpen]);

  const filteredMessages = useMemo(() => {
    const q = search.trim().toLowerCase();
    return hub.messages.filter((msg) => {
      if (filter === "agents" && msg.agent === "human") return false;
      if (filter === "chat" && msg.kind !== "chat" && msg.agent !== "human") return false;
      if (selectedPeerId && msg.senderId !== selectedPeerId) return false;
      if (q) {
        const hay = `${msg.text} ${msg.senderName} ${msg.branch ?? ""} ${msg.agent} ${(msg.files ?? []).join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [hub.messages, filter, search, selectedPeerId]);

  useEffect(() => {
    const el = feedRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distanceFromBottom < 140) {
      el.scrollTop = el.scrollHeight;
    }
  }, [filteredMessages.length]);

  const handleHost = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setIsSubmitting(true);
    try {
      const parsedPort = Number(portInput);
      const res = await window.orchestrator.hubStartHost({
        roomName: roomName.trim() || "Orchestrator Hub",
        port: Number.isFinite(parsedPort) ? parsedPort : 47821,
        password: hostPassword.trim() || undefined
      });
      if (!res.ok) setLocalError(res.error ?? "Could not start room.");
      else setHostPassword("");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setIsSubmitting(true);
    try {
      const res = await window.orchestrator.hubJoinRoom({
        inviteOrUrl: inviteInput.trim(),
        roomKey: manualKey.trim() || undefined,
        password: joinPassword.trim() || undefined
      });
      if (!res.ok) {
        setLocalError(res.error ?? "Could not join room.");
        if (res.code === "PASSWORD_REQUIRED" || res.code === "INVALID_PASSWORD") {
          document.getElementById("hub-join-password")?.focus();
        }
      } else {
        setInviteInput("");
        setManualKey("");
        setJoinPassword("");
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSaveRoomPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await window.orchestrator.hubSetPassword(roomPasswordDraft.trim() || null);
    if (res.ok) setRoomPasswordDraft("");
    else setLocalError(res.error ?? "Could not update password.");
  };

  const handleRemoveRoomPassword = async () => {
    const res = await window.orchestrator.hubSetPassword(null);
    if (res.ok) setRoomPasswordDraft("");
    else setLocalError(res.error ?? "Could not remove password.");
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = composerText.trim();
    if (!text || isSending) return;
    setIsSending(true);
    setLocalError(null);
    try {
      const res = await window.orchestrator.hubSendMessage({
        text,
        kind: composerKind,
        agent: "human",
        branch: composerBranch.trim() || undefined
      });
      if (res.ok) {
        setComposerText("");
        requestAnimationFrame(() => {
          if (feedRef.current) feedRef.current.scrollTop = feedRef.current.scrollHeight;
        });
      } else {
        setLocalError(res.error ?? "Failed to send message.");
      }
    } finally {
      setIsSending(false);
    }
  };

  const displayError = localError ?? hub.errorMessage;

  if (!isActiveRoom) {
    return (
      <div className="hub-lobby">
        <div className="hub-lobby__intro">
          <h1>{t.hub.lobbyTitle}</h1>
          <p>{t.hub.lobbySub}</p>
        </div>

        {displayError && (
          <div className="banner" role="alert">
            <span>{displayError}</span>
          </div>
        )}

        <div className="hub-lobby__grid">
          <form className="hub-card" onSubmit={(e) => void handleHost(e)}>
            <div className="hub-card__head">
              <h2>{t.hub.hostTitle}</h2>
              <span>{t.hub.hostSub}</span>
            </div>

            <div className="hub-field">
              <label htmlFor="hub-room-name">{t.hub.roomNameLabel}</label>
              <input
                id="hub-room-name"
                type="text"
                value={roomName}
                maxLength={64}
                onChange={(e) => setRoomName(e.target.value)}
                placeholder={t.hub.roomNamePlaceholder}
              />
            </div>

            <div className="hub-field-row">
              <div className="hub-field hub-field--narrow">
                <label htmlFor="hub-room-port">{t.hub.portLabel}</label>
                <input
                  id="hub-room-port"
                  type="number"
                  min={1024}
                  max={65535}
                  value={portInput}
                  onChange={(e) => setPortInput(e.target.value)}
                />
              </div>

              <div className="hub-field">
                <label htmlFor="hub-host-password">{t.hub.passwordLabel}</label>
                <input
                  id="hub-host-password"
                  type="password"
                  value={hostPassword}
                  onChange={(e) => setHostPassword(e.target.value)}
                  placeholder={t.hub.passwordPlaceholder}
                  autoComplete="new-password"
                />
              </div>
            </div>

            <button
              type="submit"
              className="btn btn--primary hub-card__submit"
              disabled={isSubmitting || hub.status === "starting"}
            >
              <Wifi size={14} aria-hidden="true" />
              {isSubmitting ? t.hub.starting : t.hub.startRoom}
            </button>
          </form>

          <form className="hub-card" onSubmit={(e) => void handleJoin(e)}>
            <div className="hub-card__head">
              <h2>{t.hub.joinTitle}</h2>
              <span>{t.hub.joinSub}</span>
            </div>

            <div className="hub-field">
              <label htmlFor="hub-invite-input">{t.hub.inviteLabel}</label>
              <input
                id="hub-invite-input"
                type="text"
                value={inviteInput}
                onChange={(e) => setInviteInput(e.target.value)}
                placeholder={t.hub.invitePlaceholder}
                className="mono-input"
              />
            </div>

            <div className="hub-field">
              <label htmlFor="hub-key-input">{t.hub.keyLabel}</label>
              <input
                id="hub-key-input"
                type="text"
                value={manualKey}
                onChange={(e) => setManualKey(e.target.value)}
                placeholder={t.hub.keyPlaceholder}
                className="mono-input"
              />
            </div>

            <div className="hub-field">
              <label htmlFor="hub-join-password">{t.hub.passwordJoinLabel}</label>
              <input
                id="hub-join-password"
                type="password"
                value={joinPassword}
                onChange={(e) => setJoinPassword(e.target.value)}
                placeholder={t.hub.passwordPlaceholder}
                autoComplete="current-password"
              />
            </div>

            <button
              type="submit"
              className="btn btn--primary hub-card__submit"
              disabled={isSubmitting || !inviteInput.trim()}
            >
              <KeyRound size={14} aria-hidden="true" />
              {isSubmitting ? t.hub.joining : t.hub.joinRoom}
            </button>
          </form>
        </div>

        {hub.discoveredRooms.length > 0 && (
          <section className="section">
            <div className="section-bar">
              <div className="section-bar__title">
                <h2>{t.hub.nearbyTitle}</h2>
                <span className="section-bar__count tabular">{hub.discoveredRooms.length}</span>
              </div>
              <span className="hub-subtle">{t.hub.nearbyHint}</span>
            </div>
            <div className="roster">
              {hub.discoveredRooms.map((room) => (
                <div className="hub-discovered-row" key={`${room.ip}:${room.port}`}>
                  <div className="hub-discovered-row__info">
                    <strong>{room.roomName}</strong>
                    <span className="mono-path">
                      {room.hostName} · {room.ip}:{room.port}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="btn btn--sm"
                    onClick={() => {
                      setInviteInput(`orch://${room.ip}:${room.port}`);
                      document.getElementById("hub-key-input")?.focus();
                    }}
                  >
                    {t.hub.nearbyUse}
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}

        <div className="hub-agents-bar">
          <div className="hub-agents-bar__info">
            <div className="hub-agents-bar__title">
              <strong>{t.hub.agentsBarTitle}</strong>
              <span className="hub-subtle tabular">
                {t.hub.agentsBarSub(installedCount, hub.integrations.length)}
              </span>
            </div>
            <div className="hub-agents-bar__pills">
              {hub.integrations.map((item) => (
                <span key={item.target} className={`pill${item.installed ? " pill--accent" : ""}`}>
                  {item.label}
                </span>
              ))}
            </div>
          </div>
          <button type="button" className="btn btn--sm" onClick={onOpenIntegrations}>
            <Plug size={13} aria-hidden="true" />
            {t.hub.configureAgents}
          </button>
        </div>

        <p className="hub-footnote">
          {t.hub.relayHint}
          {diagnostics.platform === "win32" ? ` ${t.hub.windowsFirewallHint}` : ""}
        </p>
      </div>
    );
  }

  return (
    <div className="hub-room">
      <div className="hub-room-bar">
        <div className="hub-room-bar__left">
          <span
            className={`dot${hub.status === "connected" ? " dot--codex" : hub.status === "reconnecting" || hub.status === "starting" ? " dot--pending" : " dot--exhausted"}`}
            aria-hidden="true"
          />
          <strong className="hub-room-bar__name">{hub.roomName || t.views.hub}</strong>
          <span className="pill">{hub.mode === "host" ? t.hub.statusHost : t.hub.statusClient}</span>
          {hub.hasPassword && (
            <span className="pill pill--accent">
              <Lock size={10} aria-hidden="true" />
              {t.hub.passwordProtectedPill}
            </span>
          )}
          {hub.trustedAutoApprovePeerIds.length > 0 && (
            <button
              type="button"
              className="pill pill--danger hub-auto-pill"
              onClick={() => void window.orchestrator.hubRevokeAllAutoApprove()}
              title={t.hub.trustRevokeAll}
            >
              <ShieldAlert size={11} aria-hidden="true" />
              {t.hub.autoPill(hub.trustedAutoApprovePeerIds.length)} · {t.hub.trustRevoke}
            </button>
          )}
          {hub.status === "reconnecting" && <span className="pill pill--warning">{t.hub.statusReconnecting}</span>}
          {hub.status === "starting" && <span className="pill pill--warning">{t.hub.statusConnecting}</span>}
          <span className="hub-subtle tabular">{t.hub.peersCount(hub.peers.length)}</span>
        </div>

        <div className="hub-room-bar__actions">
          <button
            type="button"
            className="btn btn--sm"
            disabled={remotePeers.length === 0}
            title={remotePeers.length === 0 ? t.hub.delegateNoPeers : t.hub.delegateBtn}
            onClick={() => setDelegateOpen(true)}
          >
            <Play size={12} aria-hidden="true" />
            {t.hub.delegateBtn}
          </button>

          <button
            type="button"
            className="btn btn--sm"
            onClick={() => {
              setTrustInitialPeerId(null);
              setTrustOpen(true);
            }}
          >
            <Shield size={12} aria-hidden="true" />
            {t.hub.trustBtn}
          </button>

          <div className="hub-invite-anchor" ref={inviteRef}>
            <button
              type="button"
              className="btn btn--sm"
              aria-expanded={inviteOpen}
              onClick={() => setInviteOpen((v) => !v)}
            >
              <Share2 size={13} aria-hidden="true" />
              {t.hub.shareInvite}
            </button>

            {inviteOpen && (
              <div className="hub-invite-popover" role="dialog" aria-label={t.hub.inviteTitle}>
                <div className="hub-invite-popover__head">
                  <strong>{t.hub.inviteTitle}</strong>
                </div>

                {hub.mode === "host" && hub.localIps.length > 1 && (
                  <div className="hub-field">
                    <label htmlFor="hub-ip-select">{t.hub.ipLabel}</label>
                    <select
                      id="hub-ip-select"
                      value={hub.selectedIp ?? hub.localIps[0]}
                      onChange={(e) => void window.orchestrator.hubSelectIp(e.target.value)}
                    >
                      {hub.localIps.map((ip) => (
                        <option key={ip} value={ip}>{ip}</option>
                      ))}
                    </select>
                  </div>
                )}

                {hub.inviteCode && (
                  <div className="hub-field">
                    <label>{t.hub.inviteCodeLabel}</label>
                    <div className="hub-copy-row">
                      <code className="hub-copy-val">{hub.inviteCode}</code>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={t.hub.copyInvite}
                        onClick={() => void window.orchestrator.copyText(hub.inviteCode!, t.hub.copiedInvite)}
                      >
                        <Copy size={13} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                )}

                {hub.roomKey && (
                  <div className="hub-field">
                    <label>{t.hub.roomKeyLabel}</label>
                    <div className="hub-copy-row">
                      <code className="hub-copy-val">{hub.roomKey}</code>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={t.hub.copyKey}
                        onClick={() => void window.orchestrator.copyText(hub.roomKey!, t.hub.copiedKey)}
                      >
                        <Copy size={13} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                )}

                {hub.mode === "host" && (
                  <>
                    <div className="hub-popover-divider" aria-hidden="true" />
                    <form className="hub-field" onSubmit={(e) => void handleSaveRoomPassword(e)}>
                      <div className="hub-int-head">
                        <label htmlFor="hub-room-pw-edit">{t.hub.passwordLabel}</label>
                        <span className={`pill${hub.hasPassword ? " pill--accent" : ""}`}>
                          {hub.hasPassword ? t.hub.passwordActive : t.hub.passwordNone}
                        </span>
                      </div>
                      <div className="hub-password-row">
                        <input
                          id="hub-room-pw-edit"
                          type="password"
                          value={roomPasswordDraft}
                          onChange={(e) => setRoomPasswordDraft(e.target.value)}
                          placeholder={t.hub.passwordNewPlaceholder}
                          autoComplete="new-password"
                        />
                        <button
                          type="submit"
                          className="btn btn--sm"
                          disabled={!roomPasswordDraft.trim()}
                        >
                          {t.hub.passwordSave}
                        </button>
                      </div>
                    </form>

                    <div className="hub-popover-actions">
                      <button
                        type="button"
                        className="btn btn--sm"
                        onClick={() => void window.orchestrator.hubRegenerateKey()}
                      >
                        <RefreshCw size={12} aria-hidden="true" />
                        {t.hub.regenerateKey}
                      </button>
                      {hub.hasPassword && (
                        <button
                          type="button"
                          className="btn btn--sm"
                          onClick={() => void handleRemoveRoomPassword()}
                        >
                          {t.hub.passwordRemove}
                        </button>
                      )}
                    </div>
                  </>
                )}

                {diagnostics.platform === "win32" && (
                  <span className="hub-subtle hub-popover-note">{t.hub.windowsFirewallHint}</span>
                )}
              </div>
            )}
          </div>

          <button type="button" className="btn btn--sm" onClick={onOpenIntegrations}>
            <Plug size={13} aria-hidden="true" />
            {t.hub.configureAgents}
          </button>

          <button
            type="button"
            className="btn btn--sm"
            onClick={() => void window.orchestrator.hubDisconnect()}
          >
            <LogOut size={13} aria-hidden="true" />
            {hub.mode === "host" ? t.hub.stopRoom : t.hub.leaveRoom}
          </button>
        </div>
      </div>

      {displayError && (
        <div className="banner" role="alert">
          <span>{displayError}</span>
        </div>
      )}

      {pendingIncomingTasks.length > 0 && (
        <div className="hub-pending-banner" role="alert">
          <div className="hub-pending-banner__info">
            <ShieldAlert size={15} aria-hidden="true" />
            <span>
              {t.hub.pendingBanner(
                pendingIncomingTasks[0].fromPeerName,
                pendingIncomingTasks[0].targetAgent
              )}
            </span>
            {pendingIncomingTasks.length > 1 && (
              <span className="pill pill--warning tabular">+{pendingIncomingTasks.length - 1}</span>
            )}
          </div>
          <button
            type="button"
            className="btn btn--primary btn--sm"
            onClick={() => setApprovalTaskId(pendingIncomingTasks[0].id)}
          >
            {t.hub.pendingReview}
          </button>
        </div>
      )}

      {hub.tasks.length > 0 && (
        <div className="hub-task-strip">
          <button
            type="button"
            className="hub-task-strip__toggle"
            aria-expanded={tasksExpanded}
            onClick={() => setTasksExpanded((v) => !v)}
          >
            {tasksExpanded ? <ChevronDown size={13} aria-hidden="true" /> : <ChevronRight size={13} aria-hidden="true" />}
            <strong>{t.hub.tasksHeading}</strong>
            <span className="hub-subtle tabular">{hub.tasks.length}</span>
          </button>

          {tasksExpanded && (
            <div className="hub-task-list">
              {[...hub.tasks].reverse().slice(0, 12).map((task) => {
                const isMineRunning = task.toPeerId === hub.peerId && task.status === "running";
                const isMinePending = task.toPeerId === hub.peerId && task.status === "pending";
                const statusClass =
                  task.status === "completed"
                    ? "pill pill--accent"
                    : task.status === "failed" || task.status === "rejected"
                      ? "pill pill--danger"
                      : task.status === "running" || task.status === "pending"
                        ? "pill pill--warning"
                        : "pill";
                return (
                  <div className="hub-task-item" key={task.id}>
                    <div className="hub-task-item__head">
                      <span className={statusClass}>{t.hub.taskStatuses[task.status]}</span>
                      {task.autoApproved && <span className="pill pill--danger">{t.hub.taskAutoTag}</span>}
                      <strong>
                        {task.fromPeerName} → {task.toPeerName}
                      </strong>
                      <span className="pill">{task.targetAgent}</span>
                      {isMinePending && (
                        <button
                          type="button"
                          className="btn btn--primary btn--sm hub-task-item__btn"
                          onClick={() => setApprovalTaskId(task.id)}
                        >
                          {t.hub.pendingReview}
                        </button>
                      )}
                      {isMineRunning && (
                        <button
                          type="button"
                          className="btn btn--sm hub-task-item__btn"
                          onClick={() => void window.orchestrator.hubCancelTask(task.id)}
                        >
                          <Square size={11} aria-hidden="true" />
                          {t.hub.taskCancel}
                        </button>
                      )}
                    </div>
                    <span className="hub-task-item__prompt">{task.prompt}</span>
                    {task.errorMessage && <span className="hub-inline-error hub-subtle">{task.errorMessage}</span>}
                    {task.outputSummary && task.status === "completed" && (
                      <span className="hub-subtle hub-task-item__out">{task.outputSummary}</span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      <div className="hub-peers" role="list" aria-label={t.hub.peersCount(hub.peers.length)}>
        <button
          type="button"
          className={`hub-peer-chip${selectedPeerId === null ? " is-selected" : ""}`}
          onClick={() => setSelectedPeerId(null)}
        >
          {t.hub.allPeers}
        </button>
        {hub.peers.map((peer) => {
          const isSelected = selectedPeerId === peer.peerId;
          return (
            <button
              key={peer.peerId}
              type="button"
              className={`hub-peer-chip${isSelected ? " is-selected" : ""}`}
              onClick={() => setSelectedPeerId(isSelected ? null : peer.peerId)}
            >
              <span className={`dot ${peer.role === "host" ? "dot--codex" : "dot--antigravity"}`} aria-hidden="true" />
              <strong>{peer.name}</strong>
              <span className="hub-peer-chip__os">{osLabel(peer.platform)}</span>
              {peer.lastBranch && <code className="hub-peer-chip__branch">{peer.lastBranch}</code>}
            </button>
          );
        })}
      </div>

      <div className="hub-filter-bar">
        <div className="segmented">
          {(
            [
              ["all", t.hub.filterAll],
              ["agents", t.hub.filterAgents],
              ["chat", t.hub.filterChat]
            ] as Array<[FeedFilter, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={filter === id ? "is-selected" : ""}
              onClick={() => setFilter(id)}
            >
              {label}
            </button>
          ))}
        </div>

        <label className="hub-search">
          <Search size={13} aria-hidden="true" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t.hub.searchPlaceholder}
            aria-label={t.hub.searchPlaceholder}
          />
        </label>

        {hub.mode === "host" && hub.messages.length > 0 && (
          <button
            type="button"
            className="icon-btn"
            title={t.hub.clearMessages}
            aria-label={t.hub.clearMessages}
            onClick={() => void window.orchestrator.hubClearMessages()}
          >
            <Trash2 size={14} aria-hidden="true" />
          </button>
        )}
      </div>

      <div className="hub-feed" ref={feedRef}>
        {filteredMessages.length === 0 ? (
          <div className="hub-feed__empty">
            <strong>{hub.messages.length === 0 ? t.hub.emptyRoomTitle : t.hub.emptyFiltered}</strong>
            {hub.messages.length === 0 && <span>{t.hub.emptyRoomBody}</span>}
          </div>
        ) : (
          filteredMessages.map((msg) => (
            <article key={msg.id} className={`hub-msg${msg.kind === "blocked" ? " hub-msg--blocked" : ""}`}>
              <div className="hub-msg__head">
                <span className="hub-msg__sender">{msg.senderName}</span>
                <span className="hub-msg__os">{osLabel(msg.platform)}</span>
                <span className={agentBadgeClass(msg.agent)}>{agentDisplayName(msg)}</span>
                {msg.kind !== "chat" && (
                  <span className={kindBadgeClass(msg.kind)}>{t.hub.kinds[msg.kind]}</span>
                )}
                {msg.branch && <code className="hub-branch-chip">{msg.branch}</code>}
                <time className="hub-msg__time tabular" dateTime={msg.timestamp}>
                  {formatClock(msg.timestamp)}
                </time>
              </div>
              <p className="hub-msg__body">{msg.text}</p>
              {msg.files && msg.files.length > 0 && (
                <div className="hub-msg__files">
                  {msg.files.map((file) => (
                    <code key={file} className="hub-file-chip">{file}</code>
                  ))}
                </div>
              )}
            </article>
          ))
        )}
      </div>

      <form className="hub-composer" onSubmit={(e) => void handleSend(e)}>
        <select
          value={composerKind}
          onChange={(e) => setComposerKind(e.target.value as HubMessageKind)}
          aria-label="Message type"
        >
          <option value="chat">{t.hub.kinds.chat}</option>
          <option value="started">{t.hub.kinds.started}</option>
          <option value="done">{t.hub.kinds.done}</option>
          <option value="blocked">{t.hub.kinds.blocked}</option>
          <option value="handoff">{t.hub.kinds.handoff}</option>
        </select>

        <input
          type="text"
          className="hub-composer__branch mono-input"
          value={composerBranch}
          onChange={(e) => setComposerBranch(e.target.value)}
          placeholder={t.hub.branchPlaceholder}
          aria-label={t.hub.branchPlaceholder}
        />

        <input
          type="text"
          className="hub-composer__text"
          value={composerText}
          onChange={(e) => setComposerText(e.target.value)}
          placeholder={t.hub.composerPlaceholder}
          aria-label={t.hub.composerPlaceholder}
        />

        <button
          type="submit"
          className="btn btn--primary"
          disabled={!composerText.trim() || isSending || hub.status !== "connected"}
        >
          <Send size={13} aria-hidden="true" />
          {t.hub.send}
        </button>
      </form>

      {delegateOpen && (
        <HubDelegateTaskModal
          lang={lang}
          hub={hub}
          onClose={() => setDelegateOpen(false)}
        />
      )}

      {approvalTask && (
        <HubTaskApprovalModal
          lang={lang}
          task={approvalTask}
          workspaceDir={hub.workspaceDir}
          onOpenTrust={(peerId) => {
            setTrustInitialPeerId(peerId);
            setTrustOpen(true);
          }}
          onClose={() => setApprovalTaskId(null)}
        />
      )}

      {trustOpen && (
        <HubTaskTrustModal
          lang={lang}
          hub={hub}
          initialPeerId={trustInitialPeerId}
          onClose={() => setTrustOpen(false)}
        />
      )}
    </div>
  );
}
