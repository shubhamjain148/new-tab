import Foundation
import SwiftUI
import AppKit

enum ServerState: Equatable {
    case stopped
    case booting
    case online
    case offline
    case bunMissing
    case error(String)

    var iconName: String {
        switch self {
        case .online: return "circle.fill"
        case .booting: return "circle.dotted"
        case .offline, .stopped: return "circle"
        case .bunMissing, .error: return "exclamationmark.triangle.fill"
        }
    }

    var tintColor: Color {
        switch self {
        case .online: return Color.green
        case .booting: return Color.yellow
        case .offline, .stopped: return Color.secondary
        case .bunMissing, .error: return Color.red
        }
    }

    var label: String {
        switch self {
        case .stopped: return "STOPPED"
        case .booting: return "STARTING…"
        case .online: return "ONLINE"
        case .offline: return "OFFLINE"
        case .bunMissing: return "BUN NOT FOUND"
        case .error(let msg): return "ERR · \(msg)"
        }
    }
}

/// Manages the bundled Bun server as a child Process. Polls /api/health to
/// drive the menubar status, restarts on crash, and tears down cleanly on quit.
@MainActor
final class ServerManager: ObservableObject {
    @Published private(set) var state: ServerState = .stopped
    @Published private(set) var uptimeStart: Date?

    private var process: Process?
    private var healthTimer: Timer?
    private var restartPending = false
    private let healthURL = URL(string: "http://127.0.0.1:47321/api/health")!
    private let logURL: URL

    private var resolvedBunPath: String?
    private let dataDir: URL

    init() {
        // Logs live at ~/Library/Logs/NewTabHelper/server.log
        let logsDir = FileManager.default
            .urls(for: .libraryDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Logs/NewTabHelper", isDirectory: true)
        try? FileManager.default.createDirectory(at: logsDir, withIntermediateDirectories: true)
        self.logURL = logsDir.appendingPathComponent("server.log")

        // Mutable state (DB, .env) lives in ~/Library/Application Support/NewTabHelper.
        // The .app bundle is read-only, so Bun's cwd points here instead.
        let appSupport = FileManager.default
            .urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("NewTabHelper", isDirectory: true)
        try? FileManager.default.createDirectory(at: appSupport, withIntermediateDirectories: true)
        self.dataDir = appSupport

        Self.seedEnvIfMissing(into: appSupport)

        start()
        startHealthPolling()
        observeTermination()
    }

    /// On first launch we copy the bundled .env (or .env.example) into the
    /// user's data dir so they can edit it with a normal editor. Subsequent
    /// launches never touch an existing .env — the user's edits win.
    static func seedEnvIfMissing(into dataDir: URL) {
        let target = dataDir.appendingPathComponent(".env")
        if FileManager.default.fileExists(atPath: target.path) { return }
        guard let serverResource = serverResourcePath() else { return }
        let candidates = [
            URL(fileURLWithPath: serverResource + "/.env"),
            URL(fileURLWithPath: serverResource + "/.env.example"),
        ]
        for src in candidates where FileManager.default.fileExists(atPath: src.path) {
            try? FileManager.default.copyItem(at: src, to: target)
            return
        }
    }

    // MARK: - Lifecycle

    func start() {
        guard process == nil else { return }
        state = .booting
        uptimeStart = nil

        guard let serverDir = Self.serverResourcePath() else {
            state = .error("server/ not found in bundle")
            return
        }

        if resolvedBunPath == nil {
            resolvedBunPath = Self.resolveBun()
        }
        guard let bunPath = resolvedBunPath else {
            state = .bunMissing
            return
        }

        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/bin/zsh")
        // Use a login shell so PATH/env matches the user's terminal — Bun,
        // tmux, git, gh, python3, claude all live there.
        // cwd = mutable data dir (Application Support). bun reads .env from
        // cwd automatically. server.ts is referenced by absolute path so
        // import.meta.dir still resolves pty-bridge.py inside Resources/.
        // DATA_DB_PATH forces the SQLite file into the data dir instead of
        // the read-only bundle.
        let dbPath = dataDir.appendingPathComponent("data.db").path
        let serverTS = serverDir + "/server.ts"
        let cmd = """
        cd '\(dataDir.path)' \
        && export DATA_DB_PATH='\(dbPath)' \
        && exec '\(bunPath)' run '\(serverTS)'
        """
        proc.arguments = ["-l", "-c", cmd]
        proc.standardOutput = Self.appendingHandle(for: logURL)
        proc.standardError = proc.standardOutput

        proc.terminationHandler = { [weak self] p in
            Task { @MainActor in
                guard let self else { return }
                let wasRunning = self.process === p
                self.process = nil
                self.uptimeStart = nil
                if wasRunning {
                    self.state = .stopped
                    self.scheduleAutoRestart()
                }
            }
        }

        do {
            try proc.run()
            self.process = proc
            self.uptimeStart = Date()
        } catch {
            self.state = .error(error.localizedDescription)
        }
    }

    func stop() {
        guard let p = process else { return }
        restartPending = false
        p.terminate()
        // Give it 1.5s to exit gracefully, then SIGKILL if still alive.
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { [weak self] in
            guard let self, let p = self.process, p.isRunning else { return }
            kill(p.processIdentifier, SIGKILL)
        }
    }

    func restart() {
        restartPending = true
        stop()
    }

    private func scheduleAutoRestart() {
        guard restartPending || state != .stopped else {
            // only auto-restart on unexpected crash; otherwise idle
            restartPending = false
            return
        }
        restartPending = false
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { [weak self] in
            self?.start()
        }
    }

    // MARK: - Health polling

    private func startHealthPolling() {
        healthTimer?.invalidate()
        let t = Timer(timeInterval: 3, repeats: true) { [weak self] _ in
            Task { await self?.pollHealth() }
        }
        RunLoop.main.add(t, forMode: .common)
        healthTimer = t
        Task { await pollHealth() }
    }

    private func pollHealth() async {
        do {
            var req = URLRequest(url: healthURL)
            req.timeoutInterval = 2
            let (_, resp) = try await URLSession.shared.data(for: req)
            let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
            await MainActor.run {
                if code == 200 {
                    if case .online = self.state { /* stable */ } else {
                        self.state = .online
                    }
                } else {
                    self.state = .offline
                }
            }
        } catch {
            await MainActor.run {
                // Process may be booting → keep booting label until first success
                if case .booting = self.state { return }
                if self.process != nil {
                    self.state = .offline
                } else if self.state == .online {
                    self.state = .offline
                }
            }
        }
    }

    // MARK: - Clean shutdown on quit

    private func observeTermination() {
        NotificationCenter.default.addObserver(
            forName: NSApplication.willTerminateNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor in
                self?.restartPending = false
                self?.stop()
            }
        }
    }

    // MARK: - Helpers

    static func serverResourcePath() -> String? {
        // Dev: $PWD/server ; Release .app: Contents/Resources/server
        if let bundleResource = Bundle.main.resourcePath {
            let p = bundleResource + "/server"
            if FileManager.default.fileExists(atPath: p + "/server.ts") {
                return p
            }
        }
        // Fallback for `swift run` during development: look up two levels
        // from the binary to the repo's server/ directory.
        let exe = Bundle.main.executableURL?
            .deletingLastPathComponent()
            .path ?? FileManager.default.currentDirectoryPath
        let devCandidates = [
            exe + "/../../../../server",
            exe + "/../../server",
            FileManager.default.currentDirectoryPath + "/server",
        ]
        for c in devCandidates {
            let resolved = URL(fileURLWithPath: c).standardized.path
            if FileManager.default.fileExists(atPath: resolved + "/server.ts") {
                return resolved
            }
        }
        return nil
    }

    /// Finds a usable `bun` binary. First tries common install locations,
    /// then falls back to `zsh -l -c "command -v bun"` to mirror the user's
    /// login shell PATH.
    static func resolveBun() -> String? {
        let fm = FileManager.default
        let home = NSHomeDirectory()
        let candidates = [
            "\(home)/.bun/bin/bun",
            "/opt/homebrew/bin/bun",
            "/usr/local/bin/bun",
        ]
        for c in candidates where fm.isExecutableFile(atPath: c) {
            return c
        }

        // Fall back to login shell lookup.
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/bin/zsh")
        proc.arguments = ["-l", "-c", "command -v bun"]
        let pipe = Pipe()
        proc.standardOutput = pipe
        proc.standardError = Pipe()
        do {
            try proc.run()
            proc.waitUntilExit()
        } catch {
            return nil
        }
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        let path = String(data: data, encoding: .utf8)?
            .trimmingCharacters(in: .whitespacesAndNewlines)
        if let path, !path.isEmpty, fm.isExecutableFile(atPath: path) {
            return path
        }
        return nil
    }

    /// FileHandle opened in append mode (creates the file if missing).
    static func appendingHandle(for url: URL) -> FileHandle {
        if !FileManager.default.fileExists(atPath: url.path) {
            FileManager.default.createFile(atPath: url.path, contents: nil)
        }
        let h = try? FileHandle(forWritingTo: url)
        h?.seekToEndOfFile()
        return h ?? FileHandle.standardOutput
    }
}
