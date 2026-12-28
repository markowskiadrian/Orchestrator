import AppKit
import Foundation
import SwiftUI

enum DashboardFilter: String, CaseIterable, Identifiable {
    case all
    case codex
    case antigravity

    var id: String { rawValue }

    var title: String {
        switch self {
        case .all: return "Wszystkie"
        case .codex: return "Codex"
        case .antigravity: return "Antigravity"
        }
    }
}

@MainActor
@Observable
final class AppState {
    private let vaultStore: VaultStore
    private let switchService: CodexSwitchService
    private let usageService: CodexUsageService
    private let warmupService: WarmupService
    private let antigravityService: AntigravityService

    private var resetRefreshTask: Task<Void, Never>?
    private var dailyWarmupTask: Task<Void, Never>?
    private var loginTask: Task<Void, Never>?
    private var lastDailyWarmupKey: String?
    private let warmupCooldown: TimeInterval = 30 * 60

    var accounts: [CodexAccount] = []
    var settings: AppSettings = .default
    var activeAccountId: UUID?
    var antigravity: AntigravitySnapshot = .placeholder(.signedOut)
    var filter: DashboardFilter = .all

    var isRefreshing = false
    var refreshingAccountIds: Set<UUID> = []
    var isRefreshingAntigravity = false
    var warmingAccountIds: Set<UUID> = []
    var isLoggingInNewAccount = false

    var statusMessage: String?
    var errorMessage: String?
    var showingAddSheet = false
    var showingSettingsSheet = false

    var codexCLIPath: String? { CLIResolver.resolve("codex")?.path }
    var agyCLIPath: String? { CLIResolver.resolve("agy")?.path }
    var liveAuthPath: String { switchService.authFileURL.path }
    var liveAuthExists: Bool { switchService.authFileExists }

    var activeAccount: CodexAccount? {
        accounts.first { $0.id == activeAccountId }
    }

    var orderedAccounts: [CodexAccount] {
        AccountOrdering.orderedAccounts(accounts, activeId: activeAccountId, mode: settings.sortMode)
    }

    var recommendedNextId: UUID? {
        AccountOrdering.recommendedNextAccountId(in: orderedAccounts, activeId: activeAccountId)
    }

    var inactiveAccounts: [CodexAccount] {
        orderedAccounts.filter { $0.id != activeAccountId }
    }

    var nextScheduledRefreshSummary: String {
        guard settings.refreshPolicy == .onReset else {
            return "Brak — tylko ręcznie"
        }
        guard let next = RefreshPlanner.nextScheduledCheck(for: accounts, policy: settings.refreshPolicy) else {
            return "Brak zaplanowanych resetów (odśwież ręcznie, aby pobrać czasy)"
        }
        let labels = next.accountIds.compactMap { id in
            accounts.first(where: { $0.id == id })?.label
        }.joined(separator: ", ")
        let timeText = next.date.formatted(date: .omitted, time: .shortened)
        let countdown = CountdownFormatter.format(seconds: Int(next.date.timeIntervalSinceNow))
        return "\(timeText) (za \(countdown)) · \(labels)"
    }

    var menuBarPercentText: String? {
        guard let remaining = activeAccount?.cachedUsage?.primaryWindow?.remainingPercent else {
            return nil
        }
        return "\(Int(remaining.rounded()))%"
    }

    init(
        vaultStore: VaultStore = VaultStore(),
        switchService: CodexSwitchService = CodexSwitchService(),
        usageService: CodexUsageService = CodexUsageService(),
        warmupService: WarmupService = WarmupService(),
        antigravityService: AntigravityService = AntigravityService()
    ) {
        self.vaultStore = vaultStore
        self.switchService = switchService
        self.usageService = usageService
        self.warmupService = warmupService
        self.antigravityService = antigravityService

        let vault = vaultStore.load()
        self.accounts = vault.accounts
        self.settings = vault.settings

        if accounts.isEmpty, let liveData = switchService.readActiveAuthData() {
            if (try? vaultStore.upsertAccount(from: liveData, into: &accounts)) != nil {
                persistVault()
            }
        } else {
            if switchService.syncActiveTokensBack(into: &accounts) {
                persistVault()
            }
        }

        recomputeActiveAccount()
        scheduleNextResetRefresh()
        scheduleDailyWarmup()

        Task {
            await refreshStartupNeeded()
        }
    }

    func recomputeActiveAccount() {
        let identifier = switchService.detectActiveIdentifier()
        activeAccountId = accounts.first { switchService.matches(account: $0, active: identifier) }?.id
    }

    func updateSettings(_ mutate: (inout AppSettings) -> Void) {
        let previousPolicy = settings.refreshPolicy
        let previousDock = settings.showInDock
        let previousWarmupMode = settings.warmupMode
        let previousHour = settings.dailyWarmupHour
        let previousMinute = settings.dailyWarmupMinute
        mutate(&settings)
        persistVault()
        if settings.refreshPolicy != previousPolicy {
            scheduleNextResetRefresh()
        }
        if settings.warmupMode != previousWarmupMode
            || settings.dailyWarmupHour != previousHour
            || settings.dailyWarmupMinute != previousMinute {
            scheduleDailyWarmup()
        }
        if settings.showInDock != previousDock {
            applyDockVisibility()
        }
    }

    func applyDockVisibility() {
        let policy: NSApplication.ActivationPolicy = settings.showInDock ? .regular : .accessory
        NSApplication.shared.setActivationPolicy(policy)
    }

    func refreshAll() async {
        guard !isRefreshing else { return }
        isRefreshing = true
        errorMessage = nil

        if switchService.syncActiveTokensBack(into: &accounts) {
            persistVault()
        }
        recomputeActiveAccount()

        await refreshAccounts(ids: accounts.map(\.id))
        await refreshAntigravity()
        isRefreshing = false
        scheduleNextResetRefresh()
        await evaluateAfterResetWarmup()
    }

    func refreshStartupNeeded() async {
        let neededIds = RefreshPlanner.accountsNeedingStartupRefresh(
            accounts,
            activeId: activeAccountId,
            policy: settings.refreshPolicy
        )

        if !neededIds.isEmpty {
            await refreshAccounts(ids: neededIds)
        }
        if settings.refreshPolicy == .onReset {
            await refreshAntigravity()
        }
        scheduleNextResetRefresh()
        await evaluateAfterResetWarmup()
    }

    func refreshAccount(_ account: CodexAccount) async {
        errorMessage = nil
        await refreshAccounts(ids: [account.id])
        scheduleNextResetRefresh()
    }

    private func refreshAccounts(ids: [UUID]) async {
        let targetIds = Set(ids)
        let targets = accounts.filter { targetIds.contains($0.id) }
        guard !targets.isEmpty else { return }

        refreshingAccountIds.formUnion(targets.map(\.id))
        defer { refreshingAccountIds.subtract(targets.map(\.id)) }

        await withTaskGroup(of: (UUID, Result<CodexUsageFetchResult, Error>).self) { group in
            for account in targets {
                group.addTask { [usageService] in
                    do {
                        let result = try await usageService.fetchUsage(for: account)
                        return (account.id, .success(result))
                    } catch {
                        return (account.id, .failure(error))
                    }
                }
            }

            var updated = false
            for await (accountId, result) in group {
                guard let index = accounts.firstIndex(where: { $0.id == accountId }) else { continue }
                switch result {
                case .success(let fetchResult):
                    accounts[index].cachedUsage = fetchResult.snapshot
                    if let plan = fetchResult.snapshot.planType, !plan.isEmpty {
                        accounts[index].planType = plan
                    }
                    if let newAuth = fetchResult.updatedAuthJSON {
                        accounts[index].rawAuthJSON = newAuth
                        if activeAccountId == accountId {
                            try? SecureFileWriter.writeAtomically(newAuth, to: switchService.authFileURL)
                        }
                    }
                    updated = true
                case .failure(let error):
                    if targets.count == 1 || accounts.count == 1 {
                        errorMessage = error.localizedDescription
                    }
                }
            }
            if updated {
                persistVault()
            }
        }
    }

    func refreshAntigravity() async {
        guard !isRefreshingAntigravity else { return }
        isRefreshingAntigravity = true
        let snapshot = await antigravityService.fetchUsage()
        antigravity = snapshot
        isRefreshingAntigravity = false
    }

    func switchTo(_ account: CodexAccount) {
        errorMessage = nil
        do {
            try switchService.switchTo(account: account, vaultAccounts: &accounts)
            persistVault()
            recomputeActiveAccount()
            showStatus("Przełączono na \(account.label)")
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func warmup(_ account: CodexAccount) async {
        guard !warmingAccountIds.contains(account.id) else { return }
        warmingAccountIds.insert(account.id)
        defer { warmingAccountIds.remove(account.id) }

        let outcome = await warmupService.warmup(account: account)
        if let index = accounts.firstIndex(where: { $0.id == account.id }) {
            accounts[index].lastWarmupAt = Date()
            accounts[index].lastWarmupStatus = outcome.message
            if let newAuth = outcome.updatedAuthJSON {
                accounts[index].rawAuthJSON = newAuth
                if activeAccountId == account.id {
                    try? SecureFileWriter.writeAtomically(newAuth, to: switchService.authFileURL)
                }
            }
            persistVault()
        }

        if outcome.succeeded {
            showStatus("Rozgrzano: \(account.label)")
            if let refreshed = accounts.first(where: { $0.id == account.id }) {
                if let result = try? await usageService.fetchUsage(for: refreshed),
                   let idx = accounts.firstIndex(where: { $0.id == account.id }) {
                    accounts[idx].cachedUsage = result.snapshot
                    persistVault()
                }
            }
        } else {
            errorMessage = "\(account.label): \(outcome.message)"
        }
    }

    func importCurrentAuth(preferredLabel: String? = nil) -> Bool {
        errorMessage = nil
        guard let data = switchService.readActiveAuthData() else {
            errorMessage = "Nie znaleziono pliku \(switchService.authFileURL.path)."
            return false
        }
        return importAuthData(data, preferredLabel: preferredLabel)
    }

    @discardableResult
    func importAuthData(_ data: Data, preferredLabel: String? = nil) -> Bool {
        errorMessage = nil
        do {
            let saved = try vaultStore.upsertAccount(from: data, preferredLabel: preferredLabel, into: &accounts)
            persistVault()
            recomputeActiveAccount()
            showStatus("Zapisano: \(saved.label)")
            Task {
                    if let result = try? await usageService.fetchUsage(for: saved),
                       let idx = accounts.firstIndex(where: { $0.id == saved.id }) {
                        accounts[idx].cachedUsage = result.snapshot
                        if let newAuth = result.updatedAuthJSON {
                            accounts[idx].rawAuthJSON = newAuth
                        }
                        persistVault()
                        scheduleNextResetRefresh()
                    }
            }
            return true
        } catch {
            errorMessage = error.localizedDescription
            return false
        }
    }

    func startOAuthLogin(preferredLabel: String? = nil, onSuccess: (@MainActor () -> Void)? = nil) {
        guard !isLoggingInNewAccount else { return }
        errorMessage = nil
        isLoggingInNewAccount = true

        loginTask = Task {
            defer {
                isLoggingInNewAccount = false
                loginTask = nil
            }
            do {
                let data = try await warmupService.loginNewAccount()
                if !Task.isCancelled, importAuthData(data, preferredLabel: preferredLabel) {
                    onSuccess?()
                }
            } catch {
                if !Task.isCancelled {
                    errorMessage = error.localizedDescription
                }
            }
        }
    }

    func cancelOAuthLogin() {
        loginTask?.cancel()
        loginTask = nil
        isLoggingInNewAccount = false
    }

    func rename(_ account: CodexAccount, to newLabel: String) {
        let trimmed = newLabel.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty,
              let index = accounts.firstIndex(where: { $0.id == account.id }) else { return }
        accounts[index].label = trimmed
        persistVault()
    }

    func setWarmupEnabled(_ enabled: Bool, for account: CodexAccount) {
        guard let index = accounts.firstIndex(where: { $0.id == account.id }) else { return }
        accounts[index].warmupEnabled = enabled
        persistVault()
    }

    func delete(_ account: CodexAccount) {
        accounts.removeAll { $0.id == account.id }
        persistVault()
        recomputeActiveAccount()
        scheduleNextResetRefresh()
        showStatus("Usunięto: \(account.label)")
    }

    func exportAuth(for account: CodexAccount) {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = "\(sanitizedFilename(account.label)).auth.json"
        panel.canCreateDirectories = true
        panel.begin { response in
            guard response == .OK, let url = panel.url else { return }
            do {
                try SecureFileWriter.writeAtomically(account.rawAuthJSON, to: url)
                Task { @MainActor in
                    self.showStatus("Wyeksportowano plik auth.json")
                }
            } catch {
                Task { @MainActor in
                    self.errorMessage = error.localizedDescription
                }
            }
        }
    }

    func openAntigravityLoginInTerminal() {
        let script = """
        tell application "Terminal"
            activate
            do script "agy login"
        end tell
        """
        if let appleScript = NSAppleScript(source: script) {
            var error: NSDictionary?
            appleScript.executeAndReturnError(&error)
        }
    }

    func formatEmail(for account: CodexAccount) -> String {
        settings.maskEmails ? account.maskedEmail : account.displayEmail
    }

    func formatEmail(_ raw: String?) -> String? {
        guard let raw, !raw.isEmpty else { return nil }
        guard settings.maskEmails else { return raw }
        guard let at = raw.firstIndex(of: "@") else { return "••••" }
        return "\(raw[..<at].prefix(2))•••\(raw[at...])"
    }

    private func persistVault() {
        try? vaultStore.save(VaultData(accounts: accounts, settings: settings))
    }

    /// Schedules a single wakeup right after the earliest upcoming reset window rather than polling periodically.
    private func scheduleNextResetRefresh() {
        resetRefreshTask?.cancel()
        guard let next = RefreshPlanner.nextScheduledCheck(for: accounts, policy: settings.refreshPolicy) else {
            return
        }

        let delay = max(1, next.date.timeIntervalSinceNow)
        let targetIds = next.accountIds
        resetRefreshTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(delay))
            guard !Task.isCancelled, let self else { return }
            await self.refreshAccounts(ids: targetIds)
            await self.evaluateAfterResetWarmup(for: targetIds)
            self.scheduleNextResetRefresh()
        }
    }

    private func scheduleDailyWarmup() {
        dailyWarmupTask?.cancel()
        guard settings.warmupMode.triggersDaily else { return }

        let now = Date()
        let calendar = Calendar.current
        var targetComps = calendar.dateComponents([.year, .month, .day], from: now)
        targetComps.hour = settings.dailyWarmupHour
        targetComps.minute = settings.dailyWarmupMinute
        targetComps.second = 0

        guard var nextFire = calendar.date(from: targetComps) else { return }
        if nextFire <= now {
            nextFire = calendar.date(byAdding: .day, value: 1, to: nextFire) ?? nextFire.addingTimeInterval(86_400)
        }

        let delay = max(1, nextFire.timeIntervalSinceNow)
        dailyWarmupTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(delay))
            guard !Task.isCancelled, let self else { return }
            await self.runDailyWarmup()
            self.scheduleDailyWarmup()
        }
    }

    private func runDailyWarmup() async {
        let comps = Calendar.current.dateComponents([.year, .month, .day], from: Date())
        let dayKey = "\(comps.year ?? 0)-\(comps.month ?? 0)-\(comps.day ?? 0)"
        guard lastDailyWarmupKey != dayKey else { return }
        lastDailyWarmupKey = dayKey

        let now = Date()
        for account in accounts where account.warmupEnabled {
            if let last = account.lastWarmupAt, now.timeIntervalSince(last) < warmupCooldown {
                continue
            }
            await warmup(account)
        }
    }

    /// Triggers automated post-reset warm-ups with a 30-minute per-account cooldown.
    private func evaluateAfterResetWarmup(for accountIds: [UUID]? = nil) async {
        guard settings.warmupMode.triggersAfterReset else { return }
        let now = Date()
        let filterSet = accountIds.map(Set.init)

        for account in accounts where account.warmupEnabled {
            if let filterSet, !filterSet.contains(account.id) { continue }
            if let last = account.lastWarmupAt, now.timeIntervalSince(last) < warmupCooldown {
                continue
            }
            if let primary = account.cachedUsage?.primaryWindow, primary.usedPercent == 0 {
                await warmup(account)
            }
        }
    }

    private func showStatus(_ message: String) {
        statusMessage = message
        Task { [weak self] in
            try? await Task.sleep(for: .seconds(3))
            if self?.statusMessage == message {
                self?.statusMessage = nil
            }
        }
    }

    private func sanitizedFilename(_ value: String) -> String {
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-_"))
        let cleaned = value.unicodeScalars.map { allowed.contains($0) ? Character($0) : "-" }
        let result = String(cleaned).trimmingCharacters(in: CharacterSet(charactersIn: "-"))
        return result.isEmpty ? "codex-account" : result
    }
}
