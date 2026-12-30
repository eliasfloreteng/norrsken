import CoreLocation
import Foundation
import MapKit

/// Sends the phone's position to the server so "där du är" can alert.
/// Significant-change monitoring (~500 m+, cell-tower based) is cheap on battery and
/// relaunches the app in the background, but only with Always authorization.
@MainActor
final class LocationReporter: NSObject, CLLocationManagerDelegate {
    static let shared = LocationReporter()

    private let manager = CLLocationManager()
    private var lastSent: CLLocation?

    override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyKilometer
    }

    var status: CLAuthorizationStatus { manager.authorizationStatus }

    func start() {
        switch manager.authorizationStatus {
        case .notDetermined:
            manager.requestWhenInUseAuthorization()
        case .authorizedWhenInUse:
            manager.requestAlwaysAuthorization()
            manager.requestLocation()
        case .authorizedAlways:
            manager.startMonitoringSignificantLocationChanges()
            manager.requestLocation()
        default:
            break
        }
    }

    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        Task { @MainActor in self.start() }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let location = locations.last else { return }
        Task { @MainActor in await self.report(location) }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {}

    private func report(_ location: CLLocation) async {
        // Aurora odds don't change within a few km; skip the chatter.
        if let lastSent, lastSent.distance(from: location) < 3_000 { return }
        let item = try? await MKReverseGeocodingRequest(location: location)?.mapItems.first
        let name = item?.addressRepresentations?.cityName ?? item?.name
        do {
            try await API.reportLocation(lat: location.coordinate.latitude, lon: location.coordinate.longitude, name: name)
            lastSent = location
            await AppModel.shared.refresh()
        } catch {}
    }
}
