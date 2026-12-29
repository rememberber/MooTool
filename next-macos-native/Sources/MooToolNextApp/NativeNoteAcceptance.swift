import SwiftUI
import MooToolNextCore

@MainActor enum NativeNoteAcceptance {
    static func run(store: AppStore, window: NSWindow) async throws {
        let original = store.snapshot()
        store.suspendVaultDiskRefresh()
        defer { store.restore(original); store.resumeVaultDiskRefresh() }
        func check(_ condition: @autoclosure () throws -> Bool, _ message: String) throws { if try !condition() { throw ToolError("随手记原生验收：" + message) } }
        let source = "keep alpha\nbeta\nalpha"
        let a = try store.createVaultDocument("quickNote", name: "样式验收.md", parent: nil, content: source)
        store.saveNow()
        store.selected = "quickNote"; store.updateVaultPreference("quickNote") { $0.noteViewMode = .editor }
        var options = QuickNoteOptions(); options.fontName = "Menlo"; options.fontSize = 18; options.lineSpacing = 1.4; options.lineWrap = false; options.color = .blue
        store.draft("quickNote").noteOptions = options
        var workspace = QuickNoteWorkspaceOptions(); workspace.quickReplaceOpen = true; store.draft("quickNote").noteWorkspace = workspace
        window.setContentSize(NSSize(width: 1440, height: 850)); window.makeKeyAndOrderFront(nil); try await settle(window)
        let editor = try await inputEditor(window, document: a)
        try check(editor.font?.pointSize == 18 && editor.isHorizontallyResizable, "文档字号或换行没有应用到原生编辑器")
        try check(abs((editor.defaultParagraphStyle?.minimumLineHeight ?? 0) - 18 * 1.65 * 1.4) < 0.1, "行距没有应用")
        try check(store.documents.first { $0.id == a }?.noteOptions == options, "仅修改文档设置没有自动保存")
        window.makeFirstResponder(editor); editor.setSelectedRange(NSRange(location: 5, length: 5))
        try await settle(window)
        try NativeJSONAcceptance.press("note.uppercase", in: window); try await finish(store, window)
        try check(store.draft("quickNote").input == "keep ALPHA\nbeta\nalpha", "快速替换没有仅处理选区")
        try check(store.documents.first { $0.id == a }?.content == store.draft("quickNote").input, "快速替换没有自动保存")
        editor.undoManager?.undo(); try await settle(window)
        try check(store.draft("quickNote").input == source, "选区快速替换无法撤销")
        editor.setSelectedRange(NSRange(location: 0, length: 0))
        try await settle(window)
        try NativeJSONAcceptance.press("note.uppercase", in: window); try await finish(store, window)
        try check(store.draft("quickNote").input == source.uppercased(), "无选区时未处理全文")
        editor.undoManager?.undo(); try await settle(window)
        workspace.findOpen = true; workspace.findQuery = "alpha"; workspace.replacement = "native"; store.draft("quickNote").noteWorkspace = workspace
        try await settle(window); try await waitForFind(window, count: 2)
        try check(editor.layoutManager?.temporaryAttribute(.backgroundColor, atCharacterIndex: 5, effectiveRange: nil) != nil, "查找结果没有高亮")
        try NativeJSONAcceptance.press("note.replaceAll", in: window); try await finish(store, window)
        try check(store.draft("quickNote").input == "keep native\nbeta\nnative", "查找全部替换未执行")
        editor.undoManager?.undo(); try await settle(window)
        try check(store.draft("quickNote").input == source, "全部替换不可撤销")
        editor.setSelectedRange(NSRange(location: 0, length: 0))
        try NativeJSONAcceptance.press("note.bullet", in: window); try await finish(store, window)
        try check(store.draft("quickNote").input == "- " + source, "列表操作没有处理当前行")
        store.updateVaultPreference("quickNote") { $0.noteViewMode = .preview }; try await settle(window)
        store.updateVaultPreference("quickNote") { $0.noteViewMode = .editor }; try await settle(window)
        let editorAfterPreview = try await inputEditor(window, document: a)
        try check(editorAfterPreview === editor, "切换预览重建了输入编辑器")
        editor.undoManager?.undo(); try await settle(window)
        try check(store.draft("quickNote").input == source, "切换预览丢失了撤销记录")
        let otherWindow = NSWindow(contentRect: NSRect(x: 40, y: 40, width: 1000, height: 700), styleMask: [.titled, .closable, .resizable], backing: .buffered, defer: false)
        otherWindow.isReleasedWhenClosed = false; otherWindow.contentView = NSHostingView(rootView: ToolRouter(id: "quickNote").environment(store)); otherWindow.makeKeyAndOrderFront(nil)
        defer { otherWindow.close() }
        options.fontSize = 22; store.draft("quickNote").noteOptions = options; try await settle(otherWindow)
        let otherEditor = try await inputEditor(otherWindow, document: a)
        try check(otherEditor.font?.pointSize == 22 && editor.font?.pointSize == 22, "跨窗口文档设置没有同步")
        otherWindow.close(); window.makeKeyAndOrderFront(nil)
        let b = try store.createVaultDocument("quickNote", name: "另一份笔记.md", parent: nil, content: "independent")
        var otherOptions = QuickNoteOptions(); otherOptions.fontName = "Monaco"; otherOptions.fontSize = 24; otherOptions.color = .red; otherOptions.syntax = .python
        store.draft("quickNote").noteOptions = otherOptions; try await settle(window)
        try store.openDocument(a); try await settle(window)
        try check(store.draft("quickNote").noteOptions == options && editor.font?.pointSize == 22, "文档 A 设置被文档 B 覆盖")
        try check(editor.undoManager?.canUndo != true, "撤销记录跨文档泄漏")
        try store.openDocument(b); try await settle(window)
        try check(store.draft("quickNote").noteOptions == otherOptions, "文档 B 设置没有恢复")
        store.saveNow(); let fresh = AppStore(directory: store.repository.directory, bootstrap: .workspaceOnly)
        try check(fresh.draft("quickNote").noteOptions == otherOptions && fresh.draft("quickNote").noteWorkspace == workspace, "重载工作区没有恢复文档设置与面板选项")
        // Exercise the actual NSTextView Select All selector on a document
        // far larger than the visible viewport, then an undoable replacement.
        let longBody=(1...20_000).map{"Line \($0) · 合成 Unicode 文"} .joined(separator:"\n")
        let largeStart = ProcessInfo.processInfo.systemUptime
        let longID=try store.createVaultDocument("quickNote",name:"长文档验收.md",parent:nil,content:longBody)
        store.draft("quickNote").noteWorkspace=QuickNoteWorkspaceOptions()
        try await settle(window)
        let longEditor=try await inputEditor(window,document:longID)
        let loaded = ProcessInfo.processInfo.systemUptime
        window.makeFirstResponder(longEditor)
        longEditor.setSelectedRange(NSRange(location:0,length:0))
        guard let commandA=NSEvent.keyEvent(with:.keyDown,location:.zero,modifierFlags:.command,timestamp:ProcessInfo.processInfo.systemUptime,windowNumber:window.windowNumber,context:nil,characters:"a",charactersIgnoringModifiers:"a",isARepeat:false,keyCode:0) else {throw ToolError("Cannot create isolated Command-A event")}
        try check(longEditor.performKeyEquivalent(with:commandA),"Focused editor did not consume native Command-A")
        let selected = ProcessInfo.processInfo.systemUptime
        try check(longEditor.selectedRange()==NSRange(location:0,length:(longBody as NSString).length),"全文选择只选择可见页")
        longEditor.insertText("synthetic replacement",replacementRange:longEditor.selectedRange())
        try await finish(store,window)
        try check(store.draft("quickNote").input=="synthetic replacement","长文档全文替换未成功")
        longEditor.undoManager?.undo();try await finish(store,window)
        try check(store.draft("quickNote").input==longBody,"长文档撤销未恢复原内容")
        let undone = ProcessInfo.processInfo.systemUptime
        store.saveNow()
        print("MEASURE: 20,000-line note ready=\(loaded-largeStart)s selectAll=\(selected-loaded)s replace+undo+settle=\(undone-selected)s")
        try check(store.documents.first(where:{$0.id==longID})?.content==longBody,"长文档撤销后未正确保存")
        // Ask the actual NSTextView for the context menu produced by a
        // right-click event. This does not invoke any external menu action.
        longEditor.selectAll(nil)
        if let event=NSEvent.mouseEvent(with:.rightMouseDown,location:longEditor.convert(NSPoint(x:22,y:25),to:nil),modifierFlags:[],timestamp:0,windowNumber:window.windowNumber,context:nil,eventNumber:0,clickCount:1,pressure:1) {
            let actions=longEditor.menu(for:event)?.items.compactMap(\.action) ?? []
            try check(actions.contains(#selector(NSText.copy(_:))) && actions.contains(#selector(NSText.paste(_:))),"原生右键菜单缺失复制或粘贴")
        }else{throw ToolError("Cannot create isolated context-menu event")}
        print("PASS: actual NSTextView right-click context menu copy/paste")
        let bottom=NSRange(location:(longBody as NSString).length-5,length:5)
        longEditor.setSelectedRange(bottom);longEditor.scrollRangeToVisible(bottom)
        try await settle(window)
        let savedScroll=longEditor.enclosingScrollView?.contentView.bounds.origin.y ?? 0
        try check(savedScroll>0,"Long document did not scroll to the final lines")
        store.saveNow()
        try store.openDocument(a);try await settle(window)
        try store.openDocument(longID);try await settle(window)
        let reopened=try await inputEditor(window,document:longID)
        try check(reopened.selectedRange()==bottom,"Long document selection not restored after switching")
        let reopenedScroll=reopened.enclosingScrollView?.contentView.bounds.origin.y ?? 0
        try check(abs(reopenedScroll-savedScroll)<8,"Long document scroll not restored: \(savedScroll) → \(reopenedScroll)")
        try check(reopened.accessibilityLabel()==Catalog.localizedTool("quickNote",language:.zhCN).title,"Note AX label missing")
        print("PASS: long document native Command-A, final-line scroll restoration, label and exact selection")
        try await imeOnly(store:store,window:window)
        print("PASS: native TextKit 20,000-line Select All, replacement, undo and exact content persistence")
        print("PASS: native note metadata, font/line spacing/wrap, selected/full quick replacements, find/replace, list actions, preview undo, multi-window settings and document isolation")
    }
    static func imeOnly(store:AppStore,window:NSWindow)async throws{
        store.select("quickNote");store.updateVaultPreference("quickNote"){$0.noteViewMode = .editor;$0.noteFolderScope=nil}
        let imeID=try store.createVaultDocument("quickNote",name:"IME 验收.md",parent:nil,content:"")
        try await settle(window)
        let imeEditor=try await inputEditor(window,document:imeID)
        window.makeFirstResponder(imeEditor)
        imeEditor.setMarkedText("输",selectedRange:NSRange(location:1,length:0),replacementRange:NSRange(location:0,length:0))
        try await Task.sleep(for:.milliseconds(180))
        guard imeEditor.hasMarkedText() && store.draft("quickNote").input.isEmpty else {throw ToolError("未提交的输入法候选被持久化")}
        imeEditor.setMarkedText("输入",selectedRange:NSRange(location:2,length:0),replacementRange:imeEditor.markedRange())
        try await Task.sleep(for:.milliseconds(180))
        guard imeEditor.hasMarkedText() && store.draft("quickNote").input.isEmpty else {throw ToolError("原生输入法未建立或丢失组合文字，或提交前正文被修改")}
        imeEditor.insertText("输入",replacementRange:imeEditor.markedRange())
        try await finish(store,window)
        guard !imeEditor.hasMarkedText() && store.draft("quickNote").input=="输入" else {throw ToolError("原生输入法组合提交失败")}
        print("PASS: actual NSTextView marked-text composition update and commit, interim content not persisted")
    }
    static func waitForPreview(_ window: NSWindow) async throws {
        for _ in 0..<60 {
            if NativeJSONAcceptance.allViews(window).contains(where: { $0.identifier?.rawValue == "json.acceptance.note.preview.ready" }) { return }
            try await Task.sleep(for: .milliseconds(100))
        }
        throw ToolError("Markdown 预览未就绪。")
    }
    static func waitForFind(_ window: NSWindow, count: Int) async throws {
        window.contentView?.layoutSubtreeIfNeeded()
        for _ in 0..<120 {
            window.contentView?.layoutSubtreeIfNeeded()
            if NativeJSONAcceptance.allViews(window).contains(where: { $0.identifier?.rawValue == "json.acceptance.note.find.count.\(count)" }) { return }
            try await Task.sleep(for: .milliseconds(100))
        }
        throw ToolError("随手记查找计数没有更新为 \(count)。")
    }
    private static func inputEditor(_ window: NSWindow, document: UUID) async throws -> NSTextView {
        for _ in 0..<50 {
            window.contentView?.layoutSubtreeIfNeeded()
            if let editor = NativeJSONAcceptance.allViews(window).compactMap({ $0 as? NSTextView }).first(where: { $0.identifier?.rawValue.contains(document.uuidString) == true && $0.identifier?.rawValue.hasSuffix(":input") == true }) { return editor }
            try await Task.sleep(for: .milliseconds(100))
        }
        throw ToolError("找不到随手记输入编辑器。")
    }
    private static func settle(_ window: NSWindow) async throws { window.contentView?.layoutSubtreeIfNeeded(); window.displayIfNeeded(); try await Task.sleep(for: .milliseconds(650)); window.contentView?.layoutSubtreeIfNeeded() }
    private static func finish(_ store: AppStore, _ window: NSWindow) async throws {
        try await settle(window)
        for _ in 0..<40 where store.draft("quickNote").busy { try await Task.sleep(for: .milliseconds(100)) }
        try await settle(window)
    }
}
