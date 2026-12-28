import type { AppLanguage } from "../../electron/core/types";

const en = {
  views: {
    overview: "Overview",
    codex: "Codex",
    claude: "Claude",
    antigravity: "Antigravity",
    settings: "Settings"
  },
  nav: {
    expand: "Expand sidebar",
    collapse: "Collapse sidebar",
    local: "Local"
  },
  toolbar: {
    showEmails: "Show emails",
    maskEmails: "Hide emails",
    theme: "Switch theme",
    refreshAll: "Refresh all",
    add: "Add"
  },
  profile: {
    avgLeft: "avg left",
    avgUsed: "avg used",
    accounts: "accounts",
    nextReset: "next reset",
    noData: "No usage data yet",
    editName: "Rename profile"
  },
  sort: {
    soonestReset: "Soonest reset",
    alphabetical: "A–Z"
  },
  row: {
    active: "Active",
    oauth: "OAuth",
    limit: "Limit",
    linkedEmpty: "No reading yet",
    unlinkedNote: "Not linked yet",
    window5h: "5h",
    window7d: "7d",
    switch: "Switch",
    signIn: "Sign in",
    cancel: "Cancel",
    refresh: "Refresh",
    warmup: "Warm up",
    reauth: "Re-authenticate (OAuth)",
    rename: "Rename",
    exportAuth: "Export auth.json",
    remove: "Remove",
    noEmail: "No email",
    paceTooltip: (used: number, elapsed: number) => `${used}% used · ${elapsed}% of week elapsed`
  },
  antigravity: {
    signedOut: "Signed out",
    cliMissing: "CLI missing",
    error: "Error",
    rawOutput: "Raw CLI output"
  },
  empty: {
    codexTitle: "No Codex accounts yet",
    codexBody: "Add your accounts to see limits side by side and switch with one click.",
    claudeTitle: "No Claude accounts yet",
    claudeBody: "Import Claude Code credentials or add slots to monitor limits alongside Codex.",
    addAccounts: "Add accounts"
  },
  modal: {
    title: "Add accounts",
    batchTab: "Add multiple",
    singleTab: "OAuth / File",
    batchPlaceholder: "Work name@company.com\nPersonal\nClient A",
    batchHint: "One name per line (email optional). Every row appears immediately.",
    addToList: "Add to list",
    done: "Done",
    namePlaceholder: "Optional label",
    oauthTitle: "Browser OAuth",
    oauthSub: "Runs codex login in browser",
    oauthWaiting: "Waiting for browser sign-in...",
    oauthBtn: "Sign in",
    terminalTitle: "Claude CLI login",
    terminalSub: "Opens claude login in terminal",
    fileTitle: "Import JSON file",
    fileSub: "Load saved credentials from disk",
    fileBtn: "Choose file",
    liveTitle: "Import active session",
    liveSubPresent: "Reads current local credentials",
    liveSubMissing: "No active local session found",
    importBtn: "Import",
    added: (n: number) => `Added ${n} account${n === 1 ? "" : "s"}.`,
    saved: "Saved."
  },
  settings: {
    general: "General",
    language: "Language",
    theme: "Theme",
    dark: "Dark",
    light: "Light",
    system: "System",
    refreshPolicy: "Quota refresh",
    onReset: "On reset",
    manual: "Manual only",
    nextCheck: "Next check:",
    noChecks: "None scheduled",
    sortMode: "Default order",
    maskEmails: "Hide email addresses",
    restartChatGPT: "Restart ChatGPT app on switch",
    restartChatGPTSub: "Closes ChatGPT before switching Codex credentials, then reopens it.",
    warmup: "Warm-ups",
    warmupMode: "Schedule",
    warmupOff: "Off",
    warmupAfterReset: "After 5h reset",
    warmupDaily: "Daily time",
    warmupBoth: "Both",
    warmupTime: "Daily time",
    diagnostics: "Diagnostics",
    notFound: "Not found",
    present: "Present",
    missing: "Missing"
  }
};

const pl: typeof en = {
  views: {
    overview: "Przegląd",
    codex: "Codex",
    claude: "Claude",
    antigravity: "Antigravity",
    settings: "Ustawienia"
  },
  nav: {
    expand: "Rozwiń pasek",
    collapse: "Zwiń pasek",
    local: "Lokalnie"
  },
  toolbar: {
    showEmails: "Pokaż e-maile",
    maskEmails: "Ukryj e-maile",
    theme: "Zmień motyw",
    refreshAll: "Odśwież wszystko",
    add: "Dodaj"
  },
  profile: {
    avgLeft: "śr. zapas",
    avgUsed: "śr. zużycie",
    accounts: "kont",
    nextReset: "najbliższy reset",
    noData: "Brak odczytów",
    editName: "Zmień nazwę profilu"
  },
  sort: {
    soonestReset: "Najbliższy reset",
    alphabetical: "A–Z"
  },
  row: {
    active: "Aktywne",
    oauth: "OAuth",
    limit: "Limit",
    linkedEmpty: "Brak odczytu",
    unlinkedNote: "Niepodpięte",
    window5h: "5h",
    window7d: "7d",
    switch: "Przełącz",
    signIn: "Zaloguj",
    cancel: "Anuluj",
    refresh: "Odśwież",
    warmup: "Warm-up",
    reauth: "Zaloguj ponownie (OAuth)",
    rename: "Zmień nazwę",
    exportAuth: "Eksportuj auth.json",
    remove: "Usuń",
    noEmail: "Brak e-maila",
    paceTooltip: (used: number, elapsed: number) => `${used}% zużyto · ${elapsed}% tygodnia minęło`
  },
  antigravity: {
    signedOut: "Wylogowane",
    cliMissing: "Brak CLI",
    error: "Błąd",
    rawOutput: "Surowy odczyt CLI"
  },
  empty: {
    codexTitle: "Brak kont Codex",
    codexBody: "Dodaj swoje konta, aby widzieć limity obok siebie i przełączać je jednym kliknięciem.",
    claudeTitle: "Brak kont Claude",
    claudeBody: "Zaimportuj poświadczenia Claude Code albo dodaj sloty do monitorowania limitów.",
    addAccounts: "Dodaj konta"
  },
  modal: {
    title: "Dodaj konta",
    batchTab: "Kilka naraz",
    singleTab: "OAuth / Plik",
    batchPlaceholder: "Praca jan@firma.pl\nPrywatne\nKlient A",
    batchHint: "Jedna nazwa w wierszu (e-mail opcjonalnie). Pojawią się od razu na liście.",
    addToList: "Dodaj do listy",
    done: "Gotowe",
    namePlaceholder: "Opcjonalna nazwa",
    oauthTitle: "OAuth w przeglądarce",
    oauthSub: "Uruchamia codex login w przeglądarce",
    oauthWaiting: "Oczekiwanie na logowanie w przeglądarce...",
    oauthBtn: "Zaloguj",
    terminalTitle: "Logowanie Claude CLI",
    terminalSub: "Otwiera claude login w terminalu",
    fileTitle: "Importuj plik JSON",
    fileSub: "Wczytaj zapisane poświadczenia z dysku",
    fileBtn: "Wybierz plik",
    liveTitle: "Importuj aktywną sesję",
    liveSubPresent: "Odczytuje bieżące lokalne logowanie",
    liveSubMissing: "Nie znaleziono aktywnej sesji",
    importBtn: "Importuj",
    added: (n: number) => `Dodano: ${n}.`,
    saved: "Zapisano."
  },
  settings: {
    general: "Ogólne",
    language: "Język",
    theme: "Motyw",
    dark: "Ciemny",
    light: "Jasny",
    system: "System",
    refreshPolicy: "Odczyt limitów",
    onReset: "Przy resecie",
    manual: "Tylko ręcznie",
    nextCheck: "Następny odczyt:",
    noChecks: "Brak zaplanowanych",
    sortMode: "Domyślne sortowanie",
    maskEmails: "Ukrywaj adresy e-mail",
    restartChatGPT: "Restartuj aplikację ChatGPT",
    restartChatGPTSub: "Zamyka ChatGPT przed zmianą konta Codex, a potem uruchamia ponownie.",
    warmup: "Warm-upy",
    warmupMode: "Harmonogram",
    warmupOff: "Wyłączony",
    warmupAfterReset: "Po resecie 5h",
    warmupDaily: "Codziennie",
    warmupBoth: "Oba",
    warmupTime: "Godzina",
    diagnostics: "Diagnostyka",
    notFound: "Nie znaleziono",
    present: "Obecny",
    missing: "Brak"
  }
};

export function getStrings(lang: AppLanguage) {
  return lang === "pl" ? pl : en;
}
