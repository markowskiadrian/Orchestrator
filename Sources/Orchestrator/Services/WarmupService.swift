import Foundation

struct WarmupOutcome: Sendable {
    var succeeded: Bool
    var message: String
    var updatedAuthJSON: Data?
}

struct WarmupService: Sendable {
    /// Runs a minimal ephemeral Codex call in an isolated CODEX_HOME so the user's live session and auth.json remain untouched.
    func warmup(account: CodexAccount) async -> WarmupOutcome {
        guard let codexURL = CLIResolver.resolve("codex") else {
            return WarmupOutcome(succeeded: false, message: "Brak CLI codex w systemie.", updatedAuthJSON: nil)
        }

        let tempDir = FileManager.default.temporaryDirectory
            .appendingPathComponent("orchestrator-warmup-\(UUID().uuidString)", isDirectory: true)
        let authURL = tempDir.appendingPathComponent("auth.json")

        defer { try? FileManager.default.removeItem(at: tempDir) }

        do {
            try SecureFileWriter.writeAtomically(account.rawAuthJSON, to: authURL)
            let result = try await ProcessRunner.run(
                executable: codexURL,
                arguments: [
                    "exec",
                    "--ephemeral",
                    "--ignore-user-config",
                    "--ignore-rules",
                    "--skip-git-repo-check",
                    "-s", "read-only",
                    "Reply with ok"
                ],
                environment: ["CODEX_HOME": tempDir.path],
                timeout: 45
            )

            let updatedAuth = (try? Data(contentsOf: authURL)).flatMap { data in
                data != account.rawAuthJSON ? data : nil
            }

            if result.timedOut {
                return WarmupOutcome(succeeded: false, message: "Przekroczono czas (45 s).", updatedAuthJSON: updatedAuth)
            }
            if result.exitCode == 0 {
                return WarmupOutcome(succeeded: true, message: "Rozgrzane", updatedAuthJSON: updatedAuth)
            }

            let detail = result.stderr.trimmingCharacters(in: .whitespacesAndNewlines)
                .split(separator: "\n").last.map(String.init) ?? "kod \(result.exitCode)"
            return WarmupOutcome(succeeded: false, message: "Błąd: \(detail)", updatedAuthJSON: updatedAuth)
        } catch {
            return WarmupOutcome(succeeded: false, message: error.localizedDescription, updatedAuthJSON: nil)
        }
    }

    /// Launches `codex login` in an isolated CODEX_HOME so adding a new account does not overwrite the active session.
    func loginNewAccount() async throws -> Data {
        guard let codexURL = CLIResolver.resolve("codex") else {
            throw CodexAuthError.fileNotFound("codex (zainstaluj Codex CLI)")
        }

        let tempDir = FileManager.default.temporaryDirectory
            .appendingPathComponent("orchestrator-login-\(UUID().uuidString)", isDirectory: true)
        let authURL = tempDir.appendingPathComponent("auth.json")

        try FileManager.default.createDirectory(at: tempDir, withIntermediateDirectories: true, attributes: [
            .posixPermissions: 0o700
        ])

        defer { try? FileManager.default.removeItem(at: tempDir) }

        let result = try await ProcessRunner.run(
            executable: codexURL,
            arguments: ["login"],
            environment: ["CODEX_HOME": tempDir.path],
            timeout: 180
        )

        if result.timedOut {
            throw CodexAuthError.networkFailure("Logowanie przekroczyło limit czasu (3 min).")
        }
        guard result.exitCode == 0 else {
            let reason = result.stderr.trimmingCharacters(in: .whitespacesAndNewlines)
            throw CodexAuthError.unauthorized(reason.isEmpty ? "Logowanie zostało przerwane." : reason)
        }
        guard let data = try? Data(contentsOf: authURL), !data.isEmpty else {
            throw CodexAuthError.fileNotFound("Nie zapisano nowego pliku auth.json.")
        }
        return data
    }
}
