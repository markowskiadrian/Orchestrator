import Foundation

enum CLIResolver {
    static func resolve(_ name: String) -> URL? {
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        var candidates = [
            "\(home)/.local/bin/\(name)",
            "/opt/homebrew/bin/\(name)",
            "/usr/local/bin/\(name)",
            "/usr/bin/\(name)"
        ]

        if let pathEnv = ProcessInfo.processInfo.environment["PATH"] {
            for dir in pathEnv.split(separator: ":") {
                let candidate = "\(dir)/\(name)"
                if !candidates.contains(candidate) {
                    candidates.append(candidate)
                }
            }
        }

        let fm = FileManager.default
        for path in candidates where fm.isExecutableFile(atPath: path) {
            return URL(fileURLWithPath: path)
        }
        return nil
    }
}

struct ProcessResult: Sendable {
    var exitCode: Int32
    var stdout: String
    var stderr: String
    var timedOut: Bool
}

enum ProcessRunner {
    static func run(
        executable: URL,
        arguments: [String],
        environment: [String: String]? = nil,
        timeout: TimeInterval = 30
    ) async throws -> ProcessResult {
        try await Task.detached(priority: .userInitiated) {
            let process = Process()
            process.executableURL = executable
            process.arguments = arguments

            var env = ProcessInfo.processInfo.environment
            if let environment {
                for (key, value) in environment {
                    env[key] = value
                }
            }
            process.environment = env

            let outPipe = Pipe()
            let errPipe = Pipe()
            process.standardOutput = outPipe
            process.standardError = errPipe

            let box = ProcessTimeoutBox()
            try process.run()

            let timer = DispatchSource.makeTimerSource(queue: DispatchQueue.global())
            timer.schedule(deadline: .now() + timeout)
            timer.setEventHandler {
                box.markTimedOut()
                if process.isRunning {
                    process.terminate()
                }
            }
            timer.resume()

            let outData = outPipe.fileHandleForReading.readDataToEndOfFile()
            let errData = errPipe.fileHandleForReading.readDataToEndOfFile()
            process.waitUntilExit()
            timer.cancel()

            return ProcessResult(
                exitCode: process.terminationStatus,
                stdout: String(data: outData, encoding: .utf8) ?? "",
                stderr: String(data: errData, encoding: .utf8) ?? "",
                timedOut: box.didTimeOut
            )
        }.value
    }
}

private final class ProcessTimeoutBox: @unchecked Sendable {
    private let lock = NSLock()
    private var timedOut = false

    func markTimedOut() {
        lock.lock()
        timedOut = true
        lock.unlock()
    }

    var didTimeOut: Bool {
        lock.lock()
        defer { lock.unlock() }
        return timedOut
    }
}

enum SecureFileWriter {
    /// Writes atomically through a sibling temp file with POSIX 0600 permissions so credentials are never briefly world-readable.
    static func writeAtomically(_ data: Data, to destination: URL) throws {
        let fm = FileManager.default
        let directory = destination.deletingLastPathComponent()
        try fm.createDirectory(at: directory, withIntermediateDirectories: true, attributes: [
            .posixPermissions: 0o700
        ])

        let tempURL = directory.appendingPathComponent(".\(destination.lastPathComponent).tmp-\(UUID().uuidString)")
        let fd = open(tempURL.path, O_WRONLY | O_CREAT | O_EXCL, S_IRUSR | S_IWUSR)
        guard fd >= 0 else {
            throw CodexAuthError.permissionFailure(destination.path)
        }

        do {
            try data.withUnsafeBytes { rawBuffer in
                guard let base = rawBuffer.baseAddress else { return }
                var written = 0
                while written < rawBuffer.count {
                    let count = write(fd, base.advanced(by: written), rawBuffer.count - written)
                    if count < 0 {
                        throw CodexAuthError.permissionFailure(tempURL.path)
                    }
                    written += count
                }
            }
            if fsync(fd) != 0 {
                throw CodexAuthError.permissionFailure(tempURL.path)
            }
            close(fd)
        } catch {
            close(fd)
            try? fm.removeItem(at: tempURL)
            throw error
        }

        if rename(tempURL.path, destination.path) != 0 {
            try? fm.removeItem(at: tempURL)
            throw CodexAuthError.permissionFailure(destination.path)
        }

        chmod(destination.path, S_IRUSR | S_IWUSR)
    }
}
