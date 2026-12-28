import { useEffect, useState } from "react";
import { FolderOpen, ShieldAlert, X } from "lucide-react";
import type { AppLanguage, HubState } from "../../electron/core/types";
import { getStrings } from "../lib/i18n";

interface HubTaskTrustModalProps {
  lang: AppLanguage;
  hub: HubState;
  initialPeerId?: string | null;
  onClose: () => void;
}

export function HubTaskTrustModal({ lang, hub, initialPeerId, onClose }: HubTaskTrustModalProps) {
  const t = getStrings(lang);
  const remotePeers = hub.peers.filter((p) => p.peerId !== hub.peerId);
  const untrustedPeers = remotePeers.filter((p) => !hub.trustedAutoApprovePeerIds.includes(p.peerId));
  const [selectedPeerId, setSelectedPeerId] = useState(initialPeerId || untrustedPeers[0]?.peerId || "");
  const [riskAccepted, setRiskAccepted] = useState(false);
  const [phrase, setPhrase] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!selectedPeerId && untrustedPeers.length > 0) {
      setSelectedPeerId(untrustedPeers[0].peerId);
    }
  }, [selectedPeerId, untrustedPeers]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const expectedWord = t.hub.trustPhraseWord;
  const phraseMatches = phrase.trim().toUpperCase() === expectedWord || phrase.trim().toUpperCase() === "ALLOW";
  const canEnable = Boolean(selectedPeerId && hub.workspaceDir && riskAccepted && phraseMatches && !busy);

  const handleEnable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEnable) return;
    setBusy(true);
    setError(null);
    try {
      const res = await window.orchestrator.hubSetPeerAutoApprove({
        peerId: selectedPeerId,
        enabled: true,
        confirmationPhrase: phrase.trim()
      });
      if (res.ok) {
        setRiskAccepted(false);
        setPhrase("");
      } else {
        setError(res.error ?? "Could not enable auto-approve.");
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async (peerId: string) => {
    await window.orchestrator.hubSetPeerAutoApprove({ peerId, enabled: false });
  };

  return (
    <div className="modal-backdrop" onClick={onClose} role="presentation">
      <div
        className="modal hub-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="hub-trust-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal__head">
          <div>
            <h2 id="hub-trust-title">{t.hub.trustTitle}</h2>
            <span className="hub-modal__sub">{t.hub.trustSub}</span>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label={t.hub.modalClose}>
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="hub-modal__body">
          <div className="hub-field">
            <label>{t.hub.workspaceLabel}</label>
            <div className="hub-workspace-row">
              <span className="mono-path hub-workspace-path">
                {hub.workspaceDir || t.hub.workspaceUnset}
              </span>
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => void window.orchestrator.hubPickWorkspaceDir()}
              >
                <FolderOpen size={13} aria-hidden="true" />
                {t.hub.workspacePick}
              </button>
            </div>
          </div>

          <div className="hub-field">
            <div className="hub-int-head">
              <label>{t.hub.trustActiveList}</label>
              {hub.trustedAutoApprovePeerIds.length > 0 && (
                <button
                  type="button"
                  className="hub-text-btn"
                  onClick={() => void window.orchestrator.hubRevokeAllAutoApprove()}
                >
                  {t.hub.trustRevokeAll}
                </button>
              )}
            </div>
            {hub.trustedAutoApprovePeerIds.length === 0 ? (
              <span className="hub-subtle">{t.hub.trustNone}</span>
            ) : (
              <div className="hub-trust-list">
                {hub.trustedAutoApprovePeerIds.map((pid) => {
                  const peer = hub.peers.find((p) => p.peerId === pid);
                  return (
                    <div key={pid} className="hub-trust-item">
                      <strong>{peer?.name ?? pid}</strong>
                      <button
                        type="button"
                        className="btn btn--sm"
                        onClick={() => void handleRevoke(pid)}
                      >
                        {t.hub.trustRevoke}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {untrustedPeers.length > 0 && (
            <form className="hub-trust-form" onSubmit={(e) => void handleEnable(e)}>
              <div className="hub-trust-warning" role="alert">
                <ShieldAlert size={16} aria-hidden="true" />
                <div>
                  <strong>{t.hub.trustWarningTitle}</strong>
                  <span>{t.hub.trustWarningBody}</span>
                </div>
              </div>

              {error && (
                <div className="banner" role="alert">
                  <span>{error}</span>
                </div>
              )}

              <div className="hub-field">
                <label htmlFor="hub-trust-peer">{t.hub.trustPeerLabel}</label>
                <select
                  id="hub-trust-peer"
                  value={selectedPeerId}
                  onChange={(e) => setSelectedPeerId(e.target.value)}
                >
                  {untrustedPeers.map((peer) => (
                    <option key={peer.peerId} value={peer.peerId}>
                      {peer.name}
                    </option>
                  ))}
                </select>
              </div>

              <label className="hub-checkbox-row">
                <input
                  type="checkbox"
                  checked={riskAccepted}
                  onChange={(e) => setRiskAccepted(e.target.checked)}
                />
                <span>{t.hub.trustRiskCheck}</span>
              </label>

              <div className="hub-field">
                <label htmlFor="hub-trust-phrase">{t.hub.trustPhraseLabel}</label>
                <input
                  id="hub-trust-phrase"
                  type="text"
                  className="mono-input"
                  value={phrase}
                  onChange={(e) => setPhrase(e.target.value)}
                  placeholder={expectedWord}
                  autoComplete="off"
                />
              </div>

              <button
                type="submit"
                className="btn btn--danger btn--sm"
                disabled={!canEnable}
              >
                {t.hub.trustEnableBtn}
              </button>
            </form>
          )}
        </div>

        <div className="hub-modal__footer">
          <span className="hub-modal__status">{t.hub.modalClose}</span>
          <button type="button" className="btn btn--sm" onClick={onClose}>
            {t.hub.modalDone}
          </button>
        </div>
      </div>
    </div>
  );
}
