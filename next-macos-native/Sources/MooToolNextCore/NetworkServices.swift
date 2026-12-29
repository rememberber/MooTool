import Foundation
import CFNetwork

public struct HTTPResponse {
    public let status: Int
    public let headers: String
    public let body: String
    public let elapsed: TimeInterval
    public let bytes: Int
    public let cookies: String
    public let url: String
    public var metadata: HTTPResultMetadata { HTTPResultMetadata(status: status, headers: headers, cookies: cookies, url: url, elapsed: elapsed, bytes: bytes) }
}

public enum NetworkServices {
    public static func request(
        _ draft: DraftRecord,
        language: AppLanguage = AppLocalization.preferredLanguage()
    ) throws -> URLRequest {
        let options = draft.http ?? HTTPOptions()
        guard options.timeout.isFinite, (1...120).contains(options.timeout) else { throw err("http.error.timeoutRange", language) }
        for fields in [options.params, options.cookies, options.form] { guard fields.count <= 1000 else { throw err("http.error.fieldLimit", language) } }
        guard options.multipart.count <= 1000 else { throw err("http.error.multipartLimit", language) }
        let url = try HTTPFields.appendingQuery(HTTPFields.query(options.params), to: draft.option, language: language)
        var body = draft.input
        var bodyData: Data?
        var multipartType: String?
        if options.bodyKind == .form { body = HTTPFields.query(options.form) }
        if options.bodyKind == .none { body = "" }
        if options.bodyKind == .multipart && !["GET", "HEAD"].contains(draft.mode.isEmpty ? "GET" : draft.mode) {
            body = ""
            let encoded = try HTTPMultipartBuilder.encode(options.multipart, language: language)
            bodyData = encoded.0
            multipartType = encoded.1
        }
        guard body.utf8.count + (bodyData?.count ?? 0) + draft.secondary.utf8.count <= 10 * 1024 * 1024 else { throw err("http.error.bodyTooLarge", language) }
        var result = try request(method: draft.mode.isEmpty ? "GET" : draft.mode, url: url, headers: draft.secondary, body: body, bodyData: bodyData, language: language)
        result.timeoutInterval = options.timeout
        if let multipartType {
            // The randomly generated boundary must match the body. A literal
            // Content-Type cannot override it with a stale or forged boundary.
            guard result.value(forHTTPHeaderField: "Content-Type") == nil else {
                throw ToolError("Remove the manually supplied Content-Type for multipart; the boundary is generated safely.")
            }
            result.setValue(multipartType, forHTTPHeaderField: "Content-Type")
        } else if result.value(forHTTPHeaderField: "Content-Type") == nil {
            if options.bodyKind == .json { result.setValue("application/json", forHTTPHeaderField: "Content-Type") }
            if options.bodyKind == .form { result.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type") }
        }
        let cookies = try HTTPFields.active(options.cookies).map { field -> String in
            let nameAllowed = CharacterSet(charactersIn: "!#$%&'*+-.^_`|~0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ")
            guard field.name.unicodeScalars.allSatisfy(nameAllowed.contains), field.value.unicodeScalars.allSatisfy({ scalar in
                let n = scalar.value; return n == 33 || (35...43).contains(n) || (45...58).contains(n) || (60...91).contains(n) || (93...126).contains(n)
            }) else { throw err("http.error.cookieInvalid", language) }
            return field.name + "=" + field.value
        }
        if !cookies.isEmpty {
            let values = ([result.value(forHTTPHeaderField: "Cookie")] + cookies.map(Optional.some)).compactMap { $0 }.filter { !$0.isEmpty }
            result.setValue(values.joined(separator: "; "), forHTTPHeaderField: "Cookie")
        }
        return result
    }

    public static func request(
        method: String,
        url: String,
        headers: String,
        body: String,
        bodyData: Data? = nil,
        language: AppLanguage = AppLocalization.preferredLanguage()
    ) throws -> URLRequest {
        guard let url = URL(string: url.trimmingCharacters(in: .whitespacesAndNewlines)),
              ["http", "https"].contains(url.scheme?.lowercased() ?? ""), let host = url.host, !host.isEmpty else { throw err("http.error.urlInvalid", language) }
        _ = try NativeHTTPOrigin(url)
        guard ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"].contains(method) else { throw err("http.error.methodUnsupported", language) }
        var request = URLRequest(url: url, timeoutInterval: 30); request.httpMethod = method
        let lines = try HTTPFields.headerLines(headers, language: language)
        guard headers.utf8.count <= 128 * 1024,
              (bodyData?.count ?? body.utf8.count) <= 10 * 1024 * 1024,
              lines.count <= 1000, !lines.contains(where: { HTTPPrivacy.reservedHeader($0.0) }),
              lines.filter({ $0.0.lowercased() == "authorization" }).count <= 1 else {
            throw ToolError("Unsafe transport header, duplicate authorization, or request limit exceeded.")
        }
        for (key, value) in lines {
            if key.lowercased() == "cookie", let previous = request.value(forHTTPHeaderField: key) { request.setValue(previous + "; " + value, forHTTPHeaderField: key) }
            else { request.addValue(value, forHTTPHeaderField: key) }
        }
        if let bodyData, !bodyData.isEmpty, method != "GET", method != "HEAD" { request.httpBody = bodyData }
        else if !body.isEmpty && method != "GET" && method != "HEAD" { request.httpBody = Data(body.utf8) }
        return request
    }

    public static func send(
        _ request: URLRequest,
        followRedirects: Bool = false,
        allowPlainHTTP: Bool = false,
        proxy: NetworkProxySettings? = nil,
        language: AppLanguage = AppLocalization.preferredLanguage()
    ) async throws -> HTTPResponse {
        let origin = try HTTPPrivacy.checkTransport(request, allowPlainHTTP: allowPlainHTTP)
        guard request.timeoutInterval.isFinite, (1...120).contains(request.timeoutInterval) else { throw err("http.error.timeoutRange", language) }
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForResource = request.timeoutInterval
        config.timeoutIntervalForRequest = request.timeoutInterval
        config.urlCredentialStorage = nil
        config.urlCache = nil
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        // Ephemeral cookies are confined to this single explicitly sent request
        // and exact-origin redirect; no user cookie/credential cache is reused.
        if let proxy, proxy.enabled, !origin.literalLoopback {
            guard let dictionary = proxy.connectionProxyDictionary() else { throw ToolError("Configured proxy is invalid; no direct fallback.") }
            config.connectionProxyDictionary = dictionary
        } else {
            config.connectionProxyDictionary = [
                kCFNetworkProxiesHTTPEnable as String: 0,
                kCFNetworkProxiesHTTPSEnable as String: 0,
                kCFNetworkProxiesSOCKSEnable as String: 0,
                kCFNetworkProxiesProxyAutoConfigEnable as String: 0,
                kCFNetworkProxiesProxyAutoDiscoveryEnable as String: 0
            ]
        }
        let session = URLSession(configuration: config, delegate: RedirectPolicy(follow: followRedirects, origin: origin, initialMethod: request.httpMethod ?? "GET"), delegateQueue: nil)
        defer { session.invalidateAndCancel() }
        let start = Date()
        let response: URLResponse, data: Data
        do {
            try Task.checkCancellation()
            let (stream, incoming) = try await session.bytes(for: request)
            response = incoming
            if incoming.expectedContentLength > 10 * 1024 * 1024 { throw err("http.error.responseTooLarge", language) }
            var buffer = Data()
            for try await byte in stream {
                try Task.checkCancellation()
                if buffer.count >= 10 * 1024 * 1024 { throw err("http.error.responseTooLarge", language) }
                buffer.append(byte)
            }
            data = buffer
        } catch let error as URLError {
            if error.code == .cancelled { throw CancellationError() }
            if error.code == .timedOut { throw ToolError("HTTP request timed out.") }
            // URLError strings may contain the entire secret-bearing URL.
            throw ToolError("HTTP connection or TLS validation failed (code \(error.code.rawValue)).")
        }
        guard let http = response as? HTTPURLResponse else { throw err("http.error.noHttpResponse", language) }
        let fields = http.allHeaderFields.reduce(into: [String: String]()) { $0[String(describing: $1.key)] = String(describing: $1.value) }
        guard fields.reduce(0, { $0 + $1.key.utf8.count + $1.value.utf8.count }) <= 128 * 1024 else { throw ToolError("Response headers exceed limit.") }
        let formatter = ISO8601DateFormatter()
        let cookies = HTTPCookie.cookies(withResponseHeaderFields: fields, for: http.url ?? request.url!).map { cookie in
            var lines = ["\(cookie.name)=\(cookie.value)", "  Domain: \(cookie.domain) · Path: \(cookie.path)"]
            if let expires = cookie.expiresDate { lines.append("  Expires: \(formatter.string(from: expires))") }
            if cookie.isSecure { lines.append("  Secure") }
            if cookie.isHTTPOnly { lines.append("  HttpOnly") }
            return lines.joined(separator: "\n")
        }.joined(separator: "\n\n")
        let binaryPrefix = AppLocalization.string("http.error.binaryResponse", language: language)
        return HTTPResponse(status: http.statusCode,
            headers: http.allHeaderFields.map { "\($0.key): \($0.value)" }.sorted().joined(separator: "\n"),
            body: String(data: data, encoding: .utf8) ?? binaryPrefix + "\n" + data.base64EncodedString(),
            elapsed: Date().timeIntervalSince(start), bytes: data.count, cookies: cookies, url: http.url?.absoluteString ?? "")
    }

    private static func err(_ key: String, _ language: AppLanguage) -> ToolError {
        ToolError(AppLocalization.string(key, language: language))
    }
}

private final class RedirectPolicy: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    let follow: Bool
    let origin: NativeHTTPOrigin
    let initialMethod: String
    private let lock = NSLock()
    private var hops = 0
    init(follow: Bool, origin: NativeHTTPOrigin, initialMethod: String) { self.follow = follow; self.origin = origin; self.initialMethod = initialMethod }
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        lock.lock(); defer { lock.unlock() }
        guard follow, hops < 5, ["GET", "HEAD"].contains(initialMethod),
              let url = request.url, (try? NativeHTTPOrigin(url)) == origin else { completionHandler(nil); return }
        hops += 1; completionHandler(request)
    }
}
/// Runs only on explicit user action. Arguments are never interpolated into a shell command.
public final class NativeCancellationFlag: @unchecked Sendable {
    private let lock = NSLock()
    private var stopped = false
    public init() {}
    public func cancel() { lock.lock(); stopped = true; lock.unlock() }
    public var cancelled: Bool { lock.lock(); defer { lock.unlock() }; return stopped }
}

public enum ProcessRunner {
    /// Never forward the application process's full environment. A private
    /// temporary HOME and fixed system/common runtime PATH are enough for the
    /// tool's built-in commands; user code may explicitly add named variables.
    public static func isolatedEnvironment(directory: URL, explicit: [String:String]) -> [String:String] {
        let baseline = ["PATH":"/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin",
                        "LANG":"en_US.UTF-8", "LC_ALL":"en_US.UTF-8",
                        "HOME":directory.path, "TMPDIR":directory.path]
        return baseline.merging(explicit) { _,value in value }
    }

    public static func runSync(
        executable: String,
        arguments: [String],
        environment: [String: String] = [:],
        timeout: TimeInterval = 20,
        requireSuccess: Bool = false,
        language: AppLanguage = AppLocalization.preferredLanguage()
    ) throws -> String {
        try runSynchronously(executable: executable, arguments: arguments, environment: environment, timeout: timeout, requireSuccess: requireSuccess, cancellation: NativeCancellationFlag(), language: language)
    }

    public static func run(
        executable: String,
        arguments: [String],
        environment: [String: String] = [:],
        timeout: TimeInterval = 20,
        requireSuccess: Bool = false,
        language: AppLanguage = AppLocalization.preferredLanguage()
    ) async throws -> String {
        let cancellation = NativeCancellationFlag()
        return try await withTaskCancellationHandler {
            try await Task.detached(priority: .userInitiated) {
                try runSynchronously(executable: executable, arguments: arguments, environment: environment, timeout: timeout, requireSuccess: requireSuccess, cancellation: cancellation, language: language)
            }.value
        } onCancel: { cancellation.cancel() }
    }

    private static func runSynchronously(
        executable: String,
        arguments: [String],
        environment: [String: String],
        timeout: TimeInterval,
        requireSuccess: Bool,
        cancellation: NativeCancellationFlag,
        language: AppLanguage
    ) throws -> String {
        if cancellation.cancelled { throw CancellationError() }
        guard timeout.isFinite, timeout > 0, timeout <= 120,
              executable.hasPrefix("/"), !executable.contains("\u{0}"),
              arguments.count <= 4096, arguments.allSatisfy({ !$0.contains("\u{0}") }),
              environment.count <= 256, environment.allSatisfy({ !$0.key.isEmpty && !$0.key.contains("=") && !$0.key.contains("\u{0}") && !$0.value.contains("\u{0}") }) else {
            throw ToolError("Invalid process parameters or resource limits.")
        }
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(Product.id + "-process-" + UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        defer { try? FileManager.default.removeItem(at: directory) }
        let file = directory.appendingPathComponent("output")
        FileManager.default.createFile(atPath: file.path, contents: nil, attributes: [.posixPermissions: 0o600])
        let handle = try FileHandle(forWritingTo: file)
        defer { try? handle.close() }
        // URL resource values may cache size during the same run. Check the
        // opened output descriptor directly, including immediately after exit.
        func outputSize()->Int64{
            var info=stat()
            return fstat(handle.fileDescriptor,&info)==0 ? info.st_size : Int64.max
        }
        var attributes: posix_spawnattr_t?
        var actions: posix_spawn_file_actions_t?
        posix_spawnattr_init(&attributes); posix_spawn_file_actions_init(&actions)
        defer { posix_spawnattr_destroy(&attributes); posix_spawn_file_actions_destroy(&actions) }
        posix_spawnattr_setflags(&attributes, Int16(POSIX_SPAWN_SETPGROUP))
        posix_spawnattr_setpgroup(&attributes, 0)
        posix_spawn_file_actions_adddup2(&actions, handle.fileDescriptor, STDOUT_FILENO)
        posix_spawn_file_actions_adddup2(&actions, handle.fileDescriptor, STDERR_FILENO)
        posix_spawn_file_actions_addopen(&actions, STDIN_FILENO, "/dev/null", O_RDONLY, 0)
        if #available(macOS 26, *) { posix_spawn_file_actions_addchdir(&actions, directory.path) }
        else { posix_spawn_file_actions_addchdir_np(&actions, directory.path) }
        var argv = ([executable] + arguments).map { strdup($0) } + [nil]
        let mergedEnvironment = isolatedEnvironment(directory: directory, explicit: environment)
        var envp = mergedEnvironment.map { strdup("\($0.key)=\($0.value)") } + [nil]
        defer { argv.forEach { free($0) }; envp.forEach { free($0) } }
        var pid: pid_t = 0
        if cancellation.cancelled { throw CancellationError() }
        let spawned = posix_spawn(&pid, executable, &actions, &attributes, &argv, &envp)
        guard spawned == 0 else {
            throw ToolError(String(format: AppLocalization.string("process.error.spawnFailed", language: language), String(cString: strerror(spawned))))
        }
        let deadline = ProcessInfo.processInfo.systemUptime + timeout
        var stopReason: String?; var status: Int32 = 0; var wasCancelled = false
        while true {
            let result = waitpid(pid, &status, WNOHANG)
            if result == pid {
                // Terminate any leftover group immediately rather than after
                // reading the output or returning from this call.
                kill(-pid, SIGKILL)
                break
            }
            if result < 0 && errno != EINTR { throw ToolError(AppLocalization.string("process.error.waitFailed", language: language)) }
            if cancellation.cancelled { wasCancelled = true; stopReason = "Cancelled." }
            else if ProcessInfo.processInfo.systemUptime > deadline { stopReason = String(format: AppLocalization.string("process.error.timeout", language: language), timeout) }
            if outputSize() > 2 * 1024 * 1024 {
                stopReason = AppLocalization.string("process.error.outputTooLarge", language: language)
            }
            if stopReason != nil {
                kill(-pid, SIGTERM)
                Thread.sleep(forTimeInterval: 0.1)
                kill(-pid, SIGKILL)
                while waitpid(pid, &status, 0) < 0 && errno == EINTR {}
                break
            }
            Thread.sleep(forTimeInterval: 0.025)
        }
        if wasCancelled || cancellation.cancelled { throw CancellationError() }
        // A fast writer may exit before the periodic polling loop observes
        // the size; never return a silently truncated successful response.
        if outputSize() > 2*1024*1024 {
            throw ToolError(AppLocalization.string("process.error.outputTooLarge",language:language))
        }
        if ProcessInfo.processInfo.systemUptime > deadline && stopReason == nil {
            throw ToolError(String(format:AppLocalization.string("process.error.timeout",language:language),timeout))
        }
        let exitStatus = (status & 0x7f) == 0 ? (status >> 8) & 0xff : 128 + (status & 0x7f)
        let reader = try FileHandle(forReadingFrom: file); defer { try? reader.close() }
        let data = try reader.read(upToCount: 2 * 1024 * 1024) ?? Data()
        let text = String(decoding: data, as: UTF8.self)
        if let stopReason { throw ToolError(stopReason) }
        let footer = String(format: AppLocalization.string("process.error.exitCode", language: language), exitStatus)
        if requireSuccess, exitStatus != 0 { throw ToolError(footer) }
        return text + "\n\n" + footer
    }
}
