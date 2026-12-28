import SwiftUI
import MooToolNextCore

/// Exercises the actions moved from content rows into the actual window toolbar.
@MainActor enum NativeChromeAcceptance {
    static func run(store: AppStore, window: NSWindow, output: URL) async throws -> [[String: Any]] {
        func check(_ condition: @autoclosure () -> Bool, _ message: String) throws {
            if !condition() { throw ToolError("原生窗口验收：" + message) }
        }
        store.suspendVaultDiskRefresh()
        defer { store.resumeVaultDiskRefresh() }
        store.selected = "json"
        let document = try store.createVaultDocument("json", name: "原生工具栏.json", parent: nil, content: "{\"name\":\"MooTool\",\"value\":1}")
        var options = JSONOptions(); options.inspectorOpen = true; store.draft("json").json = options
        window.setContentSize(NSSize(width: 1440, height: 850))
        try await settle(window)
        try check(window.toolbar?.isVisible == true, "系统工具栏未显示")
        try NativeJSONAcceptance.press("json.format", in: window)
        for _ in 0..<60 {
            try await Task.sleep(for: .milliseconds(100))
            if !store.draft("json").busy && store.draft("json").input.contains("\n") { break }
        }
        try check(store.draft("json").input.contains("\n"), "窗口工具栏的格式化按钮未执行")
        try check(store.draft("json").documentID == document, "工具栏操作丢失当前文档")
        try NativeJSONAcceptance.press("json.find", in: window); try await settle(window)
        try check(store.draft("json").json?.findOpen == true, "窗口工具栏未打开查找栏")
        try NativeJSONAcceptance.press("json.find", in: window); try await settle(window)
        try check(store.draft("json").json?.findOpen == false, "窗口工具栏未关闭查找栏")

        // The two saved slots already mean library width and inspector width in imported workspaces.
        store.setPaneWidth(toolID: "json", index: 0, value: 205, slots: 2)
        store.setPaneWidth(toolID: "json", index: 1, value: 275, slots: 2)
        try await settle(window)
        let nativeSplit:()->NSSplitView?={
            NativeJSONAcceptance.allViews(window).compactMap{$0 as? NSSplitView}.first{$0.identifier?.rawValue=="system.split.json.1"}
        }
        guard let first=nativeSplit(),let left=first.subviews.first else {throw ToolError("实际系统 NSSplitView 检查器未渲染")}
        let initial=left.convert(left.bounds,to:window.contentView).maxX
        store.setPaneWidth(toolID:"json",index:1,value:315,slots:2)
        try await settle(window)
        guard let resized=nativeSplit(),let resizedLeft=resized.subviews.first else {throw ToolError("系统检查器在调整后丢失")}
        let position=resizedLeft.convert(resizedLeft.bounds,to:window.contentView).maxX
        try check(abs(initial-position-40)<2,"系统检查器未独立应用保存宽度")
        try check(store.layoutPaneSizes["json"]?.first == 205, "检查器宽度覆盖了目录宽度")

        // Deliver a normal mouse drag through the AppKit window. In addition
        // to model-to-view changes, verify that the actual native divider
        // updates its persisted inspector slot and leaves the library alone.
        let dividerPoint = resized.convert(NSPoint(x: resizedLeft.frame.maxX + resized.dividerThickness / 2, y: resized.bounds.midY), to: nil)
        let destination = NSPoint(x: dividerPoint.x + 26, y: dividerPoint.y)
        let time = ProcessInfo.processInfo.systemUptime
        func mouse(_ type: NSEvent.EventType, at point: NSPoint, offset: TimeInterval) throws -> NSEvent {
            guard let event = NSEvent.mouseEvent(with: type, location: point, modifierFlags: [], timestamp: time + offset,
                windowNumber: window.windowNumber, context: nil, eventNumber: 1, clickCount: 1, pressure: type == .leftMouseUp ? 0 : 1)
            else { throw ToolError("无法创建系统分栏拖拽事件") }
            return event
        }
        window.makeKeyAndOrderFront(nil)
        NSApp.postEvent(try mouse(.leftMouseUp, at: destination, offset: 0.03), atStart: true)
        NSApp.postEvent(try mouse(.leftMouseDragged, at: destination, offset: 0.02), atStart: true)
        window.sendEvent(try mouse(.leftMouseDown, at: dividerPoint, offset: 0))
        try await settle(window)
        guard let dragWidth = store.layoutPaneSizes["json"]?.dropFirst().first,
              let draggedSplit = nativeSplit(), let draggedLeft = draggedSplit.subviews.first else {
            throw ToolError("真实分栏拖拽后未保持检查器身份")
        }
        try check(abs(dragWidth - 289) < 4, "拖拽未持久化实际检查器宽度：\(dragWidth)")
        try check(abs(draggedLeft.convert(draggedLeft.bounds, to: window.contentView).maxX - position - 26) < 4, "实际系统分栏拖拽位置错误")
        try check(store.layoutPaneSizes["json"]?.first == 205, "拖拽覆盖了目录宽度")
        store.saveNow()

        guard let search = NativeJSONAcceptance.allViews(window).compactMap({ $0 as? NSSearchField }).first(where: {
            $0.placeholderString == AppLocalization.string("vault.search.json", language: .zhCN)
        }) else { throw ToolError("未使用原生文档搜索控件") }
        search.stringValue = "原生工具栏"
        NotificationCenter.default.post(name: NSControl.textDidChangeNotification, object: search)
        try await settle(window)
        try check(store.vaultPreference("json").query == "原生工具栏", "原生搜索字段未同步过滤条件")
        search.stringValue = ""
        NotificationCenter.default.post(name: NSControl.textDidChangeNotification, object: search)
        try await settle(window)
        try check(store.vaultPreference("json").query.isEmpty, "原生搜索字段未清空过滤条件")

        var reports: [[String: Any]] = []
        for scheme in [ColorScheme.light, .dark] {
            nativeDefaults.set(scheme == .light ? "light" : "dark", forKey: "appearance")
            for width in [1200.0, 940.0] {
                for tool in ["json", "quickNote"] {
                    store.selected = tool
                    window.setContentSize(NSSize(width: width, height: 740)); try await settle(window)
                    if tool == "quickNote" {
                        try NativeJSONAcceptance.press("note.find", in: window); try await settle(window)
                        try check(store.draft("quickNote").noteWorkspace?.findOpen == true, "随手记工具栏未打开查找")
                        try NativeJSONAcceptance.press("note.find", in: window); try await settle(window)
                        try check(store.draft("quickNote").noteWorkspace?.findOpen == false, "随手记工具栏未关闭查找")
                    }
                    let name = "chrome-\(tool)-\(scheme == .light ? "light" : "dark")-\(Int(width))"
                    try capture(window, to: output.appendingPathComponent(name + ".png"))
                    reports.append(["tool": tool, "width": width, "appearance": scheme == .light ? "light" : "dark", "screenshot": name + ".png"])
                }
            }
        }
        for scheme in [ColorScheme.light, .dark] {
            let settings = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 820, height: 580), styleMask: [.titled, .closable, .resizable], backing: .buffered, defer: false)
            settings.isReleasedWhenClosed = false
            settings.contentView = NSHostingView(rootView: SettingsView().environment(store).environment(\.appLanguage, .zhCN).preferredColorScheme(scheme))
            settings.center(); settings.makeKeyAndOrderFront(nil)
            for width in [820.0, 680.0] {
                settings.setContentSize(NSSize(width: width, height: 580)); try await settle(settings)
                let name = "chrome-settings-\(scheme == .light ? "light" : "dark")-\(Int(width))"
                try capture(settings, to: output.appendingPathComponent(name + ".png"))
                reports.append(["tool": "settings", "width": width, "appearance": scheme == .light ? "light" : "dark", "screenshot": name + ".png"])
            }
            settings.close()
        }
        window.makeKeyAndOrderFront(nil)
        return reports
    }
    private static func settle(_ window: NSWindow) async throws {
        window.contentView?.layoutSubtreeIfNeeded(); window.displayIfNeeded()
        try await Task.sleep(for: .milliseconds(500)); window.contentView?.layoutSubtreeIfNeeded()
    }
    private static func capture(_ window: NSWindow, to url: URL) throws {
        guard let root = window.contentView?.superview ?? window.contentView,
              let bitmap = root.bitmapImageRepForCachingDisplay(in: root.bounds) else { throw ToolError("无法捕获窗口布局") }
        root.cacheDisplay(in: root.bounds, to: bitmap)
        guard let data = bitmap.representation(using: .png, properties: [:]) else { throw ToolError("无法编码窗口布局") }
        try data.write(to: url)
    }
}
