import Foundation
import XCTest
@testable import Orchestrator

final class UsageDecoderTests: XCTestCase {
    func testDecodesFullUsagePayload() throws {
        let json = """
        {
          "plan_type": "pro",
          "rate_limit": {
            "allowed": true,
            "limit_reached": false,
            "primary_window": {
              "used_percent": 28,
              "limit_window_seconds": 18000,
              "reset_after_seconds": 7200,
              "reset_at": 1800000000
            },
            "secondary_window": {
              "used_percent": 65,
              "limit_window_seconds": 604800,
              "reset_after_seconds": 172800
            }
          },
          "additional_rate_limits": [
            {
              "limit_name": "Spark",
              "rate_limit": {
                "primary_window": {
                  "used_percent": 10,
                  "limit_window_seconds": 18000
                }
              }
            }
          ]
        }
        """.data(using: .utf8)!

        let snapshot = try CodexUsageService.decodeUsageResponse(json)
        XCTAssertEqual(snapshot.planType, "pro")
        XCTAssertTrue(snapshot.allowed)
        XCTAssertFalse(snapshot.limitReached)
        XCTAssertEqual(snapshot.primaryWindow?.remainingPercent, 72)
        XCTAssertEqual(snapshot.secondaryWindow?.remainingPercent, 35)
        XCTAssertEqual(snapshot.additionalLimits.count, 1)
        XCTAssertEqual(snapshot.additionalLimits.first?.name, "Spark")
    }

    func testDecodesMissingSecondaryWindowAndLimitReached() throws {
        let json = """
        {
          "plan_type": "plus",
          "rate_limit": {
            "allowed": false,
            "limit_reached": true,
            "primary_window": {
              "used_percent": 100,
              "limit_window_seconds": 18000
            }
          }
        }
        """.data(using: .utf8)!

        let snapshot = try CodexUsageService.decodeUsageResponse(json)
        XCTAssertFalse(snapshot.allowed)
        XCTAssertTrue(snapshot.limitReached)
        XCTAssertEqual(snapshot.primaryWindow?.remainingPercent, 0)
        XCTAssertNil(snapshot.secondaryWindow)
    }

    func testPolishCountdownFormatting() {
        XCTAssertEqual(CountdownFormatter.format(seconds: 0), "teraz")
        XCTAssertEqual(CountdownFormatter.format(seconds: 2700), "45 min")
        XCTAssertEqual(CountdownFormatter.format(seconds: 8040), "2 godz. 14 min")
        XCTAssertEqual(CountdownFormatter.format(seconds: 90000), "1 dzień 1 godz.")
        XCTAssertEqual(CountdownFormatter.format(seconds: 273600), "3 dni 4 godz.")
    }
}
