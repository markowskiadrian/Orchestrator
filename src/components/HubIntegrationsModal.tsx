import { useEffect, useState } from "react";
import { Check, Copy, X } from "lucide-react";
import { buildAgentRulePrompt, buildCliSnippet, buildUniversalMcpJson } from "../../electron/core/hub-snippets";
import type { AppLanguage, HubAgentTarget, HubState } from "../../electron/core/types";
import { getStrings } from "../lib/i18n";

interface HubIntegrationsModalProps {
  lang: AppLanguage;
  hub: HubState;
  onClose: () => void;
}

type TabId = "auto" | "json" | "cli" | "rule";

export function HubIntegrationsModal({ lang, hub, onClose }: HubIntegrationsModalProps) {
  const t = getStrings(lang);
  const [tab, setTab] = useState<TabId>("auto");
  const [busyTarget, setBusyTarget] = useState<HubAgentTarget | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    void window.orchestrator.hubRefreshIntegrations();
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const jsonSnippet = buildUniversalMcpJson(hub.mcpScriptPath);
  const cliSnippet = buildCliSnippet(hub.mcpScriptPath);
  const ruleSnippet = buildAgentRulePrompt(lang);

  const handleToggle = async (target: HubAgentTarget, installed: boolean) => {
    setBusyTarget(target);
    setFeedback(null);
    try {
      const res = installed
        ? await window.orchestrator.hubUninstallIntegration(target)
        : await window.orchestrator.hubInstallIntegration(target);
      setFeedback(res.message);
    } finally {
      setBusyTarget(null);
    }
  };

  const handleCopy = (text: string) => {
    void window.orchestrator.copyText(text, t.hub.copiedSnippet);
  };

  return (
    <div className="modal-backdrop" onClick={onClose} role="presentation">
      <div
        className="modal hub-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="hub-integrations-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal__head">
          <div>
            <h2 id="hub-integrations-title">{t.hub.modalTitle}</h2>
            <span className="hub-modal__sub">{t.hub.modalSub}</span>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label={t.hub.modalClose}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="segmented hub-modal__tabs" role="tablist">
          {(
            [
              ["auto", t.hub.modalAutoTab],
              ["json", t.hub.modalJsonTab],
              ["cli", t.hub.modalCliTab],
              ["rule", t.hub.modalRuleTab]
            ] as Array<[TabId, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={tab === id ? "is-selected" : ""}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === "auto" && (
          <div className="hub-modal__body">
            {hub.integrations.map((item) => (
              <div className="method-card" key={item.target}>
                <div className="method-card__text">
                  <div className="hub-int-head">
                    <strong>{item.label}</strong>
                    <span className={`pill${item.installed ? " pill--accent" : ""}`}>
                      {item.installed ? t.hub.modalInstalled : item.detected ? t.hub.modalDetected : t.hub.modalNotDetected}
                    </span>
                  </div>
                  <span className="mono-path">{item.configPath}</span>
                  {item.error && <span className="hub-inline-error">{item.error}</span>}
                </div>
                <button
                  type="button"
                  className={`btn btn--sm${item.installed ? "" : " btn--primary"}`}
                  disabled={busyTarget === item.target}
                  onClick={() => void handleToggle(item.target, item.installed)}
                >
                  {item.installed ? (
                    t.hub.modalRemove
                  ) : (
                    <>
                      <Check size={13} aria-hidden="true" />
                      {t.hub.modalInstall}
                    </>
                  )}
                </button>
              </div>
            ))}
          </div>
        )}

        {tab === "json" && (
          <div className="hub-modal__body">
            <p className="hub-modal__hint">{t.hub.modalJsonHint}</p>
            <div className="hub-code-wrap">
              <pre className="hub-code-block">{jsonSnippet}</pre>
              <button
                type="button"
                className="btn btn--sm hub-code-copy"
                onClick={() => handleCopy(jsonSnippet)}
              >
                <Copy size={12} aria-hidden="true" />
                {t.hub.modalCopy}
              </button>
            </div>
          </div>
        )}

        {tab === "cli" && (
          <div className="hub-modal__body">
            <p className="hub-modal__hint">{t.hub.modalCliHint}</p>
            <div className="hub-code-wrap">
              <pre className="hub-code-block">{cliSnippet}</pre>
              <button
                type="button"
                className="btn btn--sm hub-code-copy"
                onClick={() => handleCopy(cliSnippet)}
              >
                <Copy size={12} aria-hidden="true" />
                {t.hub.modalCopy}
              </button>
            </div>
          </div>
        )}

        {tab === "rule" && (
          <div className="hub-modal__body">
            <p className="hub-modal__hint">{t.hub.modalRuleHint}</p>
            <div className="hub-code-wrap">
              <pre className="hub-code-block hub-code-block--wrap">{ruleSnippet}</pre>
              <button
                type="button"
                className="btn btn--sm hub-code-copy"
                onClick={() => handleCopy(ruleSnippet)}
              >
                <Copy size={12} aria-hidden="true" />
                {t.hub.modalCopy}
              </button>
            </div>
          </div>
        )}

        <div className="hub-modal__footer">
          <span className="hub-modal__status tabular">
            {feedback ?? (hub.bridgePort ? t.hub.bridgeReady(hub.bridgePort) : t.hub.bridgeDown)}
          </span>
          <button type="button" className="btn btn--primary btn--sm" onClick={onClose}>
            {t.hub.modalDone}
          </button>
        </div>
      </div>
    </div>
  );
}
