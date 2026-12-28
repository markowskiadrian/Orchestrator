import Foundation
import XCTest
@testable import Orchestrator

final class AccountOrderingAndRefreshTests: XCTestCase {
    private func makeAccount(
        label: String,
        primaryUsed: Double?,
        primaryResetAt: Date? = nil,
        secondaryUsed: Double? = nil,
        limitReached: Bool = false,
        fetchedAt: Date = Date()
    ) -> CodexAccount {
        let usage: CodexUsageSnapshot?
        if let primaryUsed {
            let primary = RateLimitWindow(usedPercent: primaryUsed, limitWindowSeconds: 18_000, resetAfterSeconds: nil, resetAt: primaryResetAt)
            let secondary = secondaryUsed.map {
                RateLimitWindow(usedPercent: $0, limitWindowSeconds: 604_800, resetAfterSeconds: nil, resetAt: nil)
            }
            usage = CodexUsageSnapshot(
                planType: "plus",
                allowed: !limitReached,
                limitReached: limitReached,
                primaryWindow: primary,
                secondaryWindow: secondary,
                additionalLimits: [],
                fetchedAt: fetchedAt
            )
        } else {
            usage = nil
        }

        return CodexAccount(
            id: UUID(),
            label: label,
            email: "\(label.lowercased())@example.test",
            accountId: "acct_\(label.lowercased())",
            planType: "plus",
            subscriptionUntil: nil,
            rawAuthJSON: Data("{}".utf8),
            warmupEnabled: true,
            lastWarmupAt: nil,
            lastWarmupStatus: nil,
            cachedUsage: usage,
            addedAt: fetchedAt
        )
    }

    func testRecommendedOrderPinsActiveThenReadyUnknownExhausted() {
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        let active = makeAccount(label: "Active", primaryUsed: 80, fetchedAt: now)
        let readyHigh = makeAccount(label: "ReadyHigh", primaryUsed: 10, secondaryUsed: 20, fetchedAt: now)
        let readyMid = makeAccount(label: "ReadyMid", primaryUsed: 40, secondaryUsed: 10, fetchedAt: now)
        let unknown = makeAccount(label: "Unknown", primaryUsed: nil, fetchedAt: now)
        let exhaustedLater = makeAccount(label: "ExhaustedLater", primaryUsed: 100, primaryResetAt: now.addingTimeInterval(7200), limitReached: true, fetchedAt: now)
        let exhaustedSoon = makeAccount(label: "ExhaustedSoon", primaryUsed: 100, primaryResetAt: now.addingTimeInterval(900), limitReached: true, fetchedAt: now)

        let ordered = AccountOrdering.orderedAccounts(
            [exhaustedLater, unknown, readyMid, exhaustedSoon, active, readyHigh],
            activeId: active.id,
            mode: .recommended,
            now: now
        )

        XCTAssertEqual(ordered.map(\.label), ["Active", "ReadyHigh", "ReadyMid", "Unknown", "ExhaustedSoon", "ExhaustedLater"])
        XCTAssertEqual(AccountOrdering.recommendedNextAccountId(in: ordered, activeId: active.id), readyHigh.id)
    }

    func testSoonestResetOrderPlacesEarliestResetFirst() {
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        let active = makeAccount(label: "Active", primaryUsed: 10, primaryResetAt: now.addingTimeInterval(9000), fetchedAt: now)
        let later = makeAccount(label: "Later", primaryUsed: 50, primaryResetAt: now.addingTimeInterval(5400), fetchedAt: now)
        let soon = makeAccount(label: "Soon", primaryUsed: 90, primaryResetAt: now.addingTimeInterval(600), fetchedAt: now)
        let missing = makeAccount(label: "Missing", primaryUsed: nil, fetchedAt: now)

        let ordered = AccountOrdering.orderedAccounts(
            [missing, later, active, soon],
            activeId: active.id,
            mode: .soonestReset,
            now: now
        )

        XCTAssertEqual(ordered.map(\.label), ["Active", "Soon", "Later", "Missing"])
    }

    func testNextScheduledCheckGroupsCloseResetsAndRespectsManualPolicy() {
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        let resetA = now.addingTimeInterval(1800)
        let resetB = now.addingTimeInterval(1810)
        let resetC = now.addingTimeInterval(7200)

        let a = makeAccount(label: "A", primaryUsed: 100, primaryResetAt: resetA, fetchedAt: now)
        let b = makeAccount(label: "B", primaryUsed: 60, primaryResetAt: resetB, fetchedAt: now)
        let c = makeAccount(label: "C", primaryUsed: 20, primaryResetAt: resetC, fetchedAt: now)

        XCTAssertNil(RefreshPlanner.nextScheduledCheck(for: [a, b, c], policy: .manual, now: now))

        let next = RefreshPlanner.nextScheduledCheck(for: [a, b, c], policy: .onReset, now: now)
        XCTAssertNotNil(next)
        XCTAssertEqual(next?.date, resetA.addingTimeInterval(10))
        XCTAssertEqual(Set(next?.accountIds ?? []), Set([a.id, b.id]))
    }

    func testStartupRefreshSkipsIdleAccountsWithActiveWindow() {
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        let activeStale = makeAccount(label: "ActiveStale", primaryUsed: 30, primaryResetAt: now.addingTimeInterval(3600), fetchedAt: now.addingTimeInterval(-600))
        let idleFresh = makeAccount(label: "IdleFresh", primaryUsed: 100, primaryResetAt: now.addingTimeInterval(3600), fetchedAt: now.addingTimeInterval(-1200))
        let idleResetPassed = makeAccount(label: "IdleReset", primaryUsed: 100, primaryResetAt: now.addingTimeInterval(-120), fetchedAt: now.addingTimeInterval(-1200))
        let noCache = makeAccount(label: "NoCache", primaryUsed: nil, fetchedAt: now)

        let needed = Set(RefreshPlanner.accountsNeedingStartupRefresh(
            [activeStale, idleFresh, idleResetPassed, noCache],
            activeId: activeStale.id,
            policy: .onReset,
            now: now
        ))

        XCTAssertEqual(needed, Set([activeStale.id, idleResetPassed.id, noCache.id]))
        XCTAssertTrue(RefreshPlanner.accountsNeedingStartupRefresh([noCache], activeId: nil, policy: .manual, now: now).isEmpty)
    }

    func testLegacySettingsDecodeMigratesRefreshInterval() throws {
        let legacyPolling = """
        {
          "theme": "dark",
          "refreshInterval": "fiveMinutes",
          "warmupMode": "off",
          "dailyWarmupHour": 7,
          "dailyWarmupMinute": 30,
          "maskEmails": false,
          "showInDock": true
        }
        """.data(using: .utf8)!
        let decodedPolling = try JSONDecoder().decode(AppSettings.self, from: legacyPolling)
        XCTAssertEqual(decodedPolling.refreshPolicy, .onReset)
        XCTAssertEqual(decodedPolling.sortMode, .recommended)

        let legacyManual = """
        {
          "theme": "light",
          "refreshInterval": "manual",
          "warmupMode": "off",
          "dailyWarmupHour": 8,
          "dailyWarmupMinute": 0,
          "maskEmails": true,
          "showInDock": false
        }
        """.data(using: .utf8)!
        let decodedManual = try JSONDecoder().decode(AppSettings.self, from: legacyManual)
        XCTAssertEqual(decodedManual.refreshPolicy, .manual)
    }
}
