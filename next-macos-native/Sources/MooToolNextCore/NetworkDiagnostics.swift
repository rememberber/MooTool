import Foundation
import Darwin

public enum NetworkDiagnostics {
    private static let maxCustomPorts = 4096
    private static let commonPorts: [Int: String] = [
        20: "ftp-data", 21: "ftp", 22: "ssh", 23: "telnet", 25: "smtp", 53: "dns",
        67: "dhcp", 68: "dhcp", 69: "tftp", 80: "http", 110: "pop3", 123: "ntp",
        135: "msrpc", 139: "netbios", 143: "imap", 161: "snmp", 389: "ldap", 443: "https",
        445: "smb", 465: "smtps", 587: "smtp-submission", 631: "ipp", 636: "ldaps",
        873: "rsync", 993: "imaps", 995: "pop3s", 1080: "socks", 1433: "mssql",
        1521: "oracle", 2049: "nfs", 2181: "zookeeper", 2375: "docker", 3000: "http-alt",
        3306: "mysql", 3389: "rdp", 5432: "postgresql", 5601: "kibana", 5672: "amqp",
        5900: "vnc", 6379: "redis", 8080: "http-alt", 8081: "http-alt", 8443: "https-alt",
        8888: "http-alt", 9092: "kafka", 9200: "elasticsearch", 9300: "elasticsearch",
        11211: "memcached", 27017: "mongodb"
    ]

    public static func ipv4ToLong(_ value: String, language: AppLanguage = AppLocalization.preferredLanguage()) throws -> UInt32 {
        func err(_ key: String) -> ToolError { ToolError(AppLocalization.string(key, language: language)) }
        let parts = value.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 4, parts.allSatisfy({ $0.range(of: #"^[0-9]{1,3}$"#, options: .regularExpression) != nil }) else {
            throw err("net.error.ipv4Invalid")
        }
        var result: UInt32 = 0
        for part in parts {
            guard let octet = Int(part), octet <= 255 else { throw err("net.error.ipv4Invalid") }
            result = (result << 8) + UInt32(octet)
        }
        return result
    }

    public static func longToIPv4(_ value: String, language: AppLanguage = AppLocalization.preferredLanguage()) throws -> String {
        guard let number = UInt32(value.trimmingCharacters(in: .whitespacesAndNewlines)), number <= 0xffff_ffff else {
            throw ToolError(AppLocalization.string("net.error.ipv4NumberInvalid", language: language))
        }
        return [24, 16, 8, 0].map { shift in String((number >> UInt32(shift)) & 0xff) }.joined(separator: ".")
    }

    public static func parseIPv4Range(_ value: String, language: AppLanguage = AppLocalization.preferredLanguage()) throws -> [String] {
        func err(_ key: String) -> ToolError { ToolError(AppLocalization.string(key, language: language)) }
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        let regex = try NSRegularExpression(pattern: #"^([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})\.?$"#)
        let range = NSRange(trimmed.startIndex..., in: trimmed)
        guard let match = regex.firstMatch(in: trimmed, range: range), match.numberOfRanges == 4 else {
            throw err("net.error.ipv4RangeFormat")
        }
        let octets = (1...3).map { index -> Int in
            let r = match.range(at: index)
            return Int(trimmed[Range(r, in: trimmed)!])!
        }
        guard octets.allSatisfy({ $0 <= 255 }) else { throw err("net.error.ipv4RangeInvalid") }
        let prefix = octets.map(String.init).joined(separator: ".")
        return (1...254).map { "\(prefix).\($0)" }
    }

    public static func parsePortSpec(_ value: String, language: AppLanguage = AppLocalization.preferredLanguage()) throws -> [Int] {
        func err(_ key: String) -> ToolError { ToolError(AppLocalization.string(key, language: language)) }
        let input = value.trimmingCharacters(in: .whitespacesAndNewlines)
        if input.isEmpty { return commonPorts.keys.sorted() }
        var ports = Set<Int>()
        for token in input.split(separator: ",") {
            let piece = token.trimmingCharacters(in: .whitespaces)
            if piece.contains("-") {
                let bounds = piece.split(separator: "-", maxSplits: 1).map { $0.trimmingCharacters(in: .whitespaces) }
                guard bounds.count == 2 else { throw err("net.error.portRangeInvalid") }
                let start = try validPort(bounds[0], language: language), end = try validPort(bounds[1], language: language)
                guard start <= end, end - start + 1 <= maxCustomPorts else { throw err("net.error.portRangeTooLarge") }
                for port in start...end { ports.insert(port) }
            } else {
                ports.insert(try validPort(piece, language: language))
            }
            guard ports.count <= maxCustomPorts else {
                throw ToolError(String(format: AppLocalization.string("net.error.portCountExceeded", language: language), maxCustomPorts))
            }
        }
        return ports.sorted()
    }

    public static func resolveHost(_ host: String, language: AppLanguage = AppLocalization.preferredLanguage()) throws -> String {
        let trimmed = host.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.range(of: #"^[A-Za-z0-9.:_-]+$"#, options: .regularExpression) != nil else {
            throw ToolError(AppLocalization.string("net.error.hostnameInvalid", language: language))
        }
        var hints = addrinfo(ai_flags: AI_ADDRCONFIG, ai_family: AF_UNSPEC, ai_socktype: SOCK_STREAM, ai_protocol: IPPROTO_TCP, ai_addrlen: 0, ai_canonname: nil, ai_addr: nil, ai_next: nil)
        var result: UnsafeMutablePointer<addrinfo>?
        let code = getaddrinfo(trimmed, nil, &hints, &result)
        guard code == 0, let result else {
            throw ToolError(String(format: AppLocalization.string("net.error.resolveFailed", language: language), String(cString: gai_strerror(code))))
        }
        defer { freeaddrinfo(result) }
        var lines: [String] = []
        var pointer: UnsafeMutablePointer<addrinfo>? = result
        while let node = pointer {
            var hostBuffer = [CChar](repeating: 0, count: Int(NI_MAXHOST))
            if getnameinfo(node.pointee.ai_addr, node.pointee.ai_addrlen, &hostBuffer, socklen_t(hostBuffer.count), nil, 0, NI_NUMERICHOST) == 0 {
                let address = String(cString: hostBuffer)
                let family = node.pointee.ai_family == AF_INET6 ? "IPv6" : "IPv4"
                lines.append("\(address)\t\(family)")
            }
            pointer = node.pointee.ai_next
        }
        guard !lines.isEmpty else { throw ToolError(AppLocalization.string("net.error.noAddresses", language: language)) }
        return lines.joined(separator: "\n")
    }

    public static func localAddresses(language: AppLanguage = AppLocalization.preferredLanguage()) -> String {
        var ifaddr: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&ifaddr) == 0, let first = ifaddr else {
            return AppLocalization.string("net.error.interfacesUnreadable", language: language)
        }
        defer { freeifaddrs(ifaddr) }
        var ipv4: [String] = [], ipv6: [String] = []
        var pointer: UnsafeMutablePointer<ifaddrs>? = first
        while let interface = pointer {
            let flags = UInt32(interface.pointee.ifa_flags)
            guard (flags & UInt32(IFF_UP)) != 0, (flags & UInt32(IFF_LOOPBACK)) == 0 else { pointer = interface.pointee.ifa_next; continue }
            guard let addr = interface.pointee.ifa_addr else { pointer = interface.pointee.ifa_next; continue }
            var host = [CChar](repeating: 0, count: Int(NI_MAXHOST))
            if getnameinfo(addr, socklen_t(addr.pointee.sa_len), &host, socklen_t(host.count), nil, 0, NI_NUMERICHOST) == 0 {
                let name = String(cString: interface.pointee.ifa_name)
                let value = String(cString: host)
                if addr.pointee.sa_family == UInt8(AF_INET) { ipv4.append("\(name)\t\(value)") }
                if addr.pointee.sa_family == UInt8(AF_INET6) { ipv6.append("\(name)\t\(value)") }
            }
            pointer = interface.pointee.ifa_next
        }
        return ["IPv4", ipv4.isEmpty ? "（无）" : ipv4.joined(separator: "\n"), "", "IPv6", ipv6.isEmpty ? "（无）" : ipv6.joined(separator: "\n")].joined(separator: "\n")
    }

    /// Narrow argument grammar for commands. Reject option injection and
    /// ambiguous host names before constructing a process argument vector.
    public static func checkedTarget(_ text: String, language: AppLanguage = AppLocalization.preferredLanguage()) throws -> String {
        let value = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !value.isEmpty, value.utf8.count <= 253, !value.hasPrefix("-"),
              value.range(of: #"^[A-Za-z0-9.:_-]+$"#, options: .regularExpression) != nil else {
            throw ToolError(AppLocalization.string("net.error.hostInvalid", language: language))
        }
        return value
    }
    /// Active scanning is restricted to numeric private/link-local/loopback
    /// IPv4 ranges; a hostname cannot change via DNS between review and probe.
    public static func privateIPv4Target(_ input: String, language: AppLanguage = AppLocalization.preferredLanguage()) throws -> String {
        let target = input.trimmingCharacters(in: .whitespacesAndNewlines)
        let literal = target.lowercased() == "localhost" ? "127.0.0.1" : target
        let value = try ipv4ToLong(literal, language: language)
        let canonical = try longToIPv4(String(value), language: language)
        guard value & 0xff000000 == 0x0a000000 || value & 0xfff00000 == 0xac100000 ||
              value & 0xffff0000 == 0xc0a80000 || value & 0xffff0000 == 0xa9fe0000 ||
              value & 0xff000000 == 0x7f000000 else {
            throw ToolError("Active scanning is limited to private or loopback IPv4 addresses on networks you are authorized to inspect.")
        }
        return canonical
    }
    public static func scanPorts(
        host: String,
        portSpec: String,
        timeoutMs: Int = 500,
        language: AppLanguage = AppLocalization.preferredLanguage()
    ) async throws -> String {
        try Task.checkCancellation()
        let target = try privateIPv4Target(host, language: language)
        let ports = try parsePortSpec(portSpec, language: language)
        let timeout = max(100, min(timeoutMs, 2_000))
        var open: [(Int, String?)] = []
        try await withThrowingTaskGroup(of: (Int, Bool).self) { group in
            var remaining = ports.makeIterator()
            for _ in 0..<min(8, ports.count) {
                if let port = remaining.next() { group.addTask { (port, try await probeTCP(host:target,port:port,timeoutMs:timeout)) } }
            }
            while let result = try await group.next() {
                try Task.checkCancellation()
                if result.1 { open.append((result.0, commonPorts[result.0])) }
                if let port = remaining.next() { group.addTask { (port, try await probeTCP(host:target,port:port,timeoutMs:timeout)) } }
            }
        }
        try Task.checkCancellation()
        open.sort { $0.0 < $1.0 }
        let lines = open.map { entry in "\(entry.0)/tcp open" + (entry.1.map { " " + $0 } ?? "") }
        let heading = language == .zhCN ? "开放 TCP 端口" : language == .jaJP ? "開いている TCP ポート" : "Open TCP ports"
        return ([target + " · " + heading + ": \(open.count) / \(ports.count)", ""] + lines).joined(separator:"\n")
    }
    public static func scanIPv4Range(_ range: String, language: AppLanguage = AppLocalization.preferredLanguage()) async throws -> String {
        try Task.checkCancellation()
        let addresses = try parseIPv4Range(range, language: language).map { try privateIPv4Target($0, language: language) }
        var reachable: [String] = []
        try await withThrowingTaskGroup(of: (String, Bool).self) { group in
            var remaining = addresses.makeIterator()
            for _ in 0..<min(8, addresses.count) {
                if let address = remaining.next() { group.addTask { (address, try await pingOnce(address)) } }
            }
            while let result = try await group.next() {
                try Task.checkCancellation()
                if result.1 { reachable.append(result.0) }
                if let address = remaining.next() { group.addTask { (address, try await pingOnce(address)) } }
            }
        }
        try Task.checkCancellation()
        reachable.sort()
        let heading = language == .zhCN ? "可达主机" : language == .jaJP ? "到達可能なホスト" : "Reachable hosts"
        return ([heading + ": \(reachable.count) / \(addresses.count)", ""] + reachable).joined(separator:"\n")
    }

    private static func validPort(_ text: String, language: AppLanguage) throws -> Int {
        guard text.range(of: #"^\d{1,5}$"#, options: .regularExpression) != nil, let port = Int(text), (1...65535).contains(port) else {
            throw ToolError(String(format: AppLocalization.string("net.error.portInvalid", language: language), text))
        }
        return port
    }

    private static func probeTCP(host: String, port: Int, timeoutMs: Int) async throws -> Bool {
        let flag = NativeCancellationFlag()
        return try await withTaskCancellationHandler {
            try await Task.detached {
                if flag.cancelled { throw CancellationError() }
                let descriptor = Darwin.socket(AF_INET, SOCK_STREAM, 0)
                guard descriptor >= 0 else { return false }
                defer { close(descriptor) }
                let flags = fcntl(descriptor, F_GETFL)
                guard flags >= 0, fcntl(descriptor, F_SETFL, flags | O_NONBLOCK) == 0 else { return false }
                var address = sockaddr_in()
                address.sin_len = UInt8(MemoryLayout<sockaddr_in>.size); address.sin_family = sa_family_t(AF_INET)
                address.sin_port = UInt16(port).bigEndian
                guard host.withCString({ inet_pton(AF_INET, $0, &address.sin_addr) }) == 1 else { return false }
                let result = withUnsafePointer(to:&address) { pointer in
                    pointer.withMemoryRebound(to:sockaddr.self,capacity:1) { connect(descriptor,$0,socklen_t(MemoryLayout<sockaddr_in>.size)) }
                }
                if result == 0 { return true }
                guard errno == EINPROGRESS else { return false }
                let deadline = ProcessInfo.processInfo.systemUptime + Double(timeoutMs)/1000
                while ProcessInfo.processInfo.systemUptime < deadline {
                    if flag.cancelled { throw CancellationError() }
                    var fd = pollfd(fd:descriptor,events:Int16(POLLOUT),revents:0)
                    let ready = poll(&fd,1,25)
                    if ready < 0 && errno != EINTR { return false }
                    if ready > 0 {
                        var error:Int32=0; var length=socklen_t(MemoryLayout<Int32>.size)
                        return getsockopt(descriptor,SOL_SOCKET,SO_ERROR,&error,&length)==0 && error==0
                    }
                }
                return false
            }.value
        } onCancel: { flag.cancel() }
    }

    private static func pingOnce(_ host: String) async throws -> Bool {
        do {
            _ = try await ProcessRunner.run(executable: "/sbin/ping", arguments: ["-c", "1", "-W", "800", host], timeout: 2, requireSuccess: true)
            return true
        } catch is CancellationError { throw CancellationError() }
        catch { return false }
    }

}
