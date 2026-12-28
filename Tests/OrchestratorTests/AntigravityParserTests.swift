import Foundation
import XCTest
@testable import Orchestrator

final class AntigravityParserTests: XCTestCase {
    func testDetectsSignedOutOutput() {
        let parsed = AntigravityUsageParser.parse(output: "Error: Please sign in to view account usage.")
        XCTAssertEqual(parsed?.status, .signedOut)
    }

    func testParsesJSONBucketsAndCredits() {
        let json = """
        {
          "account": {
            "email": "dev@example.test",
            "plan": "Google AI Pro"
          },
          "credits": {
            "remaining": 420,
            "total": 500
          },
          "buckets": [
            {
              "label": "Okno 5 godz.",
              "remaining_fraction": 0.64,
              "reset_after_seconds": 3600
            },
            {
              "label": "Tydzień",
              "used": 30,
              "limit": 100
            }
          ]
        }
        """

        let snapshot = AntigravityUsageParser.parse(output: json)
        XCTAssertEqual(snapshot?.status, .connected)
        XCTAssertEqual(snapshot?.email, "dev@example.test")
        XCTAssertEqual(snapshot?.plan, "Google AI Pro")
        XCTAssertEqual(snapshot?.creditsSummary, "420 / 500")
        XCTAssertEqual(snapshot?.buckets.count, 2)
        XCTAssertEqual(snapshot?.buckets[0].effectiveRemainingPercent, 64)
        XCTAssertEqual(snapshot?.buckets[1].effectiveRemainingPercent, 70)
    }

    func testParsesPlainTextFallback() {
        let text = """
        Account: dev@example.test
        Plan: Team Standard
        Session quota: 82% remaining resets in 2h 10m
        Weekly quota: 40% used
        """

        let snapshot = AntigravityUsageParser.parse(output: text)
        XCTAssertEqual(snapshot?.status, .connected)
        XCTAssertEqual(snapshot?.email, "dev@example.test")
        XCTAssertEqual(snapshot?.plan, "Team Standard")
        XCTAssertEqual(snapshot?.buckets.count, 2)
        XCTAssertEqual(snapshot?.buckets[0].effectiveRemainingPercent, 82)
        XCTAssertEqual(snapshot?.buckets[1].effectiveRemainingPercent, 60)
    }
}
