import { useEffect, useState } from "react";
import { Send, X } from "lucide-react";
import type { AppLanguage, HubState, HubTaskTargetAgent } from "../../electron/core/types";
import { getStrings } from "../lib/i18n";

interface HubDelegateTaskModalProps {
  lang: AppLanguage;
  hub: HubState;
  onClose: () => void;
}

const AGENT_OPTIONS: Array<{ id: HubTaskTargetAgent; label: string }> = [
  { id: "codex", label: "Codex" },
  { id: "antigravity", label: "Antigravity" },
  { id: "claude", label: "Claude" }
];

export function HubDelegateTaskModal({ lang, hub, onClose }: HubDelegateTaskModalProps) {
  const t = getStrings(lang);
  const remotePeers = hub.peers.filter((p) => p.peerId !== hub.peerId);
  const [peerId, setPeerId] = useState(remotePeers[0]?.peerId ?? "");
  const [agent, setAgent] = useState<HubTaskTargetAgent>("codex");
  const [branch, setBranch] = useState("");
  const [prompt, setPrompt] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const selectedPeer = remotePeers.find((p) => p.peerId === peerId) ?? null;

  useEffect(() => {
    if (!selectedPeer && remotePeers.length > 0) {
      setPeerId(remotePeers[0].peerId);
    }
  }, [remotePeers, selectedPeer]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!peerId || !prompt.trim() || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await window.orchestrator.hubCreateTask({
        toPeerId: peerId,
        targetAgent: agent,
        prompt: prompt.trim(),
        branch: branch.trim() || undefined
      });
      if (res.ok) {
        onClose();
      } else {
        setError(res.error ?? "Failed to send task request.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose} role="presentation">
      <div
        className="modal hub-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="hub-delegate-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal__head">
          <div>
            <h2 id="hub-delegate-title">{t.hub.delegateTitle}</h2>
            <span className="hub-modal__sub">{t.hub.delegateSub}</span>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label={t.hub.modalClose}>
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        {remotePeers.length === 0 ? (
          <div className="hub-modal__body">
            <p className="hub-modal__hint">{t.hub.delegateNoPeers}</p>
          </div>
        ) : (
          <form className="hub-modal__body" onSubmit={(e) => void handleSubmit(e)}>
            {error && (
              <div className="banner" role="alert">
                <span>{error}</span>
              </div>
            )}

            <div className="hub-field">
              <label htmlFor="hub-delegate-peer">{t.hub.delegatePeerLabel}</label>
              <select
                id="hub-delegate-peer"
                value={peerId}
                onChange={(e) => setPeerId(e.target.value)}
              >
                {remotePeers.map((peer) => (
                  <option key={peer.peerId} value={peer.peerId}>
                    {peer.name} ({peer.platform === "darwin" ? "macOS" : peer.platform === "win32" ? "Windows" : peer.platform})
                  </option>
                ))}
              </select>
            </div>

            <div className="hub-field">
              <label>{t.hub.delegateAgentLabel}</label>
              <div className="hub-agent-choice-row">
                {AGENT_OPTIONS.map((opt) => {
                  const clis = selectedPeer?.availableClis;
                  const detected = clis ? clis.includes(opt.id) : true;
                  const isSelected = agent === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      className={`hub-agent-choice${isSelected ? " is-selected" : ""}`}
                      onClick={() => setAgent(opt.id)}
                    >
                      <strong>{opt.label}</strong>
                      {clis && clis.length > 0 && (
                        <span>{detected ? t.hub.cliDetected : t.hub.cliMissing}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="hub-field">
              <label htmlFor="hub-delegate-branch">{t.hub.delegateBranchLabel}</label>
              <input
                id="hub-delegate-branch"
                type="text"
                className="mono-input"
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                placeholder="feat/auth"
              />
            </div>

            <div className="hub-field">
              <label htmlFor="hub-delegate-prompt">{t.hub.delegatePromptLabel}</label>
              <textarea
                id="hub-delegate-prompt"
                rows={4}
                className="hub-textarea"
                value={prompt}
                maxLength={2000}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder={t.hub.delegatePromptPlaceholder}
                required
              />
            </div>

            <div className="hub-modal__footer">
              <button type="button" className="btn btn--sm" onClick={onClose}>
                {t.hub.modalClose}
              </button>
              <button
                type="submit"
                className="btn btn--primary btn--sm"
                disabled={submitting || !prompt.trim() || !peerId}
              >
                <Send size={13} aria-hidden="true" />
                {submitting ? t.hub.delegateSending : t.hub.delegateSend}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
