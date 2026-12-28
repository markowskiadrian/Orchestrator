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
    local: "Local only · No cloud",
    localTooltip: "Credentials are stored locally on this device (0600). No cloud sync, no telemetry."
  },
  toolbar: {
    showEmails: "Show emails",
    maskEmails: "Hide emails",
    theme: "Switch theme",
    refreshAll: "Refresh all",
    add: "Add",
    widget: "Desktop widget",
    updateReady: (v: string) => `Update ${v}`
  },
  profile: {
    avgLeft: "avg left",
    avgUsed: "avg used",
    burnedWindows: (n: number) => `${n} ${n === 1 ? "5h window" : "5h windows"} burned`,
    burnedTooltip: "Estimated total full 5h windows used across all linked weekly pools.",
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
    paceTooltip: (used: number, elapsed: number) => `${used}% used · ${elapsed}% of week elapsed`,
    burnTooltip: (needed: number, available: number | null, weeklyLeft: number) =>
      available === null
        ? `${weeklyLeft}% weekly left · ~${needed} full 5h windows to burn`
        : `${weeklyLeft}% weekly left · ~${needed} full 5h windows needed · ${available} available before reset`,
    burnRisk: "More 5h windows needed than left before reset"
  },
  forecast: {
    title: "Codex reset forecast",
    prob24h: "24h",
    prob48h: "48h",
    estWindow: "Est. window",
    overdue: "Overdue",
    lastReset: "Last reset",
    poolBurn: "Pool to burn",
    burnNow: "Burn now",
    burnSoon: "Burn soon",
    watch: "Watch",
    calm: "Calm",
    loading: "Fetching forecast...",
    openSite: "Open codex-reset.com",
    likelihood: {
      unlikely: "Unlikely soon",
      possible: "Possible",
      likely: "Quite likely",
      veryLikely: "Very likely - burn now"
    },
    likelihoodHint: {
      unlikely: "Low reset chance in the next 24h - normal usage pace is fine.",
      possible: "Moderate chance within 24-48h - keep an eye on remaining weekly quota.",
      likely: "Reset is quite likely (≥40%) - good time to burn remaining quota.",
      veryLikely: "High probability or active signal - prioritize burning unused quota now."
    }
  },
  analytics: {
    title: "Local usage & activity",
    localOnly: "Local logs",
    accountsCount: (n: number) => `${n} ${n === 1 ? "account" : "accounts"}`,
    estCost: "Est. API value",
    today: "Today",
    tokens: "Tokens",
    cached: "cached",
    streak: "Streak",
    activeDays: "active days (90d)",
    topModel: "Top model",
    ofSpend: (r: string) => `of ${r} est.`,
    turns: "turns",
    days7: "Last 7 days",
    days30: "Last 30 days",
    days90: "Last 90 days",
    less: "Less",
    more: "More",
    scanning: "Scanning local CLI token logs...",
    empty: "No local Codex or Claude token logs found in the last 90 days.",
    privacyNote: "Aggregated across all local accounts from token counters and SQLite totals - no prompts or project files are read."
  },
  widget: {
    fullReady: "Full ready",
    nextReset: "Next reset",
    active: "Active",
    compact: "Compact",
    advanced: "All",
    openMain: "Open app",
    empty: "No linked accounts yet",
    pin: "Pin on top",
    allProviders: "All",
    providerFilter: "Show providers",
    nativeWidgetTitle: "macOS Desktop Widget",
    nativeWidgetSub: "Add directly to your macOS Desktop via Edit Widgets → Orchestrator.",
    nativeWidgetOpen: "Open widget helper",
    nativeWidgetHint: "Right-click Desktop → Edit Widgets → Orchestrator"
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
    forecastSection: "Reset forecast",
    analyticsSection: "Usage & activity",
    analyticsEnabled: "Estimate API cost & activity locally",
    analyticsEnabledSub: "Reads only numeric token counts and model names from local CLI logs (no prompts or projects).",
    showCostEstimate: "Show estimated API cost",
    showActivityHeatmap: "Show 12-week activity heatmap",
    forecastEnabled: "Fetch codex-reset.com forecast",
    forecastAlerts: "Desktop burn notifications",
    forecastThreshold: "Alert threshold (%)",
    burnEstimate: "Codex / Claude % per 5h window",
    burnEstimateSub: "Used to estimate how many 5h windows remain to burn weekly quota.",
    burnEstimateAgGemini: "Antigravity Gemini % per 5h",
    burnEstimateAgGeminiSub: "Default 25% (~4 full 5h windows per week).",
    burnEstimateAgClaude: "Antigravity Claude / GPT % per 5h",
    burnEstimateAgClaudeSub: "Default 50% (2 full 5h windows per week).",
    widgetSection: "Desktop widget",
    widgetShow: "Show floating widget",
    widgetMode: "Widget layout",
    widgetFilter: "Providers shown",
    widgetTop: "Float above other windows",
    updatesSection: "Updates",
    autoCheckUpdates: "Check GitHub releases automatically",
    currentVersion: "Current version",
    checkNow: "Check now",
    checking: "Checking...",
    upToDate: "Up to date",
    updateAvailable: (v: string) => `Version ${v} available`,
    download: "Download",
    openRelease: "Open release",
    install: "Restart & install",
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
    local: "Tylko lokalnie · Bez chmury",
    localTooltip: "Poświadczenia są zapisane wyłącznie lokalnie (0600). Bez chmury i bez telemetrii."
  },
  toolbar: {
    showEmails: "Pokaż e-maile",
    maskEmails: "Ukryj e-maile",
    theme: "Zmień motyw",
    refreshAll: "Odśwież wszystko",
    add: "Dodaj",
    widget: "Widget pulpitu",
    updateReady: (v: string) => `Aktualizacja ${v}`
  },
  profile: {
    avgLeft: "śr. zapas",
    avgUsed: "śr. zużycie",
    burnedWindows: (n: number) => {
      if (n === 1) return "1 okno przepalone";
      const mod10 = n % 10;
      const mod100 = n % 100;
      if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
        return `${n} okna przepalone`;
      }
      return `${n} okien przepalonych`;
    },
    burnedTooltip: "Szacowana łączna liczba pełnych okien 5h zużytych we wszystkich tygodniowych limitach.",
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
    paceTooltip: (used: number, elapsed: number) => `${used}% zużyto · ${elapsed}% tygodnia minęło`,
    burnTooltip: (needed: number, available: number | null, weeklyLeft: number) =>
      available === null
        ? `Zostało ${weeklyLeft}% tyg. · ~${needed} pełnych okien 5h do przepalenia`
        : `Zostało ${weeklyLeft}% tyg. · potrzeba ~${needed} okien 5h · dostępnych ${available} przed resetem`,
    burnRisk: "Więcej okien 5h potrzebnych niż dostępnych przed resetem"
  },
  forecast: {
    title: "Prognoza resetu Codex",
    prob24h: "24h",
    prob48h: "48h",
    estWindow: "Szac. okno",
    overdue: "Po terminie",
    lastReset: "Ostatni reset",
    poolBurn: "Do przepalenia",
    burnNow: "Przepalaj teraz",
    burnSoon: "Warto zużyć",
    watch: "Obserwuj",
    calm: "Spokojnie",
    loading: "Pobieram prognozę...",
    openSite: "Otwórz codex-reset.com",
    likelihood: {
      unlikely: "Mało prawdopodobny",
      possible: "Możliwy",
      likely: "Całkiem możliwy",
      veryLikely: "Bardzo możliwy - przepalaj"
    },
    likelihoodHint: {
      unlikely: "Niska szansa resetu w 24h - korzystaj w normalnym tempie.",
      possible: "Umiarkowana szansa w 24-48h - miej oko na tygodniowy zapas.",
      likely: "Reset jest całkiem możliwy (≥40%) - dobry moment, by zużyć zapas.",
      veryLikely: "Wysokie prawdopodobieństwo lub aktywny sygnał - przepalaj niewykorzystany limit."
    }
  },
  analytics: {
    title: "Lokalna aktywność i koszt",
    localOnly: "Lokalne logi",
    accountsCount: (n: number) => {
      if (n === 1) return "1 konto";
      const mod10 = n % 10;
      const mod100 = n % 100;
      if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${n} konta`;
      return `${n} kont`;
    },
    estCost: "Szac. koszt API",
    today: "Dziś",
    tokens: "Tokeny",
    cached: "z cache",
    streak: "Seria",
    activeDays: "aktywnych dni (90d)",
    topModel: "Główny model",
    ofSpend: (r: string) => `udziału (${r})`,
    turns: "zapytań",
    days7: "Ostatnie 7 dni",
    days30: "Ostatnie 30 dni",
    days90: "Ostatnie 90 dni",
    less: "Mniej",
    more: "Więcej",
    scanning: "Skanuję lokalne liczniki tokenów...",
    empty: "Brak lokalnych logów tokenów Codex lub Claude z ostatnich 90 dni.",
    privacyNote: "Sumowane ze wszystkich lokalnych kont na podstawie liczników tokenów i SQLite - bez czytania promptów ani projektów."
  },
  widget: {
    fullReady: "Pełny limit",
    nextReset: "Najbliższy reset",
    active: "Aktywne",
    compact: "Lekki",
    advanced: "Wszystko",
    openMain: "Otwórz",
    empty: "Brak podpiętych kont",
    pin: "Zawsze na wierzchu",
    allProviders: "Wszystko",
    providerFilter: "Widoczni dostawcy",
    nativeWidgetTitle: "Natywny widget macOS",
    nativeWidgetSub: "Dodaj bezpośrednio na pulpit macOS: Edytuj widgety → Orchestrator.",
    nativeWidgetOpen: "Otwórz pomocnika",
    nativeWidgetHint: "PPM na pulpit → Edytuj widgety → Orchestrator"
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
    forecastSection: "Prognoza resetu",
    analyticsSection: "Aktywność i koszt API",
    analyticsEnabled: "Szacuj koszt API i aktywność lokalnie",
    analyticsEnabledSub: "Czyta wyłącznie liczniki tokenów i nazwy modeli z lokalnych logów CLI (bez promptów i projektów).",
    showCostEstimate: "Pokaż szacowany koszt API",
    showActivityHeatmap: "Pokaż mapę aktywności (12 tygodni)",
    forecastEnabled: "Pobieraj prognozę z codex-reset.com",
    forecastAlerts: "Powiadomienia o przepaleniu limitu",
    forecastThreshold: "Próg alertu (%)",
    burnEstimate: "Codex / Claude % na okno 5h",
    burnEstimateSub: "Służy do wyliczenia, ile okien 5h trzeba przepalić, by zużyć limit.",
    burnEstimateAgGemini: "Antigravity Gemini % na 5h",
    burnEstimateAgGeminiSub: "Domyślnie 25% (~4 pełne okna 5h w tygodniu).",
    burnEstimateAgClaude: "Antigravity Claude / GPT % na 5h",
    burnEstimateAgClaudeSub: "Domyślnie 50% (2 pełne okna 5h w tygodniu).",
    widgetSection: "Widget pulpitu",
    widgetShow: "Pokaż pływający widget",
    widgetMode: "Tryb widgetu",
    widgetFilter: "Widoczni dostawcy",
    widgetTop: "Zawsze nad innymi oknami",
    updatesSection: "Aktualizacje",
    autoCheckUpdates: "Sprawdzaj wydania na GitHubie automatycznie",
    currentVersion: "Obecna wersja",
    checkNow: "Sprawdź teraz",
    checking: "Sprawdzam...",
    upToDate: "Aktualna",
    updateAvailable: (v: string) => `Dostępna wersja ${v}`,
    download: "Pobierz",
    openRelease: "Otwórz wydanie",
    install: "Uruchom ponownie i zainstaluj",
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
