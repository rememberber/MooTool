import AppKit
import SwiftUI
import MooToolNextCore

@MainActor enum NativeDiagnosticsAcceptance {
    static func run(store:AppStore,window:NSWindow,output:URL) async throws -> [[String:Any]] {
        func check(_ result:@autoclosure ()->Bool,_ context:String)throws{if !result(){throw ToolError("Diagnostics native acceptance: "+context)}}
        window.setContentSize(NSSize(width:1440,height:800));window.makeKeyAndOrderFront(nil)
        let fixture="127.0.0.1 localhost\n192.0.2.12 synthetic-host-fixture.invalid\n"
        let url=store.repository.directory.appendingPathComponent("hosts-fixture")
        try Data(fixture.utf8).write(to:url,options:.withoutOverwriting)
        let host=store.draft("host")
        store.selected="host";try await settle(window)
        try check(host.input.isEmpty,"Hosts read without explicit action")
        try NativeJSONAcceptance.press("host.new",in:window);try await settle(window)
        let original=host.input
        try check(store.hostProfiles.count==1,"New native Hosts profile action failed")
        try NativeJSONAcceptance.press("host.review",in:window);try await settle(window)
        try await wait {NativeJSONAcceptance.acceptanceAnchor("host.closePreview",in:window) != nil}
        let display=NativeJSONAcceptance.allViews(window).compactMap{$0 as? NSTextView}.contains{$0.string.contains("synthetic-host-fixture.invalid")}
        try check(display,"Read-only synthetic system preview unavailable")
        try check(host.input==original,"Read-only review changed draft")
        try NativeJSONAcceptance.press("host.closePreview",in:window);try await settle(window)
        let unchanged=try String(contentsOf:url,encoding:.utf8)
        try check(unchanged==fixture,"Read-only fixture changed")
        host.input="127.0.0.1 localhost\n192.0.2.2 demo.invalid\n"
        try NativeJSONAcceptance.press("host.save",in:window);try await settle(window)
        try check(store.hostProfiles.first?.content==host.input,"Native Hosts profile save failed")

        store.selected="net";try await settle(window)
        try NativeJSONAcceptance.press("net.ipv4ToLong",in:window);try await settle(window)
        let numeric=NativeJSONAcceptance.allViews(window).compactMap{$0 as? NSTextField}.contains{$0.stringValue=="3221225985"}
        try check(numeric,"IPv4 conversion result not observable")
        // Only trigger the review, never the actual network action.
        try NativeJSONAcceptance.press("net.ping",in:window);try await settle(window)
        try check(!store.draft("net").busy && store.draft("net").output.isEmpty,"Network operation started without explicit confirmation")
        escape(window);try await settle(window)

        store.selected="hardware";try await settle(window)
        try check(store.draft("hardware").output.isEmpty && !store.draft("hardware").busy,"Hardware auto-read on entry")
        store.selected="translation";store.draft("translation").input="native-synthetic-translation-only";try await settle(window)
        try NativeJSONAcceptance.press("translation.review",in:window);try await settle(window)
        try check(!store.draft("translation").busy && store.draft("translation").output.isEmpty,"Translation began before confirmation")
        escape(window);try await settle(window)
        store.saveNow()
        let persisted=String(decoding:try WorkspaceRepository.encode(store.repository.load()),as:UTF8.self)
        try check(!persisted.contains("synthetic-host-fixture.invalid") && !persisted.contains("native-synthetic-translation-only"),"Private preview/translation leaked into workspace")

        // The remaining visual variants render only deliberately synthetic
        // content. No system read, DNS, ping, scan, or OS translation occurs.
        store.draft("net").output="127.0.0.1 · Open TCP ports: 1 / 1\n8080/tcp open\nSynthetic fixture"
        store.draft("hardware").output="macOS · synthetic specimen\nCPU 10 cores\nMemory 32 GB\nDisk 120 GB free\nNo identifying fields"
        store.draft("translation").mode="ja"
        store.draft("translation").output="ローカル合成サンプル"
        var reports:[[String:Any]]=[]
        for code in ["zh-CN","en-US","ja-JP"] {
            nativeDefaults.set(code,forKey:"general.language")
            for theme in ["light","dark"] {
                nativeDefaults.set(theme,forKey:"appearance")
                for width in [1200.0,760.0] {
                    for tool in ["host","net","hardware","translation"] {
                        store.selected=tool
                        window.setContentSize(NSSize(width:width,height:720));try await settle(window,delay:350)
                        let name="diagnostic-\(tool)-\(code)-\(theme)-\(Int(width))"
                        guard let frame=window.contentView?.superview ?? window.contentView,
                              let bitmap=frame.bitmapImageRepForCachingDisplay(in:frame.bounds) else{throw ToolError("Cannot capture "+name)}
                        frame.cacheDisplay(in:frame.bounds,to:bitmap)
                        guard let data=bitmap.representation(using:.png,properties:[:]) else{throw ToolError("Cannot encode "+name)}
                        try data.write(to:output.appendingPathComponent(name+".png"))
                        reports.append(["tool":tool,"language":code,"appearance":theme,"width":width,"screenshot":name+".png"])
                    }
                }
            }
        }
        nativeDefaults.set("zh-CN",forKey:"general.language");nativeDefaults.set("light",forKey:"appearance")
        print("PASS: actual native Hosts profile/read-only fixture, local conversion, network/translation confirmation without external requests, hardware no auto-read, private-session storage and \(reports.count) layouts")
        return reports
    }
    private static func escape(_ window:NSWindow) {
        if let event=NSEvent.keyEvent(with:.keyDown,location:.zero,modifierFlags:[],timestamp:ProcessInfo.processInfo.systemUptime,windowNumber:window.windowNumber,context:nil,characters:"\u{1b}",charactersIgnoringModifiers:"\u{1b}",isARepeat:false,keyCode:53){NSApp.sendEvent(event)}
    }
    private static func settle(_ window:NSWindow,delay:Int=500) async throws {window.contentView?.layoutSubtreeIfNeeded();window.displayIfNeeded();try await Task.sleep(for:.milliseconds(delay));window.contentView?.layoutSubtreeIfNeeded()}
    private static func wait(_ test:()->Bool) async throws {for _ in 0..<80{if test(){return};try await Task.sleep(for:.milliseconds(100))};throw ToolError("Timed out awaiting diagnostic UI")}
}
