import Foundation
import CFNetwork

public struct NetworkProxySettings: Equatable, Sendable {
    public var enabled = false
    public var host = ""
    public var port = 8080
    public var username = ""
    public var password = ""

    public init(enabled: Bool = false, host: String = "", port: Int = 8080, username: String = "", password: String = "") {
        self.enabled = enabled
        self.host = host
        self.port = port
        self.username = username
        self.password = password
    }

    public static func configured(defaults: UserDefaults = Product.preferences()) -> NetworkProxySettings {
        NetworkProxySettings(
            enabled: defaults.bool(forKey: Keys.enabled),
            host: defaults.string(forKey: Keys.host) ?? "",
            port: defaults.object(forKey: Keys.port) as? Int ?? Int(defaults.string(forKey: Keys.port) ?? "") ?? 8080,
            username: defaults.string(forKey: Keys.username) ?? ""
        )
    }
    public static func current(defaults: UserDefaults = Product.preferences(),
                               credentials: any NativeCredentialStorage = KeychainNativeCredentials()) throws -> NetworkProxySettings {
        try configured(defaults: defaults).resolvingCredentials(credentials)
    }
    public func resolvingCredentials(_ credentials: any NativeCredentialStorage) throws -> NetworkProxySettings {
        var settings = self
        if settings.enabled, !settings.username.isEmpty {
            let reference = try NativeCredentialReference.proxy(host: settings.host, port: settings.port, username: settings.username)
            guard let password = try credentials.read(reference) else {
                throw ToolError("Configured proxy credential is unavailable. Save or migrate its password in Settings before sending; no direct fallback.")
            }
            settings.password = password
        }
        return settings
    }

    // Legacy data is never automatically consumed. Only an explicit migration
    // button may read and remove the old preference after a successful save.
    public static let legacyPasswordKey = "network.proxyPassword"

    public func connectionProxyDictionary() -> [AnyHashable: Any]? {
        guard enabled else { return nil }
        let trimmed = host.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed.utf8.count <= 253, !trimmed.contains("/"), !trimmed.contains("@"),
              trimmed.unicodeScalars.allSatisfy({ !CharacterSet.whitespacesAndNewlines.contains($0) && !CharacterSet.controlCharacters.contains($0) }),
              (1...65_535).contains(port) else { return nil }
        var dictionary: [AnyHashable: Any] = [
            kCFNetworkProxiesHTTPEnable as String: 1,
            kCFNetworkProxiesHTTPProxy as String: trimmed,
            kCFNetworkProxiesHTTPPort as String: port,
            kCFNetworkProxiesHTTPSEnable as String: 1,
            kCFNetworkProxiesHTTPSProxy as String: trimmed,
            kCFNetworkProxiesHTTPSPort as String: port,
        ]
        if !username.isEmpty {
            dictionary[kCFProxyUsernameKey as String] = username
            dictionary[kCFProxyPasswordKey as String] = password
        }
        return dictionary
    }

    private enum Keys {
        static let enabled = "network.proxyEnabled"
        static let host = "network.proxyHost"
        static let port = "network.proxyPort"
        static let username = "network.proxyUsername"
    }
}
