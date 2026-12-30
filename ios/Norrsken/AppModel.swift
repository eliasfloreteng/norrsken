import CoreLocation
import Foundation
import Observation
import UIKit
import UserNotifications

@MainActor
@Observable
final class AppModel {
    static let shared = AppModel()

    var snapshot: Snapshot?
    var error: String?
    var loading = false
    /// Short-lived feedback, e.g. after the test push.
    var notice: String?

    private let cacheURL = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appending(path: "snapshot.json")

    init() {
        if let data = try? Data(contentsOf: cacheURL) { snapshot = try? API.decoder.decode(Snapshot.self, from: data) }
    }

    func refresh(fresh: Bool = false) async {
        loading = true
        defer { loading = false }
        do {
            let s = try await API.forecast(fresh: fresh)
            snapshot = s
            error = nil
            if let data = try? JSONEncoder().encode(s) { try? data.write(to: cacheURL) }
        } catch {
            self.error = error.localizedDescription
        }
    }

    func add(name: String, coordinate: CLLocationCoordinate2D) async {
        do {
            try await API.addPlace(name: name, lat: coordinate.latitude, lon: coordinate.longitude)
            await refresh()
        } catch { self.error = error.localizedDescription }
    }

    func delete(_ forecast: PlaceForecast) async {
        guard let id = forecast.place.id else { return }
        snapshot?.places.removeAll { $0.id == forecast.id }
        do {
            try await API.deletePlace(id: id)
            await refresh()
        } catch { self.error = error.localizedDescription }
    }

    func requestNotifications() async {
        let granted = (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge])) ?? false
        if granted { UIApplication.shared.registerForRemoteNotifications() }
    }

    func testPush() async {
        let settings = await UNUserNotificationCenter.current().notificationSettings()
        guard settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional else {
            show("Notiser är avstängda för Norrsken i Inställningar.")
            return
        }
        // Re-register in case the token changed since launch; the server only knows what we sent it.
        UIApplication.shared.registerForRemoteNotifications()
        do {
            let response = try await API.testPush()
            let sent = response.results.filter(\.ok).count
            if response.results.isEmpty {
                show("Servern har ingen enhet registrerad än.")
            } else if sent == 0 {
                show("Apple tog inte emot notisen: \(response.results.compactMap(\.reason).joined(separator: ", "))")
            } else {
                show("Testnotis skickad till \(sent) \(sent == 1 ? "enhet" : "enheter").")
            }
        } catch {
            show("Kunde inte skicka: \(error.localizedDescription)")
        }
    }

    private func show(_ text: String) {
        notice = text
        Task {
            try? await Task.sleep(for: .seconds(5))
            if notice == text { notice = nil }
        }
    }
}
