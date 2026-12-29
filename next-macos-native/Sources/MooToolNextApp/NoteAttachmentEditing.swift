import SwiftUI
import UniformTypeIdentifiers
import MooToolNextCore

/// Only the note editor supplies an image handler; ordinary text paste stays native.
final class NoteTextView: NSTextView {
    // Cocoa may notify delegates inside setMarkedText before hasMarkedText
    // becomes true. Treat that whole call as composition; never re-style
    // or persist interim text as a committed user edit.
    private var settingMarkedText=false
    var composingText:Bool{settingMarkedText || hasMarkedText()}
    var compositionCommitted:(()->Void)?
    override func setMarkedText(_ string:Any,selectedRange:NSRange,replacementRange:NSRange){
        settingMarkedText=true;defer{settingMarkedText=false}
        super.setMarkedText(string,selectedRange:selectedRange,replacementRange:replacementRange)
    }
    override func insertText(_ insertString:Any,replacementRange:NSRange){
        let hadComposition=composingText
        super.insertText(insertString,replacementRange:replacementRange)
        if hadComposition && !composingText{compositionCommitted?()}
    }
    override func unmarkText(){
        let hadComposition=composingText
        super.unmarkText()
        if hadComposition && !composingText{compositionCommitted?()}
    }

    // NSTextView owns the complete backing text, never the currently
    // painted viewport. Preserve ordinary IME handling and all other keys.
    private func handleSelectAll(_ event:NSEvent)->Bool {
        guard !composingText,isSelectable,window?.firstResponder === self,
              event.modifierFlags.intersection([.command,.control,.option,.shift]) == .command,
              event.charactersIgnoringModifiers?.lowercased()=="a" else {return false}
        selectAll(nil); return true
    }
    override func performKeyEquivalent(with event:NSEvent)->Bool {
        handleSelectAll(event) || super.performKeyEquivalent(with:event)
    }
    override func keyDown(with event:NSEvent) {
        if !handleSelectAll(event){super.keyDown(with:event)}
    }

    var imageTransfer: (([NoteImageSource], NSRange) -> Void)?
    static func sources(from pasteboard: NSPasteboard) -> [NoteImageSource] {
        let files = (pasteboard.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL] ?? [])
            .filter { ["png", "jpg", "jpeg", "gif", "bmp", "webp"].contains($0.pathExtension.lowercased()) }
        if !files.isEmpty { return files.map(NoteImageSource.file) }
        for type in [NSPasteboard.PasteboardType.png, .tiff, .init(UTType.jpeg.identifier), .init(UTType.gif.identifier), .init(UTType.webP.identifier), .init(UTType.bmp.identifier)] {
            if let data = pasteboard.data(forType: type) { return [.data(data)] }
        }
        return []
    }
    @discardableResult func pasteImages(from pasteboard: NSPasteboard) -> Bool {
        guard let imageTransfer, isEditable, let first = Self.sources(from: pasteboard).first else { return false }
        imageTransfer([first], selectedRange()); return true
    }
    override func paste(_ sender: Any?) { if !pasteImages(from: .general) { super.paste(sender) } }
    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation {
        guard imageTransfer != nil, isEditable else { return super.draggingEntered(sender) }
        return sender.draggingPasteboard.types?.contains(.fileURL) == true || !Self.sources(from: sender.draggingPasteboard).isEmpty ? .copy : super.draggingEntered(sender)
    }
    override func draggingUpdated(_ sender: NSDraggingInfo) -> NSDragOperation { draggingEntered(sender) }
    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        guard let imageTransfer, isEditable else { return super.performDragOperation(sender) }
        let sources = Self.sources(from: sender.draggingPasteboard)
        if !sources.isEmpty {
            let point = convert(sender.draggingLocation, from: nil)
            let location = min((string as NSString).length, characterIndexForInsertion(at: point))
            imageTransfer(sources, NSRange(location: location, length: 0)); return true
        }
        if sender.draggingPasteboard.types?.contains(.fileURL) == true { return true }
        return super.performDragOperation(sender)
    }
}

enum NoteImageSource: Sendable {
    case file(URL), data(Data)
    func prepare() throws -> NoteImagePayload { switch self { case .file(let url): return try NoteImagePayload(file: url); case .data(let data): return try NoteImagePayload(data: data) } }
}

/// Serializes multiple drops and rapid pastes without applying stale reads to another document.
@MainActor final class NoteAttachmentInsertionQueue {
    private struct Request {
        let sources: [NoteImageSource]
        let selection: NSRange
        let source: String
        let document: UUID
        let generation: Int
        let revision: Int
    }
    private struct Applied {
        let selection: NSRange
        let source: String
        let content: String
        let caret: Int
    }
    private var requests: [Request] = []
    private var task: Task<Void, Never>?
    private var token: UUID?
    private weak var owner: ToolDraft?
    func enqueue(_ sources: [NoteImageSource], selection: NSRange, store: AppStore, draft: ToolDraft, editor: NativeEditorBridge) {
        let language = AppLocalization.preferredLanguage()
        func loc(_ key: String) -> String { AppLocalization.string(key, language: language) }
        guard let document = draft.documentID else { draft.error = loc("quickNote.error.saveBeforeInsert"); return }
        guard !store.persistenceBlocked else { draft.error = loc("quickNote.error.attachmentsPaused"); return }
        guard !draft.busy || (task != nil && draft.noteOperationID == token) else { draft.error = loc("quickNote.error.waitBeforeInsert"); return }
        guard !sources.isEmpty, sources.count <= 20, requests.count < 20 else { draft.error = loc("quickNote.error.maxImagesPerInsert"); return }
        requests.append(Request(sources: sources, selection: selection, source: draft.input, document: document, generation: store.editorRestoreGeneration, revision: draft.editorRevision))
        guard task == nil else { return }
        let current = UUID(); token = current; owner = draft; draft.noteOperationID = current; draft.busy = true; draft.error = nil
        task = Task { [weak self] in
            guard let self else { return }
            defer { if self.token == current { self.finish() } }
            let language = AppLocalization.preferredLanguage()
            func loc(_ key: String) -> String { AppLocalization.string(key, language: language) }
            let stale = loc("quickNote.error.imageInsertStale")
            let insertAction = loc("quickNote.action.insertAttachment")
            var previous: Applied?
            while !self.requests.isEmpty, !Task.isCancelled, self.token == current {
                let request = self.requests.removeFirst()
                do {
                    var expected = request.source, selection = request.selection
                    if let previous, previous.source == request.source, previous.selection == request.selection {
                        expected = previous.content; selection = NSRange(location: previous.caret, length: 0)
                    }
                    guard self.isCurrent(request, store: store, draft: draft), draft.input == expected else { throw ToolError(stale) }
                    let preparation = Task.detached(priority: .userInitiated) {
                        try request.sources.map { source in try Task.checkCancellation(); return try source.prepare() }
                    }
                    let payloads = try await withTaskCancellationHandler { try await preparation.value } onCancel: { preparation.cancel() }
                    try Task.checkCancellation()
                    guard self.isCurrent(request, store: store, draft: draft), draft.input == expected else { throw ToolError(stale) }
                    var manifest = store.noteAttachments
                    for image in payloads where !manifest.contains(where: { $0.path == image.attachment.path }) { manifest.append(image.attachment) }
                    try NoteAttachmentRepository.validateManifest(manifest)
                    var content = expected, caret = selection.location
                    for image in payloads {
                        let insertion = NoteImageInsertion(content: content, selection: selection, markdown: image.attachment.markdown)
                        content = insertion.applying(to: content); caret = insertion.caret; selection = NSRange(location: caret, length: 0)
                    }
                    guard content.utf8.count <= 10 * 1024 * 1024 else { throw ToolError(loc("quickNote.error.bodyTooLargeAfterImages")) }
                    let repository = store.repository.attachmentRepository,permit=try store.workspaceMutationPermit()
                    let writing = Task.detached(priority: .userInitiated) { for image in payloads { try Task.checkCancellation();try permit();try repository.write(image) } }
                    try await withTaskCancellationHandler { try await writing.value } onCancel: { writing.cancel() }
                    try Task.checkCancellation()
                    try store.requireWorkspaceWrite()
                    guard self.isCurrent(request, store: store, draft: draft), draft.input == expected,
                          editor.replace(content, expected: expected, action: insertAction) else { throw ToolError(stale) }
                    draft.input = content
                    store.noteAttachments = manifest; store.attachmentGeneration += 1
                    var options = draft.noteOptions ?? QuickNoteOptions(); options.syntax = .markdown; draft.noteOptions = options
                    editor.select(NSRange(location: caret, length: 0)); store.scheduleSave()
                    draft.status = String(format: loc("quickNote.status.insertedImages"), payloads.count); draft.error = nil
                    previous = Applied(selection: request.selection, source: request.source, content: content, caret: caret)
                } catch {
                    if !Task.isCancelled, self.isCurrent(request, store: store, draft: draft) { draft.error = error.localizedDescription }
                    previous = nil
                }
            }
        }
        draft.noteTask = task
    }
    private func isCurrent(_ request: Request, store: AppStore, draft: ToolDraft) -> Bool {
        draft.documentID == request.document && store.editorRestoreGeneration == request.generation && draft.editorRevision == request.revision && draft.noteOperationID == token
    }
    private func finish() {
        requests.removeAll(); task = nil
        if let owner, owner.noteOperationID == token { owner.noteTask = nil; owner.noteOperationID = nil; owner.busy = false }
        token = nil; owner = nil
    }
    func cancel() { task?.cancel(); finish() }
}
