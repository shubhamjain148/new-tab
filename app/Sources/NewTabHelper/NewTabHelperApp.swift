import SwiftUI

@main
struct NewTabHelperApp: App {
    @StateObject private var server = ServerManager()
    @StateObject private var launchAtLogin = LaunchAtLogin()

    var body: some Scene {
        MenuBarExtra {
            MenuContent(server: server, launchAtLogin: launchAtLogin)
        } label: {
            Image(systemName: server.state.iconName)
                .symbolRenderingMode(.palette)
                .foregroundStyle(server.state.tintColor)
        }
        .menuBarExtraStyle(.menu)
    }
}
