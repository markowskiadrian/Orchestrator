import { useState } from "react";
import { Check, FileJson, KeyRound, Terminal, X } from "lucide-react";
import type { AppLanguage, PlaceholderInput } from "../../electron/core/types";
import { getStrings } from "../lib/i18n";

interface Props {
  lang: AppLanguage;
  initialProvider?: "codex" | "claude";
  codexAvailable: boolean;
  authFileExists: boolean;
  isLoggingIn: boolean;
  onAddCodexBatch: (entries: PlaceholderInput[]) => Promise<{ added: number }>;
  onStartCodexOAuth: (label?: string) => Promise<boolean>;
  onCancelCodexOAuth: () => void;
  onImportCodexCurrent: (label?: string) => Promise<boolean>;
  onImportCodexFile: (label?: string) => Promise<boolean>;
  onAddClaudeBatch: (entries: PlaceholderInput[]) => Promise<{ added: number }>;
  onImportClaudeCurrent: (label?: string) => Promise<boolean>;
  onImportClaudeFile: (label?: string) => Promise<boolean>;
  onOpenClaudeLogin: () => void;
  onClose: () => void;
}

export function AddAccountsModal({
  lang,
  initialProvider = "codex",
  codexAvailable,
  authFileExists,
  isLoggingIn,
  onAddCodexBatch,
  onStartCodexOAuth,
  onCancelCodexOAuth,
  onImportCodexCurrent,
  onImportCodexFile,
  onAddClaudeBatch,
  onImportClaudeCurrent,
  onImportClaudeFile,
  onOpenClaudeLogin,
  onClose
}: Props) {
  const t = getStrings(lang);
  const [provider, setProvider] = useState<"codex" | "claude">(initialProvider);
  const [tab, setTab] = useState<"single" | "batch">("single");
  const [batchText, setBatchText] = useState("");
  const [labelDraft, setLabelDraft] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);

  const parseLines = (text: string): PlaceholderInput[] =>
    text
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .map((line) => {
        const emailMatch = line.match(/\S+@\S+/);
        if (emailMatch && line !== emailMatch[0]) {
          const label = line.replace(emailMatch[0], "").replace(/[-–—,:()]+/g, " ").trim();
          return { label: label || emailMatch[0].split("@")[0], email: emailMatch[0] };
        }
        if (emailMatch) {
          return { label: emailMatch[0].split("@")[0], email: emailMatch[0] };
        }
        return { label: line };
      });

  const submitBatch = async () => {
    const entries = parseLines(batchText);
    if (entries.length === 0) return;
    const result =
      provider === "codex"
        ? await onAddCodexBatch(entries)
        : await onAddClaudeBatch(entries);
    setFeedback(t.modal.added(result.added));
    if (result.added > 0) setBatchText("");
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal__head">
          <h2>{t.modal.title}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <div className="segmented">
            <button type="button" className={provider === "codex" ? "is-selected" : ""} onClick={() => { setProvider("codex"); setFeedback(null); }}>
              Codex
            </button>
            <button type="button" className={provider === "claude" ? "is-selected" : ""} onClick={() => { setProvider("claude"); setFeedback(null); }}>
              Claude
            </button>
          </div>

          <div className="segmented">
            <button type="button" className={tab === "single" ? "is-selected" : ""} onClick={() => setTab("single")}>
              {t.modal.singleTab}
            </button>
            <button type="button" className={tab === "batch" ? "is-selected" : ""} onClick={() => setTab("batch")}>
              {t.modal.batchTab}
            </button>
          </div>
        </div>

        {feedback && (
          <div style={{ padding: "8px 11px", borderRadius: 9, background: "var(--accent-soft)", color: "var(--accent)", fontSize: 12.5 }}>
            {feedback}
          </div>
        )}

        {tab === "batch" ? (
          <div style={{ display: "grid", gap: 10 }}>
            <span style={{ fontSize: 12, color: "var(--ink-soft)" }}>{t.modal.batchHint}</span>
            <textarea
              rows={5}
              value={batchText}
              onChange={(e) => setBatchText(e.target.value)}
              placeholder={t.modal.batchPlaceholder}
            />
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button type="button" className="btn" onClick={onClose}>{t.modal.done}</button>
              <button type="button" className="btn btn--primary" onClick={() => void submitBatch()}>
                {t.modal.addToList}
              </button>
            </div>
          </div>
        ) : (
          <div style={{ display: "grid", gap: 8 }}>
            <input
              type="text"
              value={labelDraft}
              onChange={(e) => setLabelDraft(e.target.value)}
              placeholder={t.modal.namePlaceholder}
            />

            {provider === "codex" ? (
              <>
                <div className="method-card">
                  <KeyRound size={15} />
                  <div className="method-card__text">
                    <strong>{t.modal.oauthTitle}</strong>
                    <span>{isLoggingIn ? t.modal.oauthWaiting : t.modal.oauthSub}</span>
                  </div>
                  {isLoggingIn ? (
                    <button type="button" className="btn btn--sm" onClick={onCancelCodexOAuth}>{t.row.cancel}</button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn--sm btn--primary"
                      disabled={!codexAvailable}
                      onClick={async () => {
                        if (await onStartCodexOAuth(labelDraft.trim() || undefined)) {
                          setFeedback(t.modal.saved);
                          setLabelDraft("");
                        }
                      }}
                    >
                      {t.modal.oauthBtn}
                    </button>
                  )}
                </div>

                <div className="method-card">
                  <FileJson size={15} />
                  <div className="method-card__text">
                    <strong>{t.modal.fileTitle}</strong>
                    <span>{t.modal.fileSub}</span>
                  </div>
                  <button
                    type="button"
                    className="btn btn--sm"
                    onClick={async () => {
                      if (await onImportCodexFile(labelDraft.trim() || undefined)) {
                        setFeedback(t.modal.saved);
                        setLabelDraft("");
                      }
                    }}
                  >
                    {t.modal.fileBtn}
                  </button>
                </div>

                <div className="method-card">
                  <Check size={15} />
                  <div className="method-card__text">
                    <strong>{t.modal.liveTitle}</strong>
                    <span>{authFileExists ? t.modal.liveSubPresent : t.modal.liveSubMissing}</span>
                  </div>
                  <button
                    type="button"
                    className="btn btn--sm"
                    disabled={!authFileExists}
                    onClick={async () => {
                      if (await onImportCodexCurrent(labelDraft.trim() || undefined)) {
                        setFeedback(t.modal.saved);
                        setLabelDraft("");
                      }
                    }}
                  >
                    {t.modal.importBtn}
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="method-card">
                  <Terminal size={15} />
                  <div className="method-card__text">
                    <strong>{t.modal.terminalTitle}</strong>
                    <span>{t.modal.terminalSub}</span>
                  </div>
                  <button type="button" className="btn btn--sm btn--primary" onClick={onOpenClaudeLogin}>
                    {t.modal.oauthBtn}
                  </button>
                </div>

                <div className="method-card">
                  <FileJson size={15} />
                  <div className="method-card__text">
                    <strong>{t.modal.fileTitle}</strong>
                    <span>{t.modal.fileSub}</span>
                  </div>
                  <button
                    type="button"
                    className="btn btn--sm"
                    onClick={async () => {
                      if (await onImportClaudeFile(labelDraft.trim() || undefined)) {
                        setFeedback(t.modal.saved);
                        setLabelDraft("");
                      }
                    }}
                  >
                    {t.modal.fileBtn}
                  </button>
                </div>

                <div className="method-card">
                  <Check size={15} />
                  <div className="method-card__text">
                    <strong>{t.modal.liveTitle}</strong>
                    <span>{t.modal.liveSubPresent}</span>
                  </div>
                  <button
                    type="button"
                    className="btn btn--sm"
                    onClick={async () => {
                      if (await onImportClaudeCurrent(labelDraft.trim() || undefined)) {
                        setFeedback(t.modal.saved);
                        setLabelDraft("");
                      }
                    }}
                  >
                    {t.modal.importBtn}
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
