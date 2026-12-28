import { useEffect, useState } from "react";
import { FolderOpen, Play, ShieldAlert, X } from "lucide-react";
import type { AppLanguage, HubTaskRequest } from "../../electron/core/types";
import { getStrings } from "../lib/i18n";

interface HubTaskApprovalModalProps {
  lang: AppLanguage;
  task: HubTaskRequest;
  workspaceDir: string;
  onOpenTrust: (peerId: string) => void;
  onClose: () => void;
}

export function HubTaskApprovalModal({
  lang,
  task,
  workspaceDir,
  onOpenTrust,
  onClose
}: HubTaskApprovalModalProps) {
  const t = getStrings(lang);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const handlePickDir = async () => {
    setError(null);
    await window.orchestrator.hubPickWorkspaceDir();
  };

  const handleApprove = async () => {
    if (!workspaceDir || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await window.orchestrator.hubApproveTask({
        taskId: task.id,
        workingDir: workspaceDir
      });
      if (res.ok) onClose();
      else setError(res.error ?? "Failed to start task.");
    } finally {
      setBusy(false);
    }
  };

  const handleReject = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await window.orchestrator.hubRejectTask(task.id);
      if (res.ok) onClose();
      else setError(res.error ?? "Failed to reject task.");
    } finally {
      setBusy(false);
    }
  };

  const agentName =
    task.targetAgent === "codex"
      ? "Codex"
      : task.targetAgent === "claude"
        ? "Claude"
        : "Antigravity";

  return (
    <div className="modal-backdrop" onClick={onClose} role="presentation">
      <div
        className="modal hub-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="hub-approval-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal__head">
          <div>
            <h2 id="hub-approval-title">{t.hub.approvalTitle}</h2>
            <span className="hub-modal__sub">{t.hub.approvalSub(task.fromPeerName, agentName)}</span>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label={t.hub.modalClose}>
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="hub-modal__body">
          {error && (
            <div className="banner" role="alert">
              <span>{error}</span>
            </div>
          )}

          <div className="hub-approval-meta">
            <span className="pill pill--warning">{agentName}</span>
            <span className="hub-subtle">{task.fromPeerName}</span>
            {task.branch && <code className="hub-branch-chip">{task.branch}</code>}
          </div>

          <div className="hub-field">
            <label>{t.hub.approvalPromptLabel}</label>
            <pre className="hub-task-prompt">{task.prompt}</pre>
          </div>

          <div className="hub-field">
            <label>{t.hub.workspaceLabel}</label>
            <div className="hub-workspace-row">
              <span className="mono-path hub-workspace-path">
                {workspaceDir || t.hub.workspaceUnset}
              </span>
              <button type="button" className="btn btn--sm" onClick={() => void handlePickDir()}>
                <FolderOpen size={13} aria-hidden="true" />
                {t.hub.workspacePick}
              </button>
            </div>
          </div>

          <button
            type="button"
            className="hub-trust-link"
            onClick={() => {
              onClose();
              onOpenTrust(task.fromPeerId);
            }}
          >
            <ShieldAlert size={13} aria-hidden="true" />
            {t.hub.approvalTrustLink}
          </button>
        </div>

        <div className="hub-modal__footer">
          <button type="button" className="btn btn--sm" disabled={busy} onClick={() => void handleReject()}>
            {t.hub.approvalRejectBtn}
          </button>
          <button
            type="button"
            className="btn btn--primary btn--sm"
            disabled={busy || !workspaceDir}
            onClick={() => void handleApprove()}
          >
            <Play size={13} aria-hidden="true" />
            {t.hub.approvalOnceBtn}
          </button>
        </div>
      </div>
    </div>
  );
}
