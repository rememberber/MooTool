import AppKit
import SwiftUI
import Darwin
import MooToolNextCore

/// Real AppKit actions in an isolated application, with one-shot synthetic
/// loopback fixtures. No real endpoint, credential store or system file used.
@MainActor enum NativeHTTPAcceptance {
    static func run(store: AppStore, window: NSWindow, output: URL) async throws -> [[String: Any]] {
        func check(_ condition: @autoclosure () -> Bool, _ message: String) throws {
            if !condition() { throw ToolError("HTTP native acceptance: " + message) }
        }
        store.selected = "http"
        window.setContentSize(NSSize(width: 1440, height: 850)); window.makeKeyAndOrderFront(nil)
        try await settle(window)
        let draft = store.draft("http")
        if let collection = store.httpRequests.first {
            try NativeJSONAcceptance.press("http.collection." + collection.id.uuidString, in: window)
            try await settle(window)
            try check(draft.option == collection.draft.option, "Native collection selection did not open request")
        }
        let first = try LocalNativeHTTPFixture()
        defer { Darwin.close(first.listener) }
        let server = Task.detached { try first.serve(response: true) }
        var value = DraftRecord(); value.mode = "POST"; value.option = first.url + "/test"
        value.secondary = "Content-Type: application/json\nX-Token: native-http-fixture-request-secret"
        value.input = "{\"sample\":\"native-http-fixture-private-body\"}"
        value.http = HTTPOptions(); value.http?.bodyKind = .json
        draft.apply(value)
        let historyCount = store.history.count
        try await settle(window)
        try NativeJSONAcceptance.press("http.review", in: window); try await settle(window)
        try await wait { NativeJSONAcceptance.acceptanceAnchor("http.confirm", in: window) != nil }
        try check(first.requestsReceived == 0, "Request escaped before confirmation")
        try NativeJSONAcceptance.press("http.confirm", in: window)
        try await wait { !draft.busy && draft.httpResult?.status == 200 }
        let sent = try await server.value
        try check(sent.contains("native-http-fixture-private-body") && sent.contains("native-http-fixture-request-secret"), "Approved frozen request not sent exactly")
        try check(draft.output.contains("native-http-fixture-response-secret"), "Response not rendered")
        try check(store.history.count == historyCount, "HTTP history unexpectedly auto-recorded")
        store.saveNow()
        let persisted = try WorkspaceRepository.encode(store.repository.load())
        for secret in ["native-http-fixture-request-secret", "native-http-fixture-private-body", "native-http-fixture-response-secret"] {
            try check(!String(decoding:persisted,as:UTF8.self).contains(secret), "Raw session data was persisted")
        }

        // Actual cancel action while server holds an open socket.
        let second = try LocalNativeHTTPFixture()
        defer { Darwin.close(second.listener) }
        let stalled = Task.detached { try second.serve(response: false) }
        value.option = second.url + "/stall"; value.mode = "GET"; value.input = ""; value.secondary = ""
        draft.apply(value); try await settle(window)
        try NativeJSONAcceptance.press("http.review", in: window); try await settle(window)
        try await wait { NativeJSONAcceptance.acceptanceAnchor("http.confirm", in: window) != nil }
        try NativeJSONAcceptance.press("http.confirm", in: window)
        try await wait { second.requestsReceived == 1 && NativeJSONAcceptance.acceptanceAnchor("http.cancel", in: window) != nil }
        try NativeJSONAcceptance.press("http.cancel", in: window)
        try await wait { !draft.busy }
        _ = try await stalled.value
        try check(draft.httpResult == nil && draft.status.contains(AppLocalization.string("http.status.cancelled", language: .zhCN)), "Cancel yielded a completed result")

        // Independent old data is not silently destroyed; a saved legacy copy
        // cannot be overwritten by live edits until the explicit forget action.
        var old = store.snapshot(); old.drafts["http"] = value; old.drafts["http"]?.input = "native-legacy-fixture-old-draft"
        store.restore(old); try check(store.hasLegacyHTTPDraft, "Legacy draft not identified")
        store.draft("http").input = "native-new-ephemeral-value"
        try check(store.snapshot().drafts["http"]?.input == "native-legacy-fixture-old-draft", "Legacy draft overwritten")
        store.forgetLegacyHTTPDraft(); try check(!store.hasLegacyHTTPDraft, "Explicit legacy removal did not take effect")
        try check(store.snapshot().drafts["http"]?.input.isEmpty == true, "New ephemeral value persisted")

        var reports: [[String: Any]] = []
        // Only synthetic data, in each actual appearance and window width.
        var layout = DraftRecord(); layout.mode = "POST"; layout.option = "https://example.invalid/api"
        layout.http = HTTPOptions(); layout.http?.params = [HTTPField("page", "1"),HTTPField("locale","zh-CN")]
        layout.output = "{\"source\":\"fixture\",\"ok\":true}"
        layout.httpResult = HTTPResultMetadata(status:200,headers:"Content-Type: application/json",cookies:"",url:layout.option,elapsed:0.126,bytes:layout.output.utf8.count)
        store.draft("http").apply(layout); store.selected="http"
        for code in ["zh-CN","en-US","ja-JP"] {
            nativeDefaults.set(code,forKey:"general.language")
            for theme in ["light","dark"] {
                nativeDefaults.set(theme,forKey:"appearance")
                for width in [1440.0, 940.0, 760.0] {
                    window.setContentSize(NSSize(width:width,height:720))
                    try await settle(window)
                    let name = "http-\(code)-\(theme)-\(Int(width))"
                    guard let frame = window.contentView?.superview ?? window.contentView,
                          let bitmap = frame.bitmapImageRepForCachingDisplay(in:frame.bounds) else { throw ToolError("Cannot capture \(name)") }
                    frame.cacheDisplay(in:frame.bounds,to:bitmap)
                    guard let data = bitmap.representation(using:.png,properties:[:]) else { throw ToolError("Cannot encode \(name)") }
                    try data.write(to:output.appendingPathComponent(name + ".png"))
                    reports.append(["tool":"http","language":code,"appearance":theme,"width":width,"screenshot":name + ".png"])
                }
            }
        }
        nativeDefaults.set("zh-CN",forKey:"general.language")
        nativeDefaults.set("light",forKey:"appearance")
        print("PASS: real HTTP collection/review/confirm/cancel, no pre-confirm send, ephemeral raw data, legacy draft retention/explicit forget and \(reports.count) layouts")
        return reports
    }
    private static func settle(_ window: NSWindow) async throws {
        window.contentView?.layoutSubtreeIfNeeded(); window.displayIfNeeded()
        try await Task.sleep(for:.milliseconds(500)); window.contentView?.layoutSubtreeIfNeeded()
    }
    private static func wait(_ condition: () -> Bool) async throws {
        for _ in 0..<100 { if condition() { return }; try await Task.sleep(for:.milliseconds(100)) }
        throw ToolError("Timed out awaiting actual HTTP UI state")
    }
}

private final class LocalNativeHTTPFixture: @unchecked Sendable {
    let listener: Int32
    let url: String
    private let lock = NSLock()
    private var received = 0
    var requestsReceived: Int { lock.lock(); defer { lock.unlock() }; return received }
    init() throws {
        let socketFD = socket(AF_INET, SOCK_STREAM, 0)
        guard socketFD >= 0 else { throw ToolError("Cannot create synthetic fixture") }
        var address = sockaddr_in(); address.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        address.sin_family = sa_family_t(AF_INET); address.sin_addr.s_addr = inet_addr("127.0.0.1")
        let bound = withUnsafePointer(to:&address) { pointer in pointer.withMemoryRebound(to:sockaddr.self,capacity:1) { Darwin.bind(socketFD,$0,socklen_t(MemoryLayout<sockaddr_in>.size)) } }
        guard bound == 0, listen(socketFD,2) == 0 else { Darwin.close(socketFD); throw ToolError("Cannot bind local fixture") }
        var size = socklen_t(MemoryLayout<sockaddr_in>.size)
        _ = withUnsafeMutablePointer(to:&address) { p in p.withMemoryRebound(to:sockaddr.self,capacity:1) { getsockname(socketFD,$0,&size) } }
        listener = socketFD; url = "http://127.0.0.1:\(UInt16(bigEndian:address.sin_port))"
    }
    func serve(response: Bool) throws -> String {
        var pfd = pollfd(fd:listener,events:Int16(POLLIN),revents:0)
        guard poll(&pfd,1,12_000)>0 else { throw ToolError("Timed out waiting for synthetic confirmation") }
        let client=accept(listener,nil,nil); guard client>=0 else { throw ToolError("Synthetic accept failed") }
        defer { Darwin.close(client) }
        lock.lock(); received += 1; lock.unlock()
        var timeout=timeval(tv_sec:3,tv_usec:0), noSignal:Int32=1
        setsockopt(client,SOL_SOCKET,SO_RCVTIMEO,&timeout,socklen_t(MemoryLayout<timeval>.size))
        setsockopt(client,SOL_SOCKET,SO_NOSIGPIPE,&noSignal,socklen_t(MemoryLayout<Int32>.size))
        var data=Data(), buffer=[UInt8](repeating:0,count:4096)
        while data.count < 64*1024 {
            let n=read(client,&buffer,buffer.count); guard n>0 else { throw ToolError("Synthetic read failed") }
            data.append(contentsOf:buffer.prefix(n))
            if let boundary=data.range(of:Data("\r\n\r\n".utf8)) {
                let headers=String(decoding:data[..<boundary.lowerBound],as:UTF8.self)
                let length=headers.components(separatedBy:"\r\n").first { $0.lowercased().hasPrefix("content-length:") }.flatMap { Int($0.dropFirst(15).trimmingCharacters(in:.whitespaces)) } ?? 0
                if data.count - boundary.upperBound >= length { break }
            }
        }
        if response {
            let body=Data("{\"fixture\":\"native-http-fixture-response-secret\"}".utf8)
            let bytes=Data("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: \(body.count)\r\nConnection: close\r\n\r\n".utf8)+body
            try bytes.withUnsafeBytes { raw in
                var sent=0
                while sent<raw.count { let n=write(client,raw.baseAddress!.advanced(by:sent),raw.count-sent); guard n>0 else { throw ToolError("Synthetic write failed") }; sent+=n }
            }
        } else { Thread.sleep(forTimeInterval:2) }
        return String(decoding:data,as:UTF8.self)
    }
}
