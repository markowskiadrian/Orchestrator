import { useState } from "react";
import type { PlaceholderInput } from "../../electron/core/types";
import { Icon } from "./Icons";

interface Props {
  accountCount: number;
  isLoggingIn: boolean;
  codexAvailable: boolean;
  authFileExists: boolean;
  onAddBatch: (entries: PlaceholderInput[]) => Promise<{ added: number }>;
  onStartOAuth: (label?: string) => Promise<boolean>;
  onCancelOAuth: () => void;
  onImportCurrent: (label?: string) => Promise<boolean>;
  onImportFile: (label?: string) => Promise<boolean>;
  onClose: () => void;
}

export function AddAccountsModal({
  accountCount,
  isLoggingIn,
  codexAvailable,
  authFileExists,
  onAddBatch,
  onStartOAuth,
  onCancelOAuth,
  onImportCurrent,
  onImportFile,
  onClose
}: Props) {
  const [tab, setTab] = useState<"batch" | "oauth">("batch");
  const [batchText, setBatchText] = useState("Konto 2\nKonto 3\nKonto 4\nKonto 5");
  const [labelDraft, setLabelDraft] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);

  const submitBatch = async () => {
    const lines = batchText
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) return;

    const entries: PlaceholderInput[] = lines.map((line) => {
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

    const result = await onAddBatch(entries);
    setFeedback(`Dodano do puli: ${result.added}. Przy każdym koncie możesz teraz kliknąć Zaloguj OAuth.`);
    if (result.added > 0) setBatchText("");
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal__head">
          <div>
            <h2>Dodaj konta Codex</h2>
            <span style={{ fontSize: 12, color: "var(--ink-soft)" }}>
              Aktualnie w puli: {accountCount}
            </span>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Zamknij">
            <Icon name="close" size={16} />
          </button>
        </div>

        <div className="segmented" style={{ justifySelf: "start" }}>
          <button type="button" className={tab === "batch" ? "is-selected" : ""} onClick={() => setTab("batch")}>
            Pula wielu kont
          </button>
          <button type="button" className={tab === "oauth" ? "is-selected" : ""} onClick={() => setTab("oauth")}>
            OAuth / Plik
          </button>
        </div>

        {feedback && (
          <div style={{ padding: "8px 12px", borderRadius: 10, background: "var(--accent-soft)", color: "var(--accent)", fontSize: 12.5 }}>
            {feedback}
          </div>
        )}

        {tab === "batch" ? (
          <div style={{ display: "grid", gap: 10 }}>
            <span style={{ fontSize: 12.5, color: "var(--ink-soft)" }}>
              Wpisz po jednej nazwie w wierszu (opcjonalnie z e-mailem). Wszystkie konta od razu pojawią się na liście, gotowe do 1-kliknięciowego logowania w przeglądarce.
            </span>
            <textarea
              rows={5}
              value={batchText}
              onChange={(e) => setBatchText(e.target.value)}
              placeholder={"Praca jan@firma.pl\nPrywatne\nKlient A"}
            />
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button type="button" className="btn" onClick={onClose}>Gotowe</button>
              <button type="button" className="btn btn--primary" onClick={() => void submitBatch()}>
                Dodaj do puli
              </button>
            </div>
          </div>
        ) : (
          <div style={{ display: "grid", gap: 10 }}>
            <input
              type="text"
              value={labelDraft}
              onChange={(e) => setLabelDraft(e.target.value)}
              placeholder="Opcjonalna nazwa konta (np. Klient B)"
            />

            <div className="method-card">
              <Icon name="key" size={16} />
              <div className="method-card__text">
                <strong>Zaloguj w przeglądarce (OAuth)</strong>
                <span>
                  {isLoggingIn
                    ? "Czekam na zakończenie logowania w przeglądarce..."
                    : "Natychmiast otwiera logowanie `codex login` i zapisuje limit konta."}
                </span>
              </div>
              {isLoggingIn ? (
                <button type="button" className="btn btn--sm" onClick={onCancelOAuth}>Anuluj</button>
              ) : (
                <button
                  type="button"
                  className="btn btn--sm btn--primary"
                  disabled={!codexAvailable}
                  onClick={async () => {
                    const ok = await onStartOAuth(labelDraft.trim() || undefined);
                    if (ok) {
                      setFeedback("Zapisano konto przez OAuth.");
                      setLabelDraft("");
                    }
                  }}
                >
                  Zaloguj
                </button>
              )}
            </div>

            <div className="method-card">
              <Icon name="layers" size={16} />
              <div className="method-card__text">
                <strong>Wybierz plik auth.json</strong>
                <span>Wczytaj wcześniej zapisaną kopię poświadczeń z dysku.</span>
              </div>
              <button
                type="button"
                className="btn btn--sm"
                onClick={async () => {
                  const ok = await onImportFile(labelDraft.trim() || undefined);
                  if (ok) {
                    setFeedback("Zaimportowano plik auth.json.");
                    setLabelDraft("");
                  }
                }}
              >
                Wybierz plik
              </button>
            </div>

            <div className="method-card">
              <Icon name="check" size={16} />
              <div className="method-card__text">
                <strong>Zaimportuj aktywną sesję</strong>
                <span>{authFileExists ? "Odczytuje bieżący ~/.codex/auth.json." : "Nie wykryto lokalnego auth.json."}</span>
              </div>
              <button
                type="button"
                className="btn btn--sm"
                disabled={!authFileExists}
                onClick={async () => {
                  const ok = await onImportCurrent(labelDraft.trim() || undefined);
                  if (ok) {
                    setFeedback("Zapisano bieżącą sesję.");
                    setLabelDraft("");
                  }
                }}
              >
                Importuj
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
