import Foundation

/// Origin is an exact scheme + canonical host + effective port, not a suffix match.
public struct NativeHTTPOrigin: Equatable, Sendable {
    public let scheme: String
    public let host: String
    public let port: Int
    public init(_ url: URL) throws {
        guard let scheme = url.scheme?.lowercased(), ["http", "https"].contains(scheme),
              let raw = url.host?.lowercased(), !raw.isEmpty, url.user == nil, url.password == nil else {
            throw ToolError("Use an HTTP/HTTPS URL without embedded credentials.")
        }
        let port = url.port ?? (scheme == "https" ? 443 : 80)
        guard (1...65535).contains(port) else { throw ToolError("Invalid HTTP port.") }
        self.scheme = scheme; self.host = raw.trimmingCharacters(in: CharacterSet(charactersIn: "[]")); self.port = port
    }
    public var value: String { "\(scheme)://\(host.contains(":") ? "[" + host + "]" : host):\(port)" }
    /// Only literal loopback is trusted as local cleartext; names can be changed by DNS/Hosts.
    public var literalLoopback: Bool {
        if host == "::1" { return true }
        let parts = host.split(separator: ".", omittingEmptySubsequences: false)
        return parts.count == 4 && parts[0] == "127" && parts.allSatisfy {
            guard let n = UInt8($0) else { return false }; return String(n) == $0
        }
    }
}

public enum HTTPPrivacy {
    public static func sensitiveHeader(_ name: String) -> Bool {
        let lower = name.lowercased()
        return ["authorization", "cookie", "token", "secret", "password", "key", "session",
                "credential", "signature", "referer"].contains { lower.contains($0) }
    }
    public static func reservedHeader(_ name: String) -> Bool {
        ["host", "content-length", "transfer-encoding", "connection", "proxy-authorization",
         "proxy-connection", "upgrade", "trailer", "te", "expect"].contains(name.lowercased())
    }
    public static func safeURL(_ url: String, originOnly: Bool = false) -> String {
        guard let original = URL(string: url), let origin = try? NativeHTTPOrigin(original) else { return "" }
        if originOnly { return origin.value }
        guard var components = URLComponents(url: original, resolvingAgainstBaseURL: false) else { return "" }
        components.user = nil; components.password = nil; components.query = nil; components.fragment = nil
        return components.url?.absoluteString ?? origin.value
    }
    public static func checkTransport(_ request: URLRequest, allowPlainHTTP: Bool) throws -> NativeHTTPOrigin {
        guard let url = request.url else { throw ToolError("Invalid request URL.") }
        let origin = try NativeHTTPOrigin(url)
        if origin.scheme == "http", !origin.literalLoopback {
            guard allowPlainHTTP else {
                throw ToolError("Remote plaintext HTTP requires explicit permission; use HTTPS or a literal loopback address.")
            }
            guard !(request.allHTTPHeaderFields ?? [:]).keys.contains(where: sensitiveHeader) else {
                throw ToolError("Credential/cookie/sensitive headers cannot be sent over remote plaintext HTTP.")
            }
        }
        return origin
    }
    public static func summary(_ request: URLRequest) throws -> String {
        guard let url = request.url else { throw ToolError("Invalid request URL.") }
        let origin = try NativeHTTPOrigin(url)
        return "\(request.httpMethod ?? "GET") \(origin.value)\n\(request.httpBody?.count ?? 0) body bytes · \((request.allHTTPHeaderFields ?? [:]).count) headers"
    }
    /// The active HTTP workbench is memory-only. Keep just harmless preferences in
    /// newly persisted drafts; a legacy record is retained separately until an
    /// explicit user decision, so a software upgrade does not destroy old data.
    public static func sessionPreferences(_ input: DraftRecord) -> DraftRecord {
        var output = DraftRecord(); output.mode = ["GET","POST","PUT","PATCH","DELETE","HEAD","OPTIONS"].contains(input.mode) ? input.mode : "GET"
        var opts = HTTPOptions(); opts.timeout = input.http?.timeout ?? 30; opts.followRedirects = input.http?.followRedirects ?? false
        output.http = opts
        return output
    }
    /// Metadata-only history never serializes request/response bodies or headers,
    /// cookie values, raw URLs/paths, environment variables, or credential aliases.
    public static func historyMetadata(_ input: DraftRecord, response: HTTPResultMetadata) -> DraftRecord {
        var output = sessionPreferences(input)
        output.option = safeURL(input.option, originOnly: true)
        output.httpResult = HTTPResultMetadata(status: response.status, headers: "", cookies: "",
            url: safeURL(response.url, originOnly: true), elapsed: response.elapsed, bytes: response.bytes)
        return output
    }
    /// Explicitly saved collection templates omit credentials, responses and
    /// attachment paths. Values/body are retained only after explicit opt-in.
    public static func collectionTemplate(_ input: DraftRecord, includeValues: Bool) -> DraftRecord {
        var output = sessionPreferences(input)
        output.option = safeURL(input.option)
        var opts = output.http ?? HTTPOptions()
        let source = input.http ?? HTTPOptions()
        opts.bodyKind = source.bodyKind
        opts.credentialAlias = source.credentialAlias
        func fields(_ list: [HTTPField]) -> [HTTPField] {
            list.map { field in
                var copy = field
                if !includeValues || sensitiveHeader(copy.name) { copy.value = "" }
                return copy
            }
        }
        opts.params = fields(source.params); opts.form = fields(source.form)
        opts.cookies = source.cookies.map { var field = $0; field.value = ""; field.enabled = false; return field }
        opts.multipart = source.multipart.map { original in
            var part = original; part.filePath = ""
            if part.isFile || !includeValues || sensitiveHeader(part.name) { part.value = ""; if part.isFile { part.enabled = false } }
            return part
        }
        // Invalid header text is never stored. Only explicitly opted-in values,
        // plus known format headers, survive; sensitive header lines are omitted.
        let pairs = (try? HTTPFields.headerLines(input.secondary)) ?? []
        output.secondary = pairs
            .filter { !sensitiveHeader($0.0) && !reservedHeader($0.0) && (includeValues || ["content-type","accept"].contains($0.0.lowercased())) }
            .map { "\($0.0): \($0.1)" }.joined(separator: "\n")
        if includeValues, opts.bodyKind == .raw || opts.bodyKind == .json { output.input = input.input }
        output.http = opts
        return output
    }
}
