import Foundation
import Security
import CryptoKit

public struct NativeCredentialReference: Equatable, Sendable {
    fileprivate var service: String
    fileprivate var account: String
    public static func bearer(origin: NativeHTTPOrigin, alias: String) throws -> Self {
        let alias = alias.trimmingCharacters(in: .whitespacesAndNewlines)
        guard origin.scheme == "https", !alias.isEmpty, alias.utf8.count <= 128,
              alias.unicodeScalars.allSatisfy({ !CharacterSet.controlCharacters.contains($0) }) else {
            throw ToolError("A stored Bearer credential needs an HTTPS origin and a valid alias.")
        }
        return make(kind: "http-bearer", identity: origin.value + "\u{0}" + alias)
    }
    public static func proxy(host: String, port: Int, username: String) throws -> Self {
        let host = host.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !host.isEmpty, host.utf8.count <= 253, !host.contains("/"), !host.contains("@"),
              host.unicodeScalars.allSatisfy({ !CharacterSet.whitespacesAndNewlines.contains($0) && !CharacterSet.controlCharacters.contains($0) }),
              (1...65535).contains(port), !username.isEmpty, username.utf8.count <= 512,
              username.unicodeScalars.allSatisfy({ !CharacterSet.controlCharacters.contains($0) })
        else { throw ToolError("Invalid proxy credential identity.") }
        return make(kind: "proxy-password", identity: host + "\u{0}" + String(port) + "\u{0}" + username)
    }
    private static func make(kind: String, identity: String) -> Self {
        let digest = SHA256.hash(data: Data(identity.utf8)).map { String(format: "%02x", $0) }.joined()
        return Self(service: Product.bundleID + "." + kind, account: digest)
    }
}

public protocol NativeCredentialStorage: Sendable {
    func read(_ reference: NativeCredentialReference) throws -> String?
    func save(_ value: String, for reference: NativeCredentialReference) throws
    func delete(_ reference: NativeCredentialReference) throws
}

/// Every operation addresses one exact product-owned item. Never use a third
/// party service, enumerate Keychain, or fall back to plaintext preferences.
public struct KeychainNativeCredentials: NativeCredentialStorage {
    public init() {}
    private func query(_ reference: NativeCredentialReference) throws -> [String: Any] {
        guard ProcessInfo.processInfo.environment["MOOTOOL_NATIVE_TEST_DATA"] == nil,
              ProcessInfo.processInfo.environment["MOOTOOL_NATIVE_WORKER"] == nil else {
            throw ToolError("Actual Keychain access is disabled in isolated acceptance workspaces.")
        }
        return [kSecClass as String: kSecClassGenericPassword,
                kSecAttrService as String: reference.service,
                kSecAttrAccount as String: reference.account]
    }
    public func read(_ reference: NativeCredentialReference) throws -> String? {
        var request = try query(reference)
        request[kSecReturnData as String] = true; request[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        let status = SecItemCopyMatching(request as CFDictionary, &item)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = item as? Data, let text = String(data: data, encoding: .utf8) else {
            throw ToolError("Keychain credential unavailable (\(status)).")
        }
        return text
    }
    public func save(_ value: String, for reference: NativeCredentialReference) throws {
        guard value.utf8.count <= 4096, !value.contains("\u{0}") else { throw ToolError("Credential exceeds the supported size.") }
        let key = try query(reference)
        var attributes = key; attributes[kSecValueData as String] = Data(value.utf8)
        let created = SecItemAdd(attributes as CFDictionary, nil)
        if created == errSecDuplicateItem {
            let updated = SecItemUpdate(key as CFDictionary, [kSecValueData as String: Data(value.utf8)] as CFDictionary)
            guard updated == errSecSuccess else { throw ToolError("Keychain update failed (\(updated)).") }
        } else if created != errSecSuccess { throw ToolError("Keychain save failed (\(created)).") }
    }
    public func delete(_ reference: NativeCredentialReference) throws {
        let status = SecItemDelete(try query(reference) as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw ToolError("Keychain delete failed (\(status)).") }
    }
}

public extension HTTPPrivacy {
    /// Called only after explicit request confirmation. Alias and origin are
    /// frozen by the caller. An auth header is never overwritten or replayed.
    static func authorize(_ request: URLRequest, alias: String?, credentials: any NativeCredentialStorage) throws -> URLRequest {
        guard let alias, !alias.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return request }
        guard let url = request.url, request.value(forHTTPHeaderField: "Authorization") == nil else {
            throw ToolError("Remove the explicit Authorization header before using a stored credential.")
        }
        let reference = try NativeCredentialReference.bearer(origin: NativeHTTPOrigin(url), alias: alias)
        guard let token = try credentials.read(reference), !token.isEmpty, token.utf8.count <= 4096,
              token.unicodeScalars.allSatisfy({ $0.value >= 33 && $0.value <= 126 }) else {
            throw ToolError("The exact-origin Bearer credential is missing or invalid.")
        }
        var result = request; result.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
        return result
    }
}
