import Foundation
import ServiceManagement
import SwiftUI

/// Thin wrapper around SMAppService for the main bundle.
/// Works out of the box for ad-hoc-signed apps on macOS 13+.
@MainActor
final class LaunchAtLogin: ObservableObject {
    @Published var isEnabled: Bool = false

    private let service = SMAppService.mainApp

    init() {
        refresh()
    }

    func refresh() {
        switch service.status {
        case .enabled:
            isEnabled = true
        default:
            isEnabled = false
        }
    }

    func toggle() {
        do {
            if isEnabled {
                try service.unregister()
            } else {
                try service.register()
            }
        } catch {
            NSLog("Launch-at-login toggle failed: \(error.localizedDescription)")
        }
        refresh()
    }
}
