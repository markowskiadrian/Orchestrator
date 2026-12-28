import Foundation

enum AccountOrdering {
    /// Pins the active account first and sorts the remaining accounts so the next best option is immediately visible.
    static func orderedAccounts(
        _ accounts: [CodexAccount],
        activeId: UUID?,
        mode: AccountSortMode,
        now: Date = Date()
    ) -> [CodexAccount] {
        let active = accounts.first { $0.id == activeId }
        let inactive = accounts.filter { $0.id != activeId }

        let sortedInactive: [CodexAccount]
        switch mode {
        case .recommended:
            sortedInactive = inactive.sorted { lhs, rhs in
                let lhsTier = readinessTier(lhs)
                let rhsTier = readinessTier(rhs)
                if lhsTier != rhsTier {
                    return lhsTier < rhsTier
                }

                switch lhsTier {
                case 0:
                    let lhsPrimary = lhs.cachedUsage?.primaryWindow?.remainingPercent ?? 0
                    let rhsPrimary = rhs.cachedUsage?.primaryWindow?.remainingPercent ?? 0
                    if lhsPrimary != rhsPrimary { return lhsPrimary > rhsPrimary }

                    let lhsSecondary = lhs.cachedUsage?.secondaryWindow?.remainingPercent ?? 100
                    let rhsSecondary = rhs.cachedUsage?.secondaryWindow?.remainingPercent ?? 100
                    if lhsSecondary != rhsSecondary { return lhsSecondary > rhsSecondary }

                    let lhsReset = soonestResetDate(for: lhs) ?? .distantFuture
                    let rhsReset = soonestResetDate(for: rhs) ?? .distantFuture
                    if lhsReset != rhsReset { return lhsReset < rhsReset }

                    return lhs.label.localizedCaseInsensitiveCompare(rhs.label) == .orderedAscending

                case 1:
                    return lhs.label.localizedCaseInsensitiveCompare(rhs.label) == .orderedAscending

                default:
                    let lhsReset = soonestResetDate(for: lhs) ?? .distantFuture
                    let rhsReset = soonestResetDate(for: rhs) ?? .distantFuture
                    if lhsReset != rhsReset { return lhsReset < rhsReset }

                    return lhs.label.localizedCaseInsensitiveCompare(rhs.label) == .orderedAscending
                }
            }

        case .soonestReset:
            sortedInactive = inactive.sorted { lhs, rhs in
                let lhsReset = upcomingResetDate(for: lhs, now: now) ?? .distantFuture
                let rhsReset = upcomingResetDate(for: rhs, now: now) ?? .distantFuture
                if lhsReset != rhsReset { return lhsReset < rhsReset }

                return lhs.label.localizedCaseInsensitiveCompare(rhs.label) == .orderedAscending
            }
        }

        if let active {
            return [active] + sortedInactive
        }
        return sortedInactive
    }

    static func recommendedNextAccountId(in ordered: [CodexAccount], activeId: UUID?) -> UUID? {
        ordered.first { account in
            account.id != activeId && readinessTier(account) == 0
        }?.id
    }

    static func isExhausted(_ account: CodexAccount) -> Bool {
        guard let usage = account.cachedUsage else { return false }
        if usage.limitReached { return true }
        if let primary = usage.primaryWindow, primary.remainingPercent <= 0 {
            return true
        }
        return false
    }

    /// 0 = ready with headroom, 1 = no usage fetched yet, 2 = exhausted / blocked.
    static func readinessTier(_ account: CodexAccount) -> Int {
        guard let usage = account.cachedUsage else { return 1 }
        if isExhausted(account) { return 2 }
        if let primary = usage.primaryWindow, primary.remainingPercent > 0 {
            return 0
        }
        return 1
    }

    static func soonestResetDate(for account: CodexAccount) -> Date? {
        guard let usage = account.cachedUsage else { return nil }
        let dates = [
            usage.primaryWindow?.resolvedResetDate(fetchedAt: usage.fetchedAt),
            usage.secondaryWindow?.resolvedResetDate(fetchedAt: usage.fetchedAt)
        ].compactMap { $0 }
        return dates.min()
    }

    static func upcomingResetDate(for account: CodexAccount, now: Date) -> Date? {
        guard let usage = account.cachedUsage else { return nil }
        let primary = usage.primaryWindow?.resolvedResetDate(fetchedAt: usage.fetchedAt)
        let secondary = usage.secondaryWindow?.resolvedResetDate(fetchedAt: usage.fetchedAt)

        if let primary, primary > now.addingTimeInterval(-60) {
            return primary
        }
        if let secondary, secondary > now.addingTimeInterval(-60) {
            return secondary
        }
        return primary ?? secondary
    }
}

struct ScheduledCheck: Sendable, Equatable {
    var date: Date
    var accountIds: [UUID]
}

enum RefreshPlanner {
    private static let resetBufferSeconds: TimeInterval = 10
    private static let groupWindowSeconds: TimeInterval = 15
    private static let activeStaleSeconds: TimeInterval = 300

    /// Returns the earliest upcoming reset check (plus a small buffer so the remote window has rolled over), grouping resets that land close together.
    static func nextScheduledCheck(
        for accounts: [CodexAccount],
        policy: RefreshPolicy,
        now: Date = Date()
    ) -> ScheduledCheck? {
        guard policy == .onReset else { return nil }

        var candidates: [(accountId: UUID, checkDate: Date)] = []
        for account in accounts {
            guard let usage = account.cachedUsage else { continue }
            let resetDates = [
                usage.primaryWindow?.resolvedResetDate(fetchedAt: usage.fetchedAt),
                usage.secondaryWindow?.resolvedResetDate(fetchedAt: usage.fetchedAt)
            ].compactMap { $0 }

            let upcoming = resetDates
                .filter { resetDate in
                    resetDate > now.addingTimeInterval(-60) && usage.fetchedAt < resetDate
                }
                .min()

            if let upcoming {
                let targetDate = upcoming.addingTimeInterval(resetBufferSeconds)
                candidates.append((account.id, max(now.addingTimeInterval(1), targetDate)))
            }
        }

        guard let earliest = candidates.min(by: { $0.checkDate < $1.checkDate }) else {
            return nil
        }

        let groupedIds = candidates
            .filter { $0.checkDate.timeIntervalSince(earliest.checkDate) <= groupWindowSeconds }
            .map(\.accountId)

        return ScheduledCheck(date: earliest.checkDate, accountIds: groupedIds)
    }

    /// Avoids pinging idle accounts on launch when their cached window has not reset yet.
    static func accountsNeedingStartupRefresh(
        _ accounts: [CodexAccount],
        activeId: UUID?,
        policy: RefreshPolicy,
        now: Date = Date()
    ) -> [UUID] {
        guard policy == .onReset else { return [] }

        return accounts.compactMap { account in
            guard let usage = account.cachedUsage else {
                return account.id
            }

            let primaryReset = usage.primaryWindow?.resolvedResetDate(fetchedAt: usage.fetchedAt)
            let secondaryReset = usage.secondaryWindow?.resolvedResetDate(fetchedAt: usage.fetchedAt)
            let hasElapsedReset = [primaryReset, secondaryReset].compactMap { $0 }.contains { resetDate in
                resetDate <= now && usage.fetchedAt < resetDate
            }

            if hasElapsedReset {
                return account.id
            }

            if account.id == activeId, now.timeIntervalSince(usage.fetchedAt) > activeStaleSeconds {
                return account.id
            }

            return nil
        }
    }
}
