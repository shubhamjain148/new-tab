import SwiftUI
import AppKit

struct MenuContent: View {
    @ObservedObject var server: ServerManager
    @ObservedObject var launchAtLogin: LaunchAtLogin

    var body: some View {
        Button("Open new tab") {
            openNewTab()
        }
        .keyboardShortcut("n")

        Divider()

        Text("Server: 47321 · \(server.state.label)")
        if let start = server.uptimeStart, case .online = server.state {
            Text("Uptime: \(Self.uptimeString(from: start))")
        }

        Divider()

        Button("Restart server") {
            server.restart()
        }
        .keyboardShortcut("r")

        Button("Show logs…") {
            revealLog()
        }

        Button("Edit .env…") {
            openEnvFile()
        }

        Button("Reveal extension in Finder") {
            revealExtension()
        }

        Divider()

        Toggle("Launch at login", isOn: Binding(
            get: { launchAtLogin.isEnabled },
            set: { _ in launchAtLogin.toggle() }
        ))

        Divider()

        Button("Quit") {
            NSApplication.shared.terminate(nil)
        }
        .keyboardShortcut("q")
    }

    private func openNewTab() {
        // Opens the browser's default new-tab page. If our extension is
        // loaded and installed as the new-tab override, this lands on our
        // dashboard.
        if let url = URL(string: "chrome://newtab") {
            NSWorkspace.shared.open(url)
        }
    }

    private func revealLog() {
        let logURL = FileManager.default
            .urls(for: .libraryDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Logs/NewTabHelper/server.log")
        if FileManager.default.fileExists(atPath: logURL.path) {
            NSWorkspace.shared.selectFile(logURL.path, inFileViewerRootedAtPath: "")
        } else {
            NSWorkspace.shared.open(logURL.deletingLastPathComponent())
        }
    }

    private func openEnvFile() {
        let dataDir = FileManager.default
            .urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("NewTabHelper", isDirectory: true)
        let envURL = dataDir.appendingPathComponent(".env")
        if FileManager.default.fileExists(atPath: envURL.path) {
            NSWorkspace.shared.open(envURL)
        } else {
            // Fall back to revealing the folder so the user can create one.
            NSWorkspace.shared.open(dataDir)
        }
    }

    private func revealExtension() {
        let bundleResource = Bundle.main.resourcePath ?? ""
        let extPath = bundleResource + "/extension"
        if FileManager.default.fileExists(atPath: extPath) {
            NSWorkspace.shared.selectFile(extPath, inFileViewerRootedAtPath: "")
            return
        }
        // Dev fallback: find the repo's dist folder relative to the binary.
        let exe = Bundle.main.executableURL?.deletingLastPathComponent().path ?? ""
        let devCandidates = [
            exe + "/../../../../new-tab-v2/dist",
            exe + "/../../new-tab-v2/dist",
        ]
        for c in devCandidates {
            let resolved = URL(fileURLWithPath: c).standardized.path
            if FileManager.default.fileExists(atPath: resolved) {
                NSWorkspace.shared.selectFile(resolved, inFileViewerRootedAtPath: "")
                return
            }
        }
    }

    static func uptimeString(from start: Date) -> String {
        let secs = Int(Date().timeIntervalSince(start))
        if secs < 60 { return "\(secs)s" }
        let mins = secs / 60
        if mins < 60 { return "\(mins)m \(secs % 60)s" }
        let hrs = mins / 60
        return "\(hrs)h \(mins % 60)m"
    }
}
