import SwiftUI
import CryptoKit
import AppKit
import UniformTypeIdentifiers
import MooToolNextCore

/// Resolve and validate acceptance boundaries before initializing AppStore or
/// reading preferences; a mistyped smoke/verify invocation cannot open live data.
let nativeTrialContext: NativeUpdateTrialContext? = {
    do { return try NativeUpdateTrialContext.openProduction() }
    catch { exit(4) }
}()
let nativeWorkspaceDirectory: URL = {
    if let trial = nativeTrialContext { return trial.profile }
    let arguments = CommandLine.arguments
    let verification = ["--smoke-test", "--benchmark-startup", "--verify-workspace", "--verify-bundle", "--verify-lease-conflict", "--verify-lease-available", "--verify-restore-workspace", "--verify-restore-reopened"].contains { arguments.contains($0) }
    guard let path = ProcessInfo.processInfo.environment["MOOTOOL_NATIVE_TEST_DATA"] else {
        if verification { fputs("Verification requires an isolated MOOTOOL_NATIVE_TEST_DATA directory.\n", stderr); exit(2) }
        return Product.dataDirectory
    }
    let isolated = URL(fileURLWithPath: path).standardizedFileURL.resolvingSymlinksInPath()
    let live = Product.dataDirectory.standardizedFileURL.resolvingSymlinksInPath()
    let temporary=FileManager.default.temporaryDirectory.standardizedFileURL.resolvingSymlinksInPath().path
    let inFixtureDirectory=isolated.path.hasPrefix("/private/tmp/") || isolated.path.hasPrefix("/tmp/") || isolated.path.hasPrefix((temporary.hasSuffix("/") ? temporary:temporary+"/"))
    if path.isEmpty || !path.hasPrefix("/") || !inFixtureDirectory || isolated == live ||
       isolated.path.hasPrefix(live.path + "/") || live.path.hasPrefix(isolated.path + "/") {
        fputs("Unsafe Native acceptance data directory.\n", stderr); exit(2)
    }
    return isolated
}()
let nativeDefaults: UserDefaults = {
    _ = nativeWorkspaceDirectory
    return Product.preferences()
}()

enum AppResources {
    static var bundle: Bundle {
        if let url = Bundle.main.url(forResource: "MooToolNextNative_MooToolNextApp", withExtension: "bundle"), let bundle = Bundle(url: url) { return bundle }
        return Bundle.module
    }
}

struct EditorPersistence {
    let identity: String
    let state: EditorViewState
    let onChange: (EditorViewState) -> Void
}
struct EditorHighlight {
    var range: NSRange
    var color: NSColor
}

@MainActor final class NativeEditorBridge {
    weak var view: NSTextView?
    var identity: String?
    var selection: NSRange { view?.selectedRange() ?? NSRange(location: 0, length: 0) }
    @discardableResult func replace(_ value: String, expected: String, action: String) -> Bool {
        guard let view, view.string == expected, view.isEditable else { return false }
        let selected = view.selectedRange(), origin = view.enclosingScrollView?.contentView.bounds.origin
        view.insertText(value, replacementRange: NSRange(location: 0, length: (expected as NSString).length))
        view.undoManager?.setActionName(action)
        let location = min(selected.location, (value as NSString).length)
        view.setSelectedRange(NSRange(location: location, length: min(selected.length, (value as NSString).length - location)))
        if let scroll = view.enclosingScrollView, let origin { scroll.contentView.scroll(to: origin); scroll.reflectScrolledClipView(scroll.contentView) }
        return true
    }
    func select(_ range: NSRange) {
        guard let view, range.location >= 0, range.length >= 0, NSMaxRange(range) <= (view.string as NSString).length else { return }
        view.setSelectedRange(range); view.scrollRangeToVisible(range)
    }
    func highlight(_ matches: [JSONMatch]) {
        guard let view, let manager = view.layoutManager else { return }
        let full = NSRange(location: 0, length: (view.string as NSString).length)
        manager.removeTemporaryAttribute(.backgroundColor, forCharacterRange: full)
        for match in matches where match.start >= 0 && match.end <= full.length && match.end >= match.start {
            manager.addTemporaryAttribute(.backgroundColor, value: NSColor.systemYellow.withAlphaComponent(0.24), forCharacterRange: match.range)
        }
    }
}

struct CodeEditor: NSViewRepresentable {
    @Binding var text: String
    var editable = true
    var syntax = false
    var persistence: EditorPersistence?
    var bridge: NativeEditorBridge?
    var softWrap: Bool?
    var fontName: String?
    var pointSize: Double?
    var lineHeightMultiple: Double?
    var language: NoteSyntax?
    var imageTransfer: (([NoteImageSource], NSRange) -> Void)?
    var diffHighlights: [EditorHighlight]?
    var editorAccessibilityLabel: String?
    @Environment(\.appLanguage) private var appLanguage
    @Environment(\.isEnabled) private var isEnabled
    @AppStorage("editorSize", store: nativeDefaults) private var fontSize = 13.0
    @AppStorage("wrapLines", store: nativeDefaults) private var wrapLines = true
    func makeCoordinator() -> Coordinator { Coordinator(self) }
    func makeNSView(context: Context) -> NSScrollView {
        let scroll = NoteTextView.scrollableTextView()
        let view = scroll.documentView as! NSTextView
        view.delegate = context.coordinator; view.isRichText = false; view.allowsUndo = true
        view.isAutomaticQuoteSubstitutionEnabled = false; view.isAutomaticDashSubstitutionEnabled = false
        view.isAutomaticTextReplacementEnabled = false; view.isAutomaticSpellingCorrectionEnabled = false
        view.isContinuousSpellCheckingEnabled = false; view.usesFindBar = true
        view.drawsBackground = true; view.backgroundColor = .textBackgroundColor
        view.textContainerInset = NSSize(width: 14, height: 14)
        view.autoresizingMask = [.width]; view.isVerticallyResizable = true
        view.minSize = .zero; view.maxSize = NSSize(width: CGFloat.greatestFiniteMagnitude, height: CGFloat.greatestFiniteMagnitude)
        scroll.hasVerticalScroller = true; scroll.borderType = .noBorder
        context.coordinator.observe(scroll)
        if let note=view as? NoteTextView {
            note.compositionCommitted={[weak coordinator=context.coordinator,weak note] in
                guard let coordinator,let note else{return}; coordinator.commitComposition(note)
            }
        }
        return scroll
    }
    func updateNSView(_ scroll: NSScrollView, context: Context) {
        let coordinator = context.coordinator
        let view = scroll.documentView as! NSTextView
        view.identifier = persistence.map { NSUserInterfaceItemIdentifier($0.identity) }
        let identityChanged = coordinator.identity != persistence?.identity
        if identityChanged { coordinator.record(view) }
        coordinator.parent = self
        coordinator.updating = true
        defer { coordinator.updating = false }
        view.isEditable = editable && isEnabled; view.isSelectable = true
        let fallback = editable
            ? (appLanguage == .zhCN ? "文本编辑器" : appLanguage == .jaJP ? "テキストエディタ" : "Text editor")
            : (appLanguage == .zhCN ? "只读文本" : appLanguage == .jaJP ? "読み取り専用テキスト" : "Read-only text")
        view.setAccessibilityLabel(editorAccessibilityLabel ?? fallback)
        if let note=view as? NoteTextView,note.composingText {
            if !identityChanged && coordinator.initialized {return}
            note.unmarkText()
        }
        bridge?.view = view; bridge?.identity = persistence?.identity
        if let note = view as? NoteTextView {
            note.imageTransfer = imageTransfer
            if imageTransfer != nil { note.registerForDraggedTypes([.fileURL, .png, .tiff]) }
        }
        let size = pointSize ?? fontSize
        let desiredFont = fontName.map { NativeNoteStyle.font($0, size: size) } ?? .monospacedSystemFont(ofSize: size, weight: .regular)
        let fontChanged = view.font != desiredFont
        if fontChanged { view.font = desiredFont }
        let paragraph = NSMutableParagraphStyle()
        if let lineHeightMultiple { paragraph.minimumLineHeight = size * lineHeightMultiple; paragraph.maximumLineHeight = size * lineHeightMultiple }
        let paragraphChanged = view.defaultParagraphStyle != paragraph
        if paragraphChanged { view.defaultParagraphStyle = paragraph }
        if fontChanged || paragraphChanged || identityChanged || !coordinator.initialized {
            view.typingAttributes = [.font: desiredFont, .foregroundColor: NSColor.textColor, .paragraphStyle: paragraph]
        }
        let wraps = softWrap ?? wrapLines
        if view.isHorizontallyResizable == wraps { view.isHorizontallyResizable = !wraps }
        if scroll.hasHorizontalScroller == wraps { scroll.hasHorizontalScroller = !wraps }
        if let container = view.textContainer {
            if container.widthTracksTextView != wraps { container.widthTracksTextView = wraps }
            let next = NSSize(width: wraps ? max(1, scroll.contentSize.width - 28) : CGFloat.greatestFiniteMagnitude, height: CGFloat.greatestFiniteMagnitude)
            if container.containerSize != next { container.containerSize = next }
        }
        let replacedText = view.string != text
        if replacedText {
            if bridge != nil { view.undoManager?.removeAllActions() }
            let selection = view.selectedRanges
            view.string = text
            if let selected = selection.first?.rangeValue, NSMaxRange(selected) <= (text as NSString).length { view.selectedRanges = selection }
        }
        if identityChanged || !coordinator.initialized {
            coordinator.initialized = true; coordinator.identity = persistence?.identity
            view.undoManager?.removeAllActions()
            if let persistence { coordinator.restore(persistence, in: scroll) }
        }
        // SwiftUI may update the representable for selection/scroll, toolbar or
        // unrelated draft changes. Reapplying whole-document attributes would
        // invalidate TextKit layout each time, especially on long notes.
        coordinator.highlight(view, force: fontChanged || identityChanged || replacedText)
        coordinator.applyDiffHighlights(view, force: replacedText || identityChanged)
        if let storage = view.textStorage,
           paragraphChanged || identityChanged || replacedText || coordinator.lastParagraphText != view.string {
            storage.addAttribute(.paragraphStyle, value: paragraph, range: NSRange(location: 0, length: storage.length))
            coordinator.lastParagraphText = view.string
        }
    }
    static func dismantleNSView(_ scroll: NSScrollView, coordinator: Coordinator) {
        if let view = scroll.documentView as? NSTextView { coordinator.record(view) }
        coordinator.stopObserving()
    }
    final class Coordinator: NSObject, NSTextViewDelegate {
        var parent: CodeEditor; var updating = false
        var identity: String?
        var initialized = false
        private var observer: NSObjectProtocol?
        private var lastReported: EditorViewState?
        private var generation = 0
        private var restoring = false
        private var lastHighlightedText: String?
        private var lastSyntax: NoteSyntax?
        private var lastSyntaxEnabled = false
        var lastParagraphText: String?
        private var lastDiffText: String?
        private var lastDiffHighlights: [EditorHighlight] = []
        init(_ parent: CodeEditor) { self.parent = parent }
        func observe(_ scroll: NSScrollView) {
            scroll.contentView.postsBoundsChangedNotifications = true
            observer = NotificationCenter.default.addObserver(forName: NSView.boundsDidChangeNotification, object: scroll.contentView, queue: .main) { [weak self, weak scroll] _ in
                guard let view = scroll?.documentView as? NSTextView else { return }; self?.record(view)
            }
        }
        func stopObserving() { if let observer { NotificationCenter.default.removeObserver(observer) }; observer = nil; generation += 1; restoring = false }
        func restore(_ context: EditorPersistence, in scroll: NSScrollView) {
            generation += 1; let current = generation; lastReported = context.state; restoring = true
            DispatchQueue.main.async { [weak self, weak scroll] in
                guard let self, self.generation == current, self.identity == context.identity, let scroll,
                      let view = scroll.documentView as? NSTextView else { return }
                self.updating = true
                let state = context.state.clamped(toUTF16Length: (view.string as NSString).length)
                // An untouched document starts at the top. Do not eagerly lay
                // out twenty thousand lines before the first visible frame.
                // Retain contiguous layout for exact pixel scroll restoration.
                // Noncontiguous TextKit estimates the unseen portion's height
                // and made persisted large-document offsets drift.
                if let container = view.textContainer, state.scrollX > 0 || state.scrollY > 0 {
                    view.layoutManager?.ensureLayout(for:container)
                }
                view.setSelectedRange(NSRange(location: state.location, length: state.length))
                var bounds = scroll.contentView.bounds; bounds.origin = NSPoint(x: state.scrollX, y: state.scrollY)
                scroll.contentView.scroll(to: scroll.contentView.constrainBoundsRect(bounds).origin)
                scroll.reflectScrolledClipView(scroll.contentView)
                // A new layout can constrain a restored offset (for example
                // the text inset on a short document). It is not a user edit.
                self.lastReported = self.viewState(view)
                self.updating = false
                self.restoring = false
            }
        }
        private func viewState(_ view:NSTextView)->EditorViewState {
            let selection=view.selectedRange(),origin=view.enclosingScrollView?.contentView.bounds.origin ?? .zero
            return EditorViewState(location:selection.location,length:selection.length,scrollX:origin.x,scrollY:origin.y).clamped(toUTF16Length:(view.string as NSString).length)
        }
        func record(_ view: NSTextView, force:Bool=false) {
            guard !updating, !restoring, initialized, !((view as? NoteTextView)?.composingText ?? false), let context = parent.persistence else { return }
            // Layout-only changes in an unfocused editor must not overwrite a
            // saved (or absent) editor state during initial display/restart.
            let userScroll=NSApp.currentEvent?.type == .scrollWheel
            guard force || view.window?.firstResponder === view || userScroll else { return }
            let value = viewState(view)
            guard value != lastReported else { return }; lastReported = value
            DispatchQueue.main.async { context.onChange(value) }
        }
        func textViewDidChangeSelection(_ notification: Notification) {
            guard !updating, !restoring, initialized, let view = notification.object as? NSTextView, !((view as? NoteTextView)?.composingText ?? false) else { return }
            if parent.bridge != nil, let context = parent.persistence, context.identity == identity {
                let selection = view.selectedRange()
                let origin = view.enclosingScrollView?.contentView.bounds.origin ?? .zero
                let value = EditorViewState(location: selection.location, length: selection.length, scrollX: origin.x, scrollY: origin.y).clamped(toUTF16Length: (view.string as NSString).length)
                if value != lastReported { lastReported = value; context.onChange(value) }
            }
            record(view)
        }
        func textDidChange(_ notification: Notification) {
            guard !updating, let view = notification.object as? NSTextView else { return }
            commitComposition(view)
        }
        func commitComposition(_ view:NSTextView){
            guard !updating,!restoring,!((view as? NoteTextView)?.composingText ?? false) else{return}
            if parent.text != view.string {parent.text=view.string}
            highlight(view);applyDiffHighlights(view);record(view,force:true)
        }
        func applyDiffHighlights(_ view: NSTextView, force:Bool=false) {
            guard let layout = view.layoutManager else { return }
            let highlights = parent.diffHighlights ?? []
            let sameHighlights = lastDiffHighlights.count == highlights.count &&
                zip(lastDiffHighlights, highlights).allSatisfy { $0.range == $1.range && $0.color == $1.color }
            if sameHighlights && (highlights.isEmpty || (!force && lastDiffText == view.string)) { return }
            lastDiffHighlights = highlights
            lastDiffText = highlights.isEmpty ? nil : view.string
            let full = NSRange(location: 0, length: (view.string as NSString).length)
            layout.removeTemporaryAttribute(.backgroundColor, forCharacterRange: full)
            for highlight in highlights where highlight.range.location != NSNotFound && highlight.range.length > 0 && NSMaxRange(highlight.range) <= full.length {
                layout.addTemporaryAttribute(.backgroundColor, value: highlight.color, forCharacterRange: highlight.range)
            }
        }
        func highlight(_ view: NSTextView, force: Bool = false) {
            guard let storage = view.textStorage else { return }
            let source = view.string
            guard force || lastHighlightedText != source || lastSyntax != parent.language || lastSyntaxEnabled != parent.syntax else { return }
            lastHighlightedText = source; lastSyntax = parent.language; lastSyntaxEnabled = parent.syntax
            let range = NSRange(location: 0, length: storage.length)
            storage.beginEditing(); defer { storage.endEditing() }
            storage.addAttribute(.foregroundColor, value: NSColor.textColor, range: range)
            if let language = parent.language {
                guard storage.length < 150_000 else { return }
                for (pattern, color) in NativeNoteStyle.patterns(language) {
                    guard let expression = try? NSRegularExpression(pattern: pattern) else { continue }
                    for match in expression.matches(in: view.string, range: range) { storage.addAttribute(.foregroundColor, value: color, range: match.range) }
                }
                return
            }
            guard parent.syntax, storage.length < 150_000 else { return }
            for (pattern, color) in NativeNoteStyle.patterns(.json) {
                guard let expression = try? NSRegularExpression(pattern: pattern) else { continue }
                for match in expression.matches(in: view.string, range: range) { storage.addAttribute(.foregroundColor, value: color, range: match.range) }
            }
        }
    }
}

struct EditorPane: View {
    @Environment(\.appLanguage) private var language
    let title: String
    @Binding var text: String
    var editable = true
    var syntax = false
    var persistence: EditorPersistence?
    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Text(title).font(NativeVisualStyle.panelTitle).lineLimit(1).layoutPriority(1); Spacer(minLength: 0)
                Text("\(text.count) \(AppLocalization.string("editor.chars", language: language))").font(.system(size: 10, design: .monospaced)).foregroundStyle(.tertiary).lineLimit(1)
                if editable {
                    NativeToolbarButton(title: AppLocalization.string("editor.paste", language: language), symbol: "doc.on.clipboard") { if let value = NSPasteboard.general.string(forType: .string) { text = value } }
                    NativeToolbarButton(title: AppLocalization.string("editor.openFile", language: language), symbol: "folder") { FilePanels.readText { text = $0 } }
                }
                NativeToolbarButton(title: AppLocalization.string("editor.copy", language: language), symbol: "doc.on.doc") { FilePanels.copy(text) }
                NativeToolbarButton(title: AppLocalization.string("editor.export", language: language), symbol: "square.and.arrow.up") { FilePanels.saveText(text) }
            }.buttonStyle(.borderless).padding(.horizontal, 14).frame(height: NativeVisualStyle.paneHeaderHeight).background(.quaternary.opacity(0.25))
            Divider()
            CodeEditor(text: $text, editable: editable, syntax: syntax, persistence: persistence, editorAccessibilityLabel: title)
        }.frame(minWidth: 180, minHeight: 100)
            .background(Color(nsColor: .textBackgroundColor))
            .clipShape(RoundedRectangle(cornerRadius: NativeVisualStyle.panelRadius))
            .overlay(RoundedRectangle(cornerRadius: NativeVisualStyle.panelRadius).strokeBorder(.quaternary))
    }
}
struct ToolPage<Controls: View, Content: View>: View {
    @Environment(\.appLanguage) private var language
    let tool: Tool
    @Bindable var draft: ToolDraft
    var showsHeading = true
    @ViewBuilder var controls: () -> Controls
    @ViewBuilder var content: () -> Content
    private var displayTool: Tool { tool.localized(in: language) }
    var body: some View {
        VStack(alignment: .leading, spacing: NativeVisualStyle.contentSpacing) {
            if showsHeading { HStack {
                Text(displayTool.subtitle).font(.callout).foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer()
                if draft.busy { ProgressView().controlSize(.small) }
            }.padding(.bottom, 3) }
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 8) { controls() }
                ScrollView(.horizontal) { HStack(spacing: 8) { controls() } }.scrollIndicators(.hidden)
            }.controlSize(.regular).disabled(draft.busy)
            content().frame(maxWidth: .infinity, maxHeight: .infinity)
            HStack {
                Image(systemName: draft.error == nil ? "checkmark.circle" : "exclamationmark.circle")
                    .foregroundStyle(draft.error == nil ? Color.secondary : .red)
                Text(draft.error ?? (draft.status.isEmpty ? AppLocalization.string("tool.ready", language: language) : draft.status))
                    .foregroundStyle(draft.error == nil ? Color.secondary : .red).lineLimit(3).textSelection(.enabled)
                Spacer()
            }.font(NativeVisualStyle.auxiliary).frame(minHeight: 20)
        }.padding(NativeVisualStyle.pageInset).background(Color(nsColor: .windowBackgroundColor))
    }
}
struct PrimaryButton: View {
    let title: String
    var symbol = "play.fill"
    let action: () -> Void
    var body: some View { Button(action: action) { Label(title, systemImage: symbol) }.buttonStyle(.borderedProminent).keyboardShortcut(.return, modifiers: .command) }
}

enum FilePanels {
    static func copy(_ text: String) { NSPasteboard.general.clearContents(); NSPasteboard.general.setString(text, forType: .string) }
    @MainActor static func error(_ error: Error) { let alert = NSAlert(error: error); alert.runModal() }
    @MainActor static func readText(_ completion: @escaping (String) -> Void) {
        open(types: [.text, .json, .data]) { urls in
            do {
                let url = urls[0]
                let lang = AppLanguage.normalized(nativeDefaults.string(forKey: "general.language") ?? "zh-CN")
                guard (try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0) < 10 * 1024 * 1024 else {
                    throw ToolError(AppLocalization.string("editor.textFileTooLarge", language: lang))
                }
                completion(try String(contentsOf: url, encoding: .utf8))
            } catch { Self.error(error) }
        }
    }
    @MainActor static func open(types: [UTType], multiple: Bool = false, completion: @escaping ([URL]) -> Void) {
        let panel = NSOpenPanel(); panel.allowedContentTypes = types; panel.allowsMultipleSelection = multiple
        panel.canChooseDirectories = false
        panel.begin { response in if response == .OK { completion(panel.urls) } }
    }
    @MainActor static func saveText(_ text: String, name: String = "MooTool.txt") { save(Data(text.utf8), name: name) }
    @MainActor static func save(_ data: Data, name: String) {
        let panel = NSSavePanel(); panel.nameFieldStringValue = name
        panel.begin { response in
            guard response == .OK, let url = panel.url else { return }
            do { try data.write(to: url, options: .atomic) } catch { Self.error(error) }
        }
    }
}
