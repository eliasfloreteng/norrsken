import Foundation

struct Snapshot: Codable {
    var updatedAt: Date
    var ovationAt: String?
    var kpNow: Double?
    var places: [PlaceForecast]
    /// Optional so a snapshot cached by an older build still decodes.
    var storms: [Storm]?
    var errors: [String]
}

struct Storm: Codable, Hashable, Identifiable {
    struct Spot: Codable, Hashable { var key: String; var name: String; var kpNeeded: Double; var cloud: Int?; var clear: Double? }
    var night: String
    var kpMax: Double
    var g: Int
    var from: Date
    var to: Date
    var places: [Spot]

    var id: String { night }
}

struct Place: Codable, Hashable {
    var key: String
    var id: Int?
    var name: String
    var lat: Double
    var lon: Double
    var kind: String

    var isCurrent: Bool { kind == "current" }
}

struct HourScore: Codable, Hashable, Identifiable {
    var t: Date
    var score: Double
    var aurora: Double
    var clear: Double
    var dark: Double
    var kp: Double?
    var cloud: Int?
    var sunAlt: Double

    var id: Date { t }
}

struct NowScore: Codable, Hashable {
    var t: Date
    var score: Double
    var aurora: Double
    var clear: Double
    var dark: Double
    var kp: Double?
    var cloud: Int?
    var sunAlt: Double
    var ovation: Int
    var source: String
}

struct Tonight: Codable, Hashable {
    var peak: Double
    var peakAt: Date?
    var darkFrom: Date?
    var darkTo: Date?
    var kpMax: Double?
    var hours: [HourScore]
}

struct PlaceForecast: Codable, Hashable, Identifiable {
    var place: Place
    var geomagLat: Double
    var kpNeeded: Double
    var now: NowScore
    var night: String
    var tonight: Tonight

    var id: String { place.key }
}

struct SavedPlace: Codable, Hashable { var id: Int; var name: String; var lat: Double; var lon: Double }

enum APIError: LocalizedError {
    case notConfigured
    case http(Int)

    var errorDescription: String? {
        switch self {
        case .notConfigured: "Ingen server-token i bygget (ios/Secrets.xcconfig)."
        case .http(let code): "Servern svarade \(code)."
        }
    }
}

enum API {
    static let host = Bundle.main.object(forInfoDictionaryKey: "NorrskenHost") as? String ?? "norrsken.eliasf.se"
    static let token = Bundle.main.object(forInfoDictionaryKey: "NorrskenToken") as? String ?? ""

    static let decoder: JSONDecoder = {
        let d = JSONDecoder()
        // The server sends ISO strings with milliseconds, which .iso8601 rejects.
        let withFraction = ISO8601DateFormatter()
        withFraction.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let plain = ISO8601DateFormatter()
        d.dateDecodingStrategy = .custom { decoder in
            let s = try decoder.singleValueContainer().decode(String.self)
            if let date = withFraction.date(from: s) ?? plain.date(from: s) { return date }
            throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath, debugDescription: "bad date \(s)"))
        }
        return d
    }()

    private static func request(_ method: String, _ path: String, body: [String: Any]? = nil) async throws -> Data {
        guard !token.isEmpty, let url = URL(string: "https://\(host)\(path)") else { throw APIError.notConfigured }
        var req = URLRequest(url: url, timeoutInterval: 30)
        req.httpMethod = method
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        if let body {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let (data, response) = try await URLSession.shared.data(for: req)
        let code = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(code) else { throw APIError.http(code) }
        return data
    }

    static func forecast(fresh: Bool = false) async throws -> Snapshot {
        try decoder.decode(Snapshot.self, from: try await request("GET", fresh ? "/v1/forecast?fresh=1" : "/v1/forecast"))
    }

    static func addPlace(name: String, lat: Double, lon: Double) async throws {
        _ = try await request("POST", "/v1/places", body: ["name": name, "lat": lat, "lon": lon])
    }

    static func deletePlace(id: Int) async throws {
        _ = try await request("DELETE", "/v1/places/\(id)")
    }

    static func reportLocation(lat: Double, lon: Double, name: String?) async throws {
        var body: [String: Any] = ["lat": lat, "lon": lon]
        if let name { body["name"] = name }
        _ = try await request("PUT", "/v1/location", body: body)
    }

    static func registerDevice(token: String, environment: String) async throws {
        _ = try await request("POST", "/v1/devices", body: ["token": token, "environment": environment])
    }

    struct PushResult: Decodable { var ok: Bool; var reason: String? }
    struct TestPushResponse: Decodable { var results: [PushResult] }

    static func testPush() async throws -> TestPushResponse {
        try decoder.decode(TestPushResponse.self, from: try await request("POST", "/v1/test-push"))
    }
}
