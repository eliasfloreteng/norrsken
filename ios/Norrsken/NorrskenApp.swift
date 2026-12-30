import SwiftUI
import UIKit

final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        // A background relaunch for a significant location change lands here with no UI.
        Task { @MainActor in LocationReporter.shared.start() }
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        let hex = deviceToken.map { String(format: "%02x", $0) }.joined()
        Task { try? await API.registerDevice(token: hex, environment: PushEnvironment.current.wireValue) }
    }
}

@main
struct NorrskenApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            ContentView()
                .preferredColorScheme(.dark)
                .task { await AppModel.shared.requestNotifications() }
                .onChange(of: scenePhase) { _, phase in
                    if phase == .active { Task { await AppModel.shared.refresh() } }
                }
        }
    }
}
