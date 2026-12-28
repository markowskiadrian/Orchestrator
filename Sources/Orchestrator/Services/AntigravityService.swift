import Foundation

struct AntigravityService: Sendable {
    func fetchUsage() async -> AntigravitySnapshot {
        guard let agyURL = CLIResolver.resolve("agy") else {
            return .placeholder(.cliMissing)
        }

        do {
            let jsonResult = try await ProcessRunner.run(
                executable: agyURL,
                arguments: ["usage", "--json"],
                timeout: 15
            )

            let combined = [jsonResult.stdout, jsonResult.stderr]
                .filter { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
                .joined(separator: "\n")

            if jsonResult.timedOut {
                return AntigravitySnapshot(
                    status: .error("Przekroczono czas odpowiedzi agy (15 s)."),
                    email: nil, plan: nil, creditsSummary: nil, buckets: [],
                    rawOutput: combined.isEmpty ? nil : combined,
                    fetchedAt: Date()
                )
            }

            if AntigravityUsageParser.looksSignedOut(combined) {
                return AntigravitySnapshot(
                    status: .signedOut,
                    email: nil, plan: nil, creditsSummary: nil, buckets: [],
                    rawOutput: combined.isEmpty ? nil : combined,
                    fetchedAt: Date()
                )
            }

            if jsonResult.exitCode == 0,
               let parsed = AntigravityUsageParser.parse(output: jsonResult.stdout, fetchedAt: Date()) {
                return parsed
            }

            // Fall back to plain text output when a CLI version rejects --json.
            let textResult = try await ProcessRunner.run(
                executable: agyURL,
                arguments: ["usage"],
                timeout: 15
            )
            let textCombined = [textResult.stdout, textResult.stderr]
                .filter { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
                .joined(separator: "\n")

            if AntigravityUsageParser.looksSignedOut(textCombined) {
                return AntigravitySnapshot(
                    status: .signedOut,
                    email: nil, plan: nil, creditsSummary: nil, buckets: [],
                    rawOutput: textCombined.isEmpty ? nil : textCombined,
                    fetchedAt: Date()
                )
            }

            if textResult.exitCode == 0,
               let parsed = AntigravityUsageParser.parse(output: textResult.stdout, fetchedAt: Date()) {
                return parsed
            }

            let detail = textCombined.isEmpty ? combined : textCombined
            return AntigravitySnapshot(
                status: .error(detail.isEmpty ? "Nie udało się odczytać limitów Antigravity." : firstLine(of: detail)),
                email: nil, plan: nil, creditsSummary: nil, buckets: [],
                rawOutput: detail.isEmpty ? nil : detail,
                fetchedAt: Date()
            )
        } catch {
            return AntigravitySnapshot(
                status: .error(error.localizedDescription),
                email: nil, plan: nil, creditsSummary: nil, buckets: [],
                rawOutput: nil,
                fetchedAt: Date()
            )
        }
    }

    private func firstLine(of text: String) -> String {
        text.trimmingCharacters(in: .whitespacesAndNewlines)
            .split(separator: "\n")
            .first
            .map(String.init) ?? text
    }
}

enum AntigravityUsageParser {
    static func looksSignedOut(_ text: String) -> Bool {
        let lower = text.lowercased()
        return lower.contains("please sign in")
            || lower.contains("not signed in")
            || lower.contains("not logged in")
            || lower.contains("run `agy login`")
            || lower.contains("launch the cli without arguments to sign in")
    }

    static func parse(output: String, fetchedAt: Date = Date()) -> AntigravitySnapshot? {
        let trimmed = output.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }

        if looksSignedOut(trimmed) {
            return AntigravitySnapshot(
                status: .signedOut,
                email: nil, plan: nil, creditsSummary: nil, buckets: [],
                rawOutput: trimmed,
                fetchedAt: fetchedAt
            )
        }

        if let jsonData = trimmed.data(using: .utf8),
           let root = try? JSONSerialization.jsonObject(with: jsonData) as? [String: Any] {
            return parseJSON(root, rawOutput: trimmed, fetchedAt: fetchedAt)
        }

        return parsePlainText(trimmed, fetchedAt: fetchedAt)
    }

    /// Walks flexible JSON shapes because `agy usage --json` fields can vary by plan type (consumer vs Workspace).
    static func parseJSON(_ root: [String: Any], rawOutput: String, fetchedAt: Date) -> AntigravitySnapshot {
        let email = findString(in: root, keys: ["email", "user_email"])
            ?? (root["account"] as? [String: Any]).flatMap { findString(in: $0, keys: ["email"]) }
            ?? (root["user"] as? [String: Any]).flatMap { findString(in: $0, keys: ["email"]) }

        let plan = findString(in: root, keys: ["plan", "plan_name", "plan_type", "tier", "subscription"])
            ?? (root["account"] as? [String: Any]).flatMap { findString(in: $0, keys: ["plan", "tier"]) }

        let creditsSummary = parseCreditsSummary(from: root)
        var buckets: [AntigravityQuotaBucket] = []

        for arrayKey in ["buckets", "quotas", "models", "windows", "limits"] {
            if let items = root[arrayKey] as? [[String: Any]] {
                for (index, item) in items.enumerated() {
                    if let bucket = parseBucket(from: item, fallbackLabel: "Limit \(index + 1)", index: index) {
                        buckets.append(bucket)
                    }
                }
            } else if let dict = root[arrayKey] as? [String: Any] {
                for (key, value) in dict.sorted(by: { $0.key < $1.key }) {
                    if let item = value as? [String: Any],
                       let bucket = parseBucket(from: item, fallbackLabel: humanizeKey(key), index: buckets.count) {
                        buckets.append(bucket)
                    }
                }
            }
        }

        if buckets.isEmpty, let nestedQuota = root["quota"] as? [String: Any] {
            for (key, value) in nestedQuota.sorted(by: { $0.key < $1.key }) {
                if let item = value as? [String: Any],
                   let bucket = parseBucket(from: item, fallbackLabel: humanizeKey(key), index: buckets.count) {
                    buckets.append(bucket)
                }
            }
        }

        if buckets.isEmpty, let direct = parseBucket(from: root, fallbackLabel: "Limit główny", index: 0) {
            buckets.append(direct)
        }

        return AntigravitySnapshot(
            status: .connected,
            email: email,
            plan: plan,
            creditsSummary: creditsSummary,
            buckets: buckets,
            rawOutput: rawOutput,
            fetchedAt: fetchedAt
        )
    }

    private static func parseBucket(from dict: [String: Any], fallbackLabel: String, index: Int) -> AntigravityQuotaBucket? {
        let label = findString(in: dict, keys: ["label", "name", "display_name", "model", "window", "id"]) ?? fallbackLabel
        let usedPct = findDouble(in: dict, keys: ["used_percent", "usedPercent", "percent_used", "utilization"])
        var remainingPct = findDouble(in: dict, keys: ["remaining_percent", "remainingPercent", "percent_remaining"])

        if remainingPct == nil,
           let remainingFraction = findDouble(in: dict, keys: ["remaining_fraction", "remainingFraction"]) {
            remainingPct = remainingFraction <= 1.0 ? remainingFraction * 100 : remainingFraction
        }

        var computedUsed = usedPct
        if computedUsed == nil,
           let used = findDouble(in: dict, keys: ["used", "consumed"]),
           let limit = findDouble(in: dict, keys: ["limit", "total", "max"]),
           limit > 0 {
            computedUsed = (used / limit) * 100
        }

        let resetAt = parseResetDate(from: dict)
        let resetLabel = findString(in: dict, keys: ["reset_label", "resets_in", "reset_text"])
        let detail = findString(in: dict, keys: ["detail", "description", "status", "summary"])

        guard computedUsed != nil || remainingPct != nil || detail != nil else {
            return nil
        }

        return AntigravityQuotaBucket(
            id: "\(index)-\(label)",
            label: label,
            usedPercent: computedUsed,
            remainingPercent: remainingPct,
            detailText: detail,
            resetAt: resetAt,
            resetLabel: resetLabel
        )
    }

    private static func parseCreditsSummary(from root: [String: Any]) -> String? {
        if let credits = root["credits"] as? [String: Any] {
            if let remaining = findDouble(in: credits, keys: ["remaining", "balance", "available"]) {
                let total = findDouble(in: credits, keys: ["total", "limit"])
                if let total {
                    return "\(formatNumber(remaining)) / \(formatNumber(total))"
                }
                return formatNumber(remaining)
            }
            if let summary = findString(in: credits, keys: ["summary", "label", "status"]) {
                return summary
            }
        }
        if let value = findDouble(in: root, keys: ["ai_credits", "credits_remaining"]) {
            return formatNumber(value)
        }
        return nil
    }

    private static func parsePlainText(_ text: String, fetchedAt: Date) -> AntigravitySnapshot? {
        var email: String?
        var plan: String?
        var credits: String?
        var buckets: [AntigravityQuotaBucket] = []

        let lines = text.split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }
        for (index, line) in lines.enumerated() where !line.isEmpty {
            let lower = line.lowercased()
            if lower.hasPrefix("account:") || lower.hasPrefix("email:") {
                email = line.split(separator: ":", maxSplits: 1).last?.trimmingCharacters(in: .whitespaces)
                continue
            }
            if lower.hasPrefix("plan:") || lower.hasPrefix("tier:") {
                plan = line.split(separator: ":", maxSplits: 1).last?.trimmingCharacters(in: .whitespaces)
                continue
            }
            if lower.hasPrefix("credits:") {
                credits = line.split(separator: ":", maxSplits: 1).last?.trimmingCharacters(in: .whitespaces)
                continue
            }

            if let percentRange = line.range(of: #"\d+(?:[.,]\d+)?%"#, options: .regularExpression) {
                let numberText = line[percentRange]
                    .replacingOccurrences(of: "%", with: "")
                    .replacingOccurrences(of: ",", with: ".")
                guard let value = Double(numberText) else { continue }

                let labelCandidate = line[..<percentRange.lowerBound]
                    .trimmingCharacters(in: CharacterSet(charactersIn: " :-•\t"))
                let label = labelCandidate.isEmpty ? "Limit \(buckets.count + 1)" : labelCandidate
                let isRemaining = lower.contains("remaining") || lower.contains("left") || lower.contains("pozostało")

                let resetLabel: String?
                if let resetRange = line.range(of: #"reset[s]?\s+(?:in\s+)?(.+)$"#, options: [.regularExpression, .caseInsensitive]) {
                    resetLabel = String(line[resetRange]).replacingOccurrences(of: "resets in ", with: "", options: .caseInsensitive)
                } else {
                    resetLabel = nil
                }

                buckets.append(AntigravityQuotaBucket(
                    id: "text-\(index)",
                    label: label,
                    usedPercent: isRemaining ? nil : value,
                    remainingPercent: isRemaining ? value : nil,
                    detailText: nil,
                    resetAt: nil,
                    resetLabel: resetLabel
                ))
            }
        }

        guard email != nil || plan != nil || credits != nil || !buckets.isEmpty else {
            return AntigravitySnapshot(
                status: .connected,
                email: nil, plan: nil, creditsSummary: nil, buckets: [],
                rawOutput: text,
                fetchedAt: fetchedAt
            )
        }

        return AntigravitySnapshot(
            status: .connected,
            email: email,
            plan: plan,
            creditsSummary: credits,
            buckets: buckets,
            rawOutput: text,
            fetchedAt: fetchedAt
        )
    }

    private static func findString(in dict: [String: Any], keys: [String]) -> String? {
        for key in keys {
            if let value = dict[key] as? String {
                let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
                if !trimmed.isEmpty { return trimmed }
            }
        }
        return nil
    }

    private static func findDouble(in dict: [String: Any], keys: [String]) -> Double? {
        for key in keys {
            if let value = dict[key] as? Double { return value }
            if let value = dict[key] as? Int { return Double(value) }
            if let value = dict[key] as? NSNumber { return value.doubleValue }
        }
        return nil
    }

    private static func parseResetDate(from dict: [String: Any]) -> Date? {
        for key in ["reset_at", "resetAt", "resets_at"] {
            if let ts = dict[key] as? TimeInterval {
                return Date(timeIntervalSince1970: ts)
            }
            if let ts = dict[key] as? Int {
                return Date(timeIntervalSince1970: TimeInterval(ts))
            }
            if let raw = dict[key] as? String {
                return DateParser.parseISO8601(raw)
            }
        }
        if let seconds = findDouble(in: dict, keys: ["reset_after_seconds", "resetAfterSeconds"]) {
            return Date().addingTimeInterval(seconds)
        }
        return nil
    }

    private static func humanizeKey(_ key: String) -> String {
        key.replacingOccurrences(of: "_", with: " ")
            .replacingOccurrences(of: "-", with: " ")
            .capitalized
    }

    private static func formatNumber(_ value: Double) -> String {
        if value.rounded() == value {
            return String(Int(value))
        }
        return String(format: "%.1f", value)
    }
}
