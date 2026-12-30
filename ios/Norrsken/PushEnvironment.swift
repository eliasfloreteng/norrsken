import Foundation

/// Which APNs gateway this build's device tokens belong to.
///
/// A token minted against the sandbox gateway is rejected by the production one
/// and vice versa, so the server has to be told which to use. `#if DEBUG` is the
/// wrong signal — a Release build installed from Xcode or over ad-hoc is still
/// a *development* build. The authoritative answer is the `aps-environment`
/// entitlement in the provisioning profile Apple embedded in the bundle.
enum PushEnvironment {
    case sandbox
    case production

    var wireValue: String {
        switch self {
        case .sandbox: "sandbox"
        case .production: "production"
        }
    }

    static let current: PushEnvironment = {
        guard let url = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision"),
              let data = try? Data(contentsOf: url)
        else {
            // No profile: the simulator, or a build we can't reason about.
            return .sandbox
        }
        return environment(inProfile: data)
    }()

    /// The profile is a CMS blob with a plain-text plist in the middle; slice it
    /// out rather than pulling in a CMS decoder for one string.
    static func environment(inProfile data: Data) -> PushEnvironment {
        guard let text = String(data: data, encoding: .isoLatin1),
              let start = text.range(of: "<?xml"),
              let end = text.range(of: "</plist>")
        else { return .sandbox }

        let plist = String(text[start.lowerBound..<end.upperBound])
        guard let plistData = plist.data(using: .isoLatin1),
              let parsed = try? PropertyListSerialization.propertyList(from: plistData, format: nil),
              let root = parsed as? [String: Any],
              let entitlements = root["Entitlements"] as? [String: Any],
              let aps = entitlements["aps-environment"] as? String
        else { return .sandbox }

        return aps == "production" ? .production : .sandbox
    }
}
