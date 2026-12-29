#if !STANDALONE_CHECK
import XCTest
#endif
import Foundation
import CoreGraphics
import ImageIO
@testable import MooToolNextCore

final class CoreTests: XCTestCase {
    func testLocalColorStrictHexAndContrast() throws {
        XCTAssertEqual(LocalColor(hex:"  #f0A ")?.hex,"#FF00AA")
        XCTAssertEqual(LocalColor(hex:"abcdef")?.hex,"#ABCDEF")
        for invalid in ["#12#3456","##123456","1234567","１２３","-12345","#12"]{XCTAssertNil(LocalColor(hex:invalid))}
        let black=try XCTUnwrap(LocalColor(hex:"#000000")),white=try XCTUnwrap(LocalColor(hex:"#FFFFFF"))
        XCTAssertEqual(black.whiteContrast,21,accuracy:0.001);XCTAssertEqual(white.blackContrast,21,accuracy:0.001)
        XCTAssertFalse(black.prefersBlack);XCTAssertTrue(white.prefersBlack)
        let red=try XCTUnwrap(LocalColor(hex:"#FF0000"))
        XCTAssertEqual(red.hsl.0,0,accuracy:0.001);XCTAssertEqual(red.hsl.1,1,accuracy:0.001)
        XCTAssertEqual(LocalColor(red:2.0,green:-1.0,blue:0.5)?.hex,"#FF0080")
        XCTAssertNil(LocalColor(red:Double.nan,green:0,blue:0))
        for i in 0...255{let g=UInt8(i),color=LocalColor(red:g,green:g,blue:g);XCTAssertGreaterThanOrEqual(color.bestContrast,4.5)}
    }


    func testVaultGitCheckpointSchedulerIdle() throws {
        var now: TimeInterval = 0
        var checkpointCalls = 0
        let scheduler = VaultGitCheckpointScheduler(options: .init(
            enabled: { true },
            hasUnsavedEditorChanges: { false },
            idleMilliseconds: { 30_000 },
            inactiveMilliseconds: { 120_000 },
            checkpoint: { _ in checkpointCalls += 1; return VaultGitActionResult(success: true, message: "ok") },
            now: { now }
        ))
        now = 1
        scheduler.recordActivity("Edit")
        now = 10_000
        XCTAssertFalse(scheduler.evaluate())
        now = 31_000
        XCTAssertTrue(scheduler.evaluate())
        Thread.sleep(forTimeInterval: 0.25)
        XCTAssertEqual(checkpointCalls, 1)
        now = 61_000
        scheduler.recordActivity("Edit again")
        now = 92_000
        XCTAssertTrue(scheduler.evaluate())
        Thread.sleep(forTimeInterval: 0.25)
        XCTAssertEqual(checkpointCalls, 2)
    }

    func testNetworkDiagnosticsParsing() throws {
        XCTAssertEqual(try NetworkDiagnostics.ipv4ToLong("192.168.0.1"), 3_232_235_521)
        XCTAssertEqual(try NetworkDiagnostics.longToIPv4("3232235521"), "192.168.0.1")
        XCTAssertEqual(try NetworkDiagnostics.parseIPv4Range("10.0.0").count, 254)
        XCTAssertEqual(try NetworkDiagnostics.parsePortSpec("80,443").count, 2)
        XCTAssertTrue(try NetworkDiagnostics.parsePortSpec("").count > 40)
        XCTAssertFalse(try NetworkDiagnostics.resolveHost("localhost").isEmpty)
    }

    func testVaultGitContinueWithoutMergeReportsError() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        let service = VaultGitService(rootDirectory: root)
        _ = try service.perform(VaultGitActionInput(action: .initRepo))
        let result = try service.perform(VaultGitActionInput(action: .continueOperation))
        XCTAssertFalse(result.success)
        XCTAssertTrue(result.message.contains("没有进行"))
    }

    func testVaultGitWorkingTreeDiff() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        let file = root.appendingPathComponent("sample.json")
        try Data("{\"v\":1}".utf8).write(to: file)
        let service = VaultGitService(rootDirectory: root)
        _ = try service.perform(VaultGitActionInput(action: .initRepo))
        try Data("{\"v\":2}".utf8).write(to: file)
        let diff = try service.diff(path: "sample.json")
        XCTAssertEqual(diff.files.count, 1)
        XCTAssertEqual(diff.files[0].before, "{\"v\":1}")
        XCTAssertEqual(diff.files[0].after, "{\"v\":2}")
    }

    func testVaultFilesystemDetectsExternalChange() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        var vault = DocumentVault()
        let document = try vault.createDocument(toolID: "json", name: "a.json", content: "{}", parent: nil)
        let baseline = VaultFilesystemSync.baseline(for: "json", vault: vault)
        try VaultFilesystemSync.sync(vault: vault, workspace: root)
        let file = VaultFilesystemSync.entryURL(entryID: document, vault: vault, workspace: root)!
        try Data("{\"v\":2}".utf8).write(to: file)
        let changes = try VaultFilesystemSync.detectChanges(toolID: "json", vault: vault, workspace: root, baseline: baseline)
        XCTAssertEqual(changes.count, 1)
        XCTAssertEqual(changes[0].kind, .updated)
        XCTAssertEqual(changes[0].content, "{\"v\":2}")
    }

    func testVaultFilesystemMirrorsReferencedQuickNoteAttachments() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let workspace = root.appendingPathComponent("workspace")
        let payload = try NoteImagePayload(data: noteImageData())
        var vault = DocumentVault()
        let document = try vault.createDocument(toolID: "quickNote", name: "note.md", content: payload.attachment.markdown, parent: nil)
        XCTAssertTrue(vault.documents[0].content.contains(payload.attachment.path))
        try VaultFilesystemSync.sync(vault: vault, workspace: workspace, noteAttachments: [payload.attachment], readNoteAttachment: { _ in payload.data })
        let mirrored = workspace.appendingPathComponent("quick-notes")
            .appendingPathComponent("attachments", isDirectory: true)
            .appendingPathComponent((payload.attachment.path as NSString).lastPathComponent, isDirectory: false)
        XCTAssertTrue(FileManager.default.fileExists(atPath: mirrored.path))
        XCTAssertEqual(try Data(contentsOf: mirrored), payload.data)
        let previous = ["quickNote": VaultFilesystemSync.baseline(for:"quickNote",vault:vault)]
        _ = vault.delete(document)
        try VaultFilesystemSync.sync(vault: vault, workspace: workspace, previous:previous, noteAttachments: [], readNoteAttachment: { _ in Data() })
        // Unreferenced attachments cannot be silently destroyed by synchronization.
        XCTAssertTrue(FileManager.default.fileExists(atPath: mirrored.path))
        XCTAssertEqual(try Data(contentsOf:mirrored),payload.data)
    }

    func testVaultFilesystemSyncWritesAndRevealPath() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        var vault = DocumentVault()
        let folder = try vault.createFolder(toolID: "json", name: "api")
        let document = try vault.createDocument(toolID: "json", name: "sample.json", content: "{\n  \"ok\": true\n}", parent: folder)
        try VaultFilesystemSync.sync(vault: vault, workspace: root)
        let file = VaultFilesystemSync.entryURL(entryID: document, vault: vault, workspace: root)!
        XCTAssertEqual(try String(contentsOf: file, encoding: .utf8), "{\n  \"ok\": true\n}")
        XCTAssertTrue(FileManager.default.fileExists(atPath: VaultFilesystemSync.entryURL(entryID: folder, vault: vault, workspace: root)!.path))
        let previous = ["json":VaultFilesystemSync.baseline(for:"json",vault:vault)]
        _ = vault.delete(folder)
        try VaultFilesystemSync.sync(vault: vault, workspace: root,previous:previous)
        XCTAssertFalse(FileManager.default.fileExists(atPath: file.path))
    }

    func testTextDiffElectronRangesAndUnifiedPatch() throws {
        let result = try TextDiffEngine.compare("one\ntwo\n", "one\nthree\nplus\n")
        XCTAssertEqual(result.changed, 1); XCTAssertEqual(result.added, 1); XCTAssertEqual(result.removed, 0)
        XCTAssertEqual(result.segments, [
            TextDiffSegment(.change, left: NSRange(location: 5, length: 2), right: NSRange(location: 5, length: 4), wholeLine: false),
            TextDiffSegment(.insert, left: NSRange(location: NSNotFound, length: 0), right: NSRange(location: 10, length: 4), wholeLine: true)
        ])
        XCTAssertEqual(result.unified, "--- old\n+++ new\n@@ -1,3 +1,4 @@\n one\n-two\n+three\n+plus\n ")
        XCTAssertEqual(result.unifiedLines.map(\.kind), [.header, .header, .hunk, .removed, .added, .added])
        XCTAssertEqual(result.unifiedCharacters.filter { $0.kind == .changed }.count, 2)
    }
    func testTextDiffWhitespaceTrailingLinesAndBounds() throws {
        let whitespace = try TextDiffEngine.compare("one  two\n", "one two\n", ignoreWhitespace: true)
        XCTAssertTrue(whitespace.segments.isEmpty)
        XCTAssertTrue(whitespace.unified.contains("-one  two"))
        XCTAssertTrue(whitespace.unified.contains("+one two"))
        XCTAssertTrue(whitespace.unifiedCharacters.isEmpty)
        let inserted = try TextDiffEngine.compare("same\n", "same\nnew\n")
        XCTAssertTrue(inserted.segments.contains(TextDiffSegment(.insert, left: NSRange(location: NSNotFound, length: 0), right: NSRange(location: 5, length: 3), wholeLine: true)))
        let deleted = try TextDiffEngine.compare("same\nold\n", "same\n")
        XCTAssertTrue(deleted.segments.contains(TextDiffSegment(.delete, left: NSRange(location: 5, length: 3), right: NSRange(location: NSNotFound, length: 0), wholeLine: true)))
        XCTAssertEqual(try TextDiffEngine.compare("", "").unified, "")
        XCTAssertThrowsError(try TextDiffEngine.compare(String(repeating: "x", count: 500_001), ""))
        let long = try TextDiffEngine.compare(String(repeating: "a", count: 3_000), String(repeating: "b", count: 3_000))
        XCTAssertTrue(long.segments.first?.wholeLine == true)
        XCTAssertTrue(long.unifiedCharacters.isEmpty)
        var old = DraftRecord(); old.input = "left"; old.secondary = "right"
        var snapshot = WorkspaceSnapshot(); snapshot.drafts["textDiff"] = old
        let encoded = try WorkspaceRepository.encode(snapshot)
        XCTAssertEqual(try WorkspaceRepository.decode(encoded).drafts["textDiff"]?.input, "left")
        XCTAssertNil(try WorkspaceRepository.decode(encoded).drafts["textDiff"]?.textDiff)
        var options = TextDiffOptions(); options.display = .unified; options.highlight = .characters; options.ignoreWhitespace = true
        options.leftEditor = EditorViewState(location: 2, scrollY: 25)
        old.textDiff = options; snapshot.drafts["textDiff"] = old
        XCTAssertEqual(try WorkspaceRepository.decode(WorkspaceRepository.encode(snapshot)).drafts["textDiff"]?.textDiff, options)
    }

    func testReformatParsersAndLegacyWorkspace() throws {
        for type in [ReformatType.nginx, .java, .xml, .html, .json] {
            var request = JSONEngineRequest("reformat", input: type.sample)
            request.path = type.rawValue; request.indent = 4
            let output = try JSONEngine.evaluateLocally(request).value ?? ""
            XCTAssertTrue(output.contains("\n"), "\(type.title) should format onto multiple lines")
            XCTAssertTrue(output.utf8.count > type.sample.utf8.count / 2)
        }
        var old = DraftRecord(); old.mode = "XML / XHTML"; old.input = "<root><a/></root>"; old.output = "<root>\n  <a/>\n</root>"
        let options = ReformatOptions.migrating(old)
        XCTAssertEqual(options.type, .xml)
        XCTAssertEqual(options.fileSource, old.input)
        XCTAssertEqual(options.fileResult, old.output)
        let restored = ReformatOptions.restoringHistory(old)
        XCTAssertEqual(restored.input, old.output)
        XCTAssertEqual(restored.output, "")
        XCTAssertEqual(restored.reformat?.type, .xml)
    }
    func testReformatFileBoundariesAndHistory() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let valid = root.appendingPathComponent("server.conf")
        try ReformatType.nginx.sample.write(to: valid, atomically: true, encoding: .utf8)
        XCTAssertEqual(try ReformatEngine.readFile(valid), ReformatType.nginx.sample)
        let invalid = root.appendingPathComponent("invalid.conf")
        try Data([0xff, 0xfe]).write(to: invalid)
        XCTAssertThrowsError(try ReformatEngine.readFile(invalid))
        try Data(count: ReformatEngine.maximumInputBytes + 1).write(to: invalid)
        XCTAssertThrowsError(try ReformatEngine.readFile(invalid))
        var options = ReformatOptions(); options.type = .nginx; options.tab = .file
        options.fileName = "server.conf"; options.fileSource = ReformatType.nginx.sample; options.fileResult = "server {\n    listen 80;\n}"
        XCTAssertEqual(options.exportName, "server.conf")
        var record = DraftRecord(); record.reformat = options; record.output = options.fileResult
        let restored = ReformatOptions.restoringHistory(record)
        XCTAssertEqual(restored.reformat?.fileSource, options.fileSource)
        XCTAssertEqual(restored.reformat?.fileResult, options.fileResult)
        XCTAssertEqual(restored.reformat?.tab, .file)
        XCTAssertThrowsError(try JSONEngine.evaluateLocally(JSONEngineRequest("reformat", input: String(repeating: "a", count: ReformatEngine.maximumInputBytes + 1))))
    }
    func testReformatWorkerIsolation() async throws {
        for type in [ReformatType.nginx, .java, .xml, .html] {
            let output = try await ReformatEngine.format(type.sample, type: type)
            XCTAssertTrue(output.contains("\n"), "\(type.title) did not format through the isolated worker")
        }
    }

    private func noteImageData() throws -> Data {
        let context = CGContext(data: nil, width: 16, height: 8, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        context.setFillColor(CGColor(red: 0.1, green: 0.5, blue: 0.8, alpha: 1)); context.fill(CGRect(x: 0, y: 0, width: 16, height: 8))
        let output = NSMutableData(), image = context.makeImage()!
        let destination = CGImageDestinationCreateWithData(output, "public.png" as CFString, 1, nil)!
        CGImageDestinationAddImage(destination, image, nil)
        guard CGImageDestinationFinalize(destination) else { throw ToolError("Fixture image failed") }; return output as Data
    }
    func testNoteAttachmentInsertionMatchesElectron() throws {
        let markdown = "![image](attachments/pixel.png)"
        let first = NoteImageInsertion(content: "beforeafter", selection: NSRange(location: 6, length: 0), markdown: markdown)
        XCTAssertEqual(first.text, "\n" + markdown + "\n"); XCTAssertEqual(first.caret, 6 + markdown.utf16.count + 2)
        XCTAssertEqual(NoteImageInsertion(content: "before\nafter", selection: NSRange(location: 7, length: 0), markdown: markdown).text, markdown + "\n")
        XCTAssertEqual(NoteImageInsertion(content: "", selection: NSRange(location: 20, length: 40), markdown: markdown).range, NSRange(location: 0, length: 0))
        let selection = NoteImageInsertion(content: "😀 selected end", selection: NSRange(location: 3, length: 8), markdown: markdown)
        XCTAssertEqual(selection.applying(to: "😀 selected end"), "😀 \n" + markdown + "\n end")
        let consecutive = NoteImageInsertion(content: first.applying(to: "beforeafter"), selection: NSRange(location: first.caret, length: 0), markdown: markdown)
        XCTAssertEqual(consecutive.applying(to: first.applying(to: "beforeafter")), "before\n" + markdown + "\n" + markdown + "\nafter")
    }
    func testNoteImageValidationAndIndependentFiles() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let repository = NoteAttachmentRepository(workspace: root)
        let data = try noteImageData(), payload = try NoteImagePayload(data: data)
        XCTAssertEqual(payload.attachment.width, 16); XCTAssertEqual(payload.attachment.height, 8)
        XCTAssertTrue(NoteAttachment.isManagedPath(payload.attachment.path))
        XCTAssertFalse(NoteAttachment.isManagedPath(payload.attachment.path + "\n"))
        XCTAssertFalse(NoteAttachment.isManagedPath("attachments/../../image.png"))
        XCTAssertThrowsError(try NoteImagePayload(data: Data("not an image".utf8)))
        XCTAssertThrowsError(try NoteImagePayload(data: Data(count: NoteImagePayload.maximumBytes + 1)))
        try repository.write(payload); try repository.write(payload)
        let argumentDirectory = NoteAttachmentRepository(workspace: URL(fileURLWithPath: root.path))
        XCTAssertEqual(try argumentDirectory.read(payload.attachment), data)
        XCTAssertEqual(try repository.read(payload.attachment), data)
        XCTAssertEqual(try repository.thumbnail(payload.attachment).width, 16)
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: root.appendingPathComponent("attachments").path).count, 1)
        let file = root.appendingPathComponent(payload.attachment.path)
        XCTAssertEqual((try FileManager.default.attributesOfItem(atPath: file.path)[.posixPermissions] as? NSNumber)?.intValue, 0o600)
        try Data("corrupt".utf8).write(to: file)
        XCTAssertThrowsError(try repository.read(payload.attachment))
        try FileManager.default.removeItem(at: file)
        let external = root.appendingPathComponent("outside.png"); try data.write(to: external)
        try FileManager.default.createSymbolicLink(at: file, withDestinationURL: external)
        XCTAssertThrowsError(try repository.read(payload.attachment)); XCTAssertThrowsError(try repository.write(payload))
        XCTAssertEqual(try Data(contentsOf: external), data)
    }
    func testNoteAttachmentBackupRestoreAndFailureAtomicity() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let source = WorkspaceRepository(directory: root.appendingPathComponent("source")), target = WorkspaceRepository(directory: root.appendingPathComponent("target"))
        let image = try NoteImagePayload(data: noteImageData()); try source.attachmentRepository.write(image)
        var snapshot = WorkspaceSnapshot(); snapshot.noteAttachments = [image.attachment]
        snapshot.documents = [SavedDocument(toolID: "quickNote", title: "image.md", content: image.attachment.markdown)]
        try source.save(snapshot)
        XCTAssertNil(try source.load().attachmentData)
        let backup = try WorkspaceRepository.decode(source.backup(snapshot))
        XCTAssertEqual(backup.attachmentData?[image.attachment.path], image.data)
        let restored = try target.installBackup(backup)
        XCTAssertEqual(restored, snapshot); XCTAssertEqual(try target.load(), snapshot)
        XCTAssertEqual(try target.attachmentRepository.read(image.attachment), image.data)
        var broken = backup; broken.attachmentData?[image.attachment.path] = Data("corrupt".utf8)
        XCTAssertThrowsError(try target.installBackup(broken)); XCTAssertEqual(try target.load(), snapshot)
        broken = backup; broken.attachmentData = nil
        XCTAssertThrowsError(try target.installBackup(broken)); XCTAssertEqual(try target.load(), snapshot)
        var legacy = WorkspaceSnapshot(); legacy.documents = [SavedDocument(toolID: "quickNote", title: "old.md", content: "old")]
        XCTAssertEqual(try target.installBackup(legacy), legacy)
        // Restoring an older workspace retains image files required by a later undo/backup restore.
        XCTAssertEqual(try target.attachmentRepository.read(image.attachment), image.data)
        XCTAssertEqual(try target.installBackup(backup), snapshot)
    }
    func testNoteAttachmentExportCopiesAndMissingReferences() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let source = NoteAttachmentRepository(workspace: root.appendingPathComponent("source")), destination = root.appendingPathComponent("exports")
        try FileManager.default.createDirectory(at: destination, withIntermediateDirectories: true)
        let payload = try NoteImagePayload(data: noteImageData()); try source.write(payload)
        var vault = DocumentVault(documents: [SavedDocument(toolID: "quickNote", title: "图片.md", content: payload.attachment.markdown)])
        let copy = try vault.duplicate(vault.documents[0].id); _ = vault.delete(vault.documents[0].id)
        let content = vault.documents.first { $0.id == copy }!.content
        let exported = try source.exportDocument(name: "图片.md", content: content, attachments: [payload.attachment], to: destination)
        XCTAssertEqual(try String(contentsOf: exported.appendingPathComponent("图片.md"), encoding: .utf8), content)
        XCTAssertEqual(try Data(contentsOf: exported.appendingPathComponent(payload.attachment.path)), payload.data)
        let duplicate = try source.exportDocument(name: "图片.md", content: content, attachments: [payload.attachment], to: destination)
        XCTAssertNotEqual(exported, duplicate)
        XCTAssertThrowsError(try source.exportDocument(name: "missing.md", content: "![missing](attachments/missing.png)", attachments: [], to: destination))
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: destination.path).count, 2)
        let outside = root.appendingPathComponent("outside"); try FileManager.default.createDirectory(at: outside, withIntermediateDirectories: true)
        let unsafe = root.appendingPathComponent("unsafe"); try FileManager.default.createDirectory(at: unsafe, withIntermediateDirectories: true)
        try FileManager.default.createSymbolicLink(at: unsafe.appendingPathComponent("attachments"), withDestinationURL: outside)
        XCTAssertThrowsError(try NoteAttachmentRepository(workspace: unsafe).write(payload))
        XCTAssertTrue(try FileManager.default.contentsOfDirectory(atPath: outside.path).isEmpty)
    }
    func testMarkdownImageBlocksAndLiteralCode() throws {
        let path = "attachments/" + String(repeating: "a", count: 64) + ".png"
        let text = "before ![caption](" + path + ") after\n\n```md\n![literal](" + path + ")\n```"
        let blocks = try MarkdownDocument(text).blocks
        XCTAssertEqual(blocks.map(\.kind), ["paragraph", "image", "paragraph", "code"])
        XCTAssertEqual(blocks[1].text, "caption"); XCTAssertEqual(blocks[1].destination, path)
        XCTAssertEqual(MarkdownImageReference.parse("![a](<" + path + "> \"title\")").first?.path, path)
        XCTAssertEqual(MarkdownImageReference.managedPaths(in: text), [path])
        XCTAssertTrue(MarkdownImageReference.managedPaths(in: "```md\n![literal](attachments/example.png)\n```\n`![inline](attachments/inline.png)`\n\\![escaped](attachments/escaped.png)").isEmpty)
        XCTAssertEqual(try MarkdownDocument("`![inline](attachments/example.png)`").blocks.map(\.kind), ["paragraph"])
        XCTAssertThrowsError(try MarkdownDocument(String(repeating: "![a](x) ", count: 1025)))
        XCTAssertTrue(try MarkdownDocument("![remote](https://example.com/image.png)").blocks.contains { $0.kind == "image" })
    }
    private func jsonOperation(_ action: String, _ input: String, configure: (inout JSONEngineRequest) -> Void = { _ in }) throws -> JSONEngineReply {
        var request = JSONEngineRequest(action, input: input); configure(&request)
        return try JSONEngine.evaluateLocally(request)
    }
    func testQuickNoteAllQuickReplaceActionsAndSelection() throws {
        let cases: [(QuickNoteAction, String, String)] = [
            (.trim, " a \r\n b ", "a\nb"), (.removeBlankLines, " a \n\n b ", " a \n b "), (.removeTabs, "a\tb", "ab"),
            (.scientificToNormal, "1.25e3 -2.5e-2", "1250 -0.025"), (.normalToScientific, "1250", "1.25e+3"),
            (.thousandsToNormal, "1,234,567.5", "1234567.5"), (.normalToThousands, "1234567.5", "1,234,567.5"),
            (.underscoreToCamel, "hello_world", "helloWorld"), (.camelToUnderscore, "helloWorld", "hello_world"),
            (.uppercase, "aBc", "ABC"), (.lowercase, "aBc", "abc"), (.linesToComma, "a\n\nb", "a,b"),
            (.linesToSingleQuoted, "a\nb", "'a','b'"), (.linesToDoubleQuoted, "a\nb", "\"a\",\"b\""),
            (.commaToLines, "\"a\", b", "a\nb"), (.tabsToLines, "a\tb", "a\nb"), (.clearNewlines, "a\r\nb", "ab"),
            (.deduplicateLines, "a\na\nb", "a\nb"), (.deduplicateWithCount, "a\na\nb", "a\t2\nb\t1"),
            (.escape, "a\nb", "a\\nb"), (.unescape, "a\\nb", "a\nb"), (.reverseLines, "a\nb", "b\na"),
            (.sortAscending, "b\na", "a\nb"), (.sortDescending, "a\nb", "b\na")
        ]
        XCTAssertEqual(cases.count, QuickNoteAction.allCases.count)
        for (action, source, expected) in cases {
            let reply = try jsonOperation("quickReplace", source) { $0.path = action.rawValue }
            XCTAssertEqual(reply.value, expected, action.rawValue)
        }
        let selected = try jsonOperation("quickReplace", "😀 keep abc tail") { $0.path = "uppercase"; $0.selectionStart = 8; $0.selectionEnd = 11 }
        XCTAssertEqual(selected.value, "😀 keep ABC tail"); XCTAssertEqual(selected.match?.range, NSRange(location: 8, length: 3))
        XCTAssertThrowsError(try jsonOperation("quickReplace", "1e-100000000") { $0.path = "scientificToNormal" })
        XCTAssertThrowsError(try jsonOperation("quickReplace", "bad\\q") { $0.path = "unescape" })
    }
    func testQuickNoteListPrefixAndTextSemantics() throws {
        XCTAssertEqual(try jsonOperation("noteBullet", "one\ntwo\nthree") { $0.selectionStart = 1; $0.selectionEnd = 6 }.value, "- one\n- two\nthree")
        XCTAssertEqual(try jsonOperation("noteNumbered", "one\ntwo\nthree") { $0.selectionStart = 4; $0.selectionEnd = 9 }.value, "one\n1. two\n2. three")
        XCTAssertEqual(try jsonOperation("noteBullet", "") .value, "- ")
        XCTAssertEqual(try jsonOperation("formatXML", "<tool><name>Native</name></tool>").value?.contains("<name>Native</name>"), true)
    }
    func testQuickNoteOptionsDocumentCopiesAndLegacyWorkspace() throws {
        var legacy = WorkspaceSnapshot(); legacy.documents = [SavedDocument(toolID: "quickNote", title: "legacy.md", content: "# Hello")]
        legacy.documents[0].noteOptions = nil
        let old = try WorkspaceRepository.decode(WorkspaceRepository.encode(legacy))
        XCTAssertNil(old.documents[0].noteOptions); XCTAssertEqual(QuickNoteOptions().syntax, .markdown)
        var options = QuickNoteOptions(); options.fontName = "Monaco"; options.fontSize = 22; options.lineSpacing = 1.6; options.lineWrap = false; options.color = .purple; options.syntax = .python
        var vault = DocumentVault(documents: legacy.documents); vault.documents[0].noteOptions = options
        let copy = try vault.duplicate(vault.documents[0].id)
        XCTAssertEqual(vault.documents.first { $0.id == copy }?.noteOptions, options)
        var snapshot = WorkspaceSnapshot(), draft = DraftRecord(), workspace = QuickNoteWorkspaceOptions()
        workspace.findOpen = true; workspace.quickReplaceOpen = true; workspace.findQuery = "x"; workspace.regex = true
        draft.noteOptions = options; draft.noteWorkspace = workspace; snapshot.drafts["quickNote"] = draft; snapshot.documents = vault.documents
        XCTAssertEqual(try WorkspaceRepository.decode(WorkspaceRepository.encode(snapshot)), snapshot)
        snapshot.documents[0].noteOptions?.fontSize = 200
        XCTAssertThrowsError(try snapshot.validated())
        snapshot.documents = []; snapshot.drafts["quickNote"]?.noteOptions?.lineSpacing = 0
        XCTAssertThrowsError(try snapshot.validated())
        XCTAssertEqual(QuickNoteOptions.forDocument("notes.txt").syntax, .plain)
        XCTAssertEqual(QuickNoteOptions.forDocument("notes.MD").syntax, .markdown)
    }
    func testMarkdownTablesListsFencesAndBounds() throws {
        let source = "# Heading\n\n| Name | Count | Code |\n| :--- | ---: | :---: |\n| **A** | 2 | `a|b` |\n| escaped\\|pipe | 3 | test |\n\n1. First\n- [x] Done\n  - [ ] Next\n> Quote\n\n~~~swift\n| not | a table |\n~~~\n\n[Link](https://example.com)"
        let blocks = try MarkdownDocument(source).blocks
        let table = blocks.first { $0.kind == "table" }!
        XCTAssertEqual(table.alignments, ["left", "right", "center"])
        XCTAssertEqual(table.cells[1], ["**A**", "2", "`a|b`"])
        XCTAssertEqual(table.cells[2][0], "escaped|pipe")
        XCTAssertEqual(blocks.filter { $0.kind == "list" }.map(\.marker), ["1.", "•", "•"])
        XCTAssertEqual(blocks.filter { $0.checked != nil }.map(\.checked), [true, false])
        XCTAssertEqual(blocks.first { $0.kind == "code" }?.language, "swift")
        XCTAssertEqual(blocks.first { $0.kind == "code" }?.text, "| not | a table |")
        XCTAssertEqual(try MarkdownDocument("Title\n===\n\n---").blocks.map(\.kind), ["heading", "divider"])
        XCTAssertEqual(try MarkdownDocument("a | b\nwrong | divider").blocks.first?.kind, "paragraph")
        XCTAssertThrowsError(try MarkdownDocument(String(repeating: "a", count: 2 * 1024 * 1024 + 1)))
        XCTAssertThrowsError(try MarkdownDocument(String(repeating: "\n", count: 20_001)))
        XCTAssertThrowsError(try MarkdownDocument(String(repeating: "a|", count: 10_001) + "\n" + String(repeating: "---|", count: 10_001)))
    }
    func testJSONNativeFormattingOrderAndDuplicateKeys() throws {
        let input = #"{"z":{"B":1,"a":2},"A":0}"#
        XCTAssertEqual(try jsonOperation("compress", input).value, input)
        XCTAssertEqual(try jsonOperation("format", #"{"name":"MooTool","items":[1,2]}"#).value,
                       "{\n  \"name\": \"MooTool\",\n  \"items\": [\n    1,\n    2\n  ]\n}")
        XCTAssertEqual(try jsonOperation("advanced", input) { $0.sortKeys = true; $0.ignoreCase = true }.value,
                       "{\n  \"A\": 0,\n  \"z\": {\n    \"a\": 2,\n    \"B\": 1\n  }\n}")
        XCTAssertEqual(try jsonOperation("duplicates", #"{"a":1,"A":2,"child":{"x":1,"\u0078":2}}"#) { $0.ignoreCase = true }.value,
                       #"["$.A","$.child.x"]"#)
        XCTAssertThrowsError(try jsonOperation("advanced", #"{"a":1,"a":2}"#))
        XCTAssertEqual(try jsonOperation("advanced", #"{"a":1,"a":2}"#) { $0.checkDuplicateKeys = false }.value, "{\n  \"a\": 2\n}")
        XCTAssertThrowsError(try jsonOperation("format", "[1,]"))
        XCTAssertThrowsError(try jsonOperation("format", String(repeating: "[", count: 130) + "0" + String(repeating: "]", count: 130)))
    }
    func testNativePreferenceDomainRouting() {
        XCTAssertNil(Product.preferenceSuiteName(bundleIdentifier: Product.bundleID, testDirectory: nil))
        XCTAssertEqual(Product.preferenceSuiteName(bundleIdentifier: "unbundled", testDirectory: nil), Product.bundleID)
        let a = Product.preferenceSuiteName(bundleIdentifier: Product.bundleID, testDirectory: "/tmp/test-native-a")
        XCTAssertEqual(a, Product.preferenceSuiteName(bundleIdentifier: nil, testDirectory: "/tmp/test-native-a"))
        XCTAssertNotEqual(a, Product.preferenceSuiteName(bundleIdentifier: Product.bundleID, testDirectory: "/tmp/test-native-b"))
        XCTAssertTrue(a?.hasPrefix(Product.bundleID + ".acceptance.") == true)
    }
    func testJSONWorkerLargeDocumentAndInputLimits() async throws {
        let source = "[" + (0..<2500).map { "{\"index\":\($0)}" }.joined(separator: ",") + "]"
        var query = JSONEngineRequest("query", input: source)
        query.path = "$[2499].index"
        let result = try await JSONEngine.execute(query, timeout: 10)
        XCTAssertEqual(result.value, "2499")
        let oversized = JSONEngineRequest("validate", input: String(repeating: "a", count: 10 * 1024 * 1024 + 1))
        XCTAssertThrowsError(try JSONEngine.evaluateLocally(oversized))
        do {
            _ = try await JSONEngine.execute(oversized, timeout: 10)
            XCTFail("Oversized JSON reached a successful worker output")
        } catch {
            XCTAssertTrue(error is ToolError)
        }
    }
    func testJSONNativePathsMatchElectronQueries() throws {
        let input = #"{"store":{"books":[{"title":"One","price":8},{"title":"Two","price":12},{"title":"Three","price":5}]},"a/b":{"~":false},"empty":[],"nil":null}"#
        XCTAssertEqual(try jsonOperation("query", input) { $0.path = "$.store.books[1].title" }.value, #""Two""#)
        XCTAssertEqual(try jsonOperation("query", input) { $0.path = "$.store.books[*].title" }.value, "[\n  \"One\",\n  \"Two\",\n  \"Three\"\n]")
        XCTAssertEqual(try jsonOperation("query", input) { $0.path = "$..price" }.value, "[\n  8,\n  12,\n  5\n]")
        XCTAssertEqual(try jsonOperation("query", input) { $0.path = "$.store.books[?(@.price < 10 && @.title !== 'Three')].title" }.value, "[\n  \"One\"\n]")
        XCTAssertEqual(try jsonOperation("query", input) { $0.path = "$.store.books[0:2].title" }.count, 2)
        XCTAssertEqual(try jsonOperation("query", input) { $0.path = "$.store.books[0,2].title" }.count, 2)
        XCTAssertEqual(try jsonOperation("query", input) { $0.path = "/a~1b/~0" }.value, "false")
        XCTAssertEqual(try jsonOperation("query", input) { $0.path = "$.nil" }.value, "null")
        XCTAssertEqual(try jsonOperation("query", input) { $0.path = "$.empty" }.value, "[]")
        XCTAssertEqual(try jsonOperation("query", input) { $0.path = "$.missing" }.value, "undefined")
        XCTAssertThrowsError(try jsonOperation("query", input) { $0.path = "/bad~2pointer" })
        XCTAssertThrowsError(try jsonOperation("query", input) { $0.path = "$.store.books[?(@.constructor.constructor('return process')())]" })
    }
    func testXMLValidationRejectsLargeMalformedLocalInput() throws {
        let invalid = "<note " + String(repeating:" attribute",count:8192) + " broken='"
        XCTAssertThrowsError(try jsonOperation("xmlToJson",invalid))
        XCTAssertThrowsError(try jsonOperation("xmlToJson","<note>"+String(repeating:"<item>",count:8000)))
        let value=try jsonOperation("xmlToJson","<note id=\"12\"><title>safe &amp; local</title></note>").value!
        XCTAssertTrue(value.contains("safe & local"))
    }
    func testJSONNativeXMLAndJavaConversions() throws {
        let xml = try jsonOperation("jsonToXml", #"{"name":"MooTool & <native>","enabled":true}"#).value!
        XCTAssertTrue(xml.contains("<name>MooTool &amp; &lt;native&gt;</name>"))
        let value = try jsonOperation("xmlToJson", "<tool enabled=\"true\"><name>MooTool</name><item>1</item><item>2</item></tool>").value!
        let parsed = try JSONSerialization.jsonObject(with: Data(value.utf8)) as! [String: Any]
        let tool = parsed["tool"] as! [String: Any]
        XCTAssertEqual(tool["@_enabled"] as? Bool, true); XCTAssertEqual(tool["item"] as? [Int], [1,2])
        XCTAssertThrowsError(try jsonOperation("xmlToJson", "<a><b></a>"))
        XCTAssertThrowsError(try jsonOperation("xmlToJson", "<!DOCTYPE x [<!ENTITY test SYSTEM 'file:///etc/hosts'>]><x>&test;</x>"))
        XCTAssertEqual(try jsonOperation("beanToJson", "public class User { private String name; private int age; private List<String> tags; }").value,
                       "{\n  \"name\": \"\",\n  \"age\": 0,\n  \"tags\": []\n}")
        let java = try jsonOperation("jsonToBean", #"{"class":1,"a-b":"one","a_b":"two","profile":{"active":true},"profiles":[{"id":1}],"mixed":[1,"a"]}"#) { $0.className = "ToolConfig" }.value!
        XCTAssertTrue(java.contains("import java.util.List;")); XCTAssertTrue(java.contains("private Long classValue;"))
        XCTAssertTrue(java.contains("private String a_b2;")); XCTAssertTrue(java.contains("public static class Profile2"))
        XCTAssertTrue(java.contains("List<Object> mixed")); XCTAssertTrue(java.hasSuffix("}"))
        let reserved = try jsonOperation("jsonToBean", #"{"string":{"text":"ok"},"list":[1,2],"object":{"list":{"id":1}}}"#) { $0.className = "List" }.value!
        XCTAssertTrue(reserved.contains("public class List2")); XCTAssertTrue(reserved.contains("public static class String2"))
        XCTAssertTrue(reserved.contains("private List<Long> list;")); XCTAssertTrue(reserved.contains("public static class List3"))
        XCTAssertThrowsError(try jsonOperation("jsonToBean", "[]"))
    }
    func testJSONNativeEscapesAndKeyValueSwap() throws {
        let input = "hello\n\t\"你好😀\"\\"
        let escaped = try jsonOperation("escape", input).value!
        XCTAssertEqual(try jsonOperation("unescape", escaped).value, input)
        let text = try jsonOperation("escapeText", "one\ntwo\t\\").value!
        XCTAssertEqual(try jsonOperation("unescapeText", text).value, "one\ntwo\t\\")
        XCTAssertThrowsError(try jsonOperation("unescape", "{}"))
        let result = try jsonOperation("swap", #"{"first":"one","second":2,"nested":{"x":"y"},"safe":"__proto__"}"#).value!
        let value = try JSONSerialization.jsonObject(with: Data(result.utf8)) as! [String: Any]
        XCTAssertEqual(value["one"] as? String, "first"); XCTAssertEqual(value["__proto__"] as? String, "safe")
    }
    func testJSONNativeFindReplaceUnicodeAndFlags() throws {
        let input = "😀 One one stone\nTWO 123"
        let reply = try jsonOperation("find", input) { $0.query = "one"; $0.wholeWord = true }
        XCTAssertEqual(reply.count, 2); XCTAssertEqual(reply.matches?.first?.range, NSRange(location: 3, length: 3))
        XCTAssertEqual(try jsonOperation("find", input) { $0.query = "one"; $0.matchCase = true; $0.wholeWord = true }.count, 1)
        XCTAssertEqual(try jsonOperation("replaceAll", input) { $0.query = "one"; $0.wholeWord = true; $0.replacement = "new" }.value, "😀 new new stone\nTWO 123")
        XCTAssertEqual(try jsonOperation("replaceAll", "item12 item34") { $0.query = #"item(\d+)"#; $0.regex = true; $0.replacement = #"$1\n"# }.value, "12\n 34\n")
        XCTAssertEqual(try jsonOperation("find", "abc") { $0.query = "(?=a)"; $0.regex = true }.count, 0)
        XCTAssertThrowsError(try jsonOperation("find", input) { $0.query = "["; $0.regex = true })
        XCTAssertEqual(try jsonOperation("find", "a b a") { $0.query = "a"; $0.selectionStart = 0; $0.selectionEnd = 0; $0.forward = false }.match?.start, 4)
    }
    func testJSONNativeOptionsLegacyAndBackup() throws {
        let legacy = try JSONDecoder().decode(JSONOptions.self, from: Data(#"{"indent":4,"sortKeys":true,"showsTree":true}"#.utf8))
        XCTAssertEqual(legacy.indent, 4); XCTAssertTrue(legacy.sortKeys); XCTAssertTrue(legacy.checkDuplicateKeys); XCTAssertNil(legacy.inspectorOpen)
        var snapshot = WorkspaceSnapshot(), draft = DraftRecord(), options = JSONOptions()
        options.inspectorOpen = true; options.wrapLines = false; options.findQuery = "name"; options.replacement = "title"; options.regex = true; options.ignoreCase = true
        draft.json = options; snapshot.drafts["json"] = draft
        XCTAssertEqual(try WorkspaceRepository.decode(WorkspaceRepository.encode(snapshot)), snapshot)
        options.className = String(repeating: "a", count: 241); draft.json = options; snapshot.drafts["json"] = draft
        XCTAssertThrowsError(try snapshot.validated())
    }
    func testJSONWorkerTimeoutCancellationAndIsolation() async throws {
        var request = JSONEngineRequest("find", input: String(repeating: "a", count: 20000) + "!")
        request.regex = true; request.query = "(a+)+$"
        do { _ = try await JSONEngine.execute(request, timeout: 0.15); XCTFail("Pathological regular expression did not stop") } catch {}
        let task = Task { try await JSONEngine.execute(request) }
        try await Task.sleep(for: .milliseconds(40)); task.cancel()
        do { _ = try await task.value; XCTFail("Worker did not cancel") } catch is CancellationError {} catch { XCTFail("Cancellation did not propagate: \(error)") }
        let normal = try await JSONEngine.execute(JSONEngineRequest("compress", input: #"{ "name": "MooTool" }"#))
        XCTAssertEqual(normal.value, #"{"name":"MooTool"}"#)
    }
    func testVaultHierarchyMutationsAndIdentity() throws {
        var vault = DocumentVault()
        let folder = try vault.createFolder(toolID: "json", name: "API")
        let nested = try vault.createFolder(toolID: "json", name: "Responses", parent: folder)
        let file = try vault.createDocument(toolID: "json", name: "data.json", content: "{\"a\":1}", parent: nested)
        XCTAssertEqual(vault.path(of: file), "API/Responses/data.json")
        XCTAssertEqual(vault.ancestors(of: file), [folder, nested])
        try vault.rename(folder, to: "接口")
        XCTAssertEqual(vault.path(of: file), "接口/Responses/data.json")
        try vault.move(nested, to: nil)
        XCTAssertEqual(vault.path(of: file), "Responses/data.json")
        let duplicate = try vault.duplicate(file)
        XCTAssertNotEqual(file, duplicate)
        XCTAssertEqual(vault.name(of: duplicate), "data (2).json")
        XCTAssertEqual(vault.documents.first { $0.id == duplicate }?.content, "{\"a\":1}")
        let removed = vault.delete(nested)
        XCTAssertEqual(removed, Set([nested, file, duplicate]))
        XCTAssertEqual(vault.folders.map(\.id), [folder]); XCTAssertTrue(vault.documents.isEmpty)
        try vault.validate()
    }
    func testVaultRejectsCyclesConflictsAndForeignParents() throws {
        var vault = DocumentVault()
        let root = try vault.createFolder(toolID: "json", name: "root")
        let child = try vault.createFolder(toolID: "json", name: "child", parent: root)
        let note = try vault.createFolder(toolID: "quickNote", name: "notes")
        let file = try vault.createDocument(toolID: "json", name: "Data.json", parent: root)
        let before = vault.folders
        XCTAssertThrowsError(try vault.move(root, to: child))
        XCTAssertThrowsError(try vault.move(root, to: root))
        XCTAssertEqual(vault.folders, before)
        XCTAssertThrowsError(try vault.move(file, to: note))
        XCTAssertThrowsError(try vault.createDocument(toolID: "json", name: "data.JSON", parent: root))
        XCTAssertThrowsError(try vault.createFolder(toolID: "json", name: "Data.json", parent: root))
        XCTAssertThrowsError(try vault.rename(file, to: "child"))
        for name in ["", "..", "../escape", "a/b", "a\\b", "a:b", "a\nname", "\u{0}"] { XCTAssertThrowsError(try DocumentVault.validName(name)) }
        var corrupt = vault; corrupt.folders[0].parentID = child; XCTAssertThrowsError(try corrupt.validate())
        corrupt = vault; corrupt.documents[0].parentID = UUID(); XCTAssertThrowsError(try corrupt.validate())
        corrupt = vault; corrupt.folders[0].id = file; XCTAssertThrowsError(try corrupt.validate())
        var deep = DocumentVault(); var parent: UUID?
        for i in 0..<64 { parent = try deep.createFolder(toolID: "json", name: "level\(i)", parent: parent) }
        XCTAssertThrowsError(try deep.createFolder(toolID: "json", name: "too-deep", parent: parent))
    }
    func testVaultSearchSortAndExpansion() throws {
        var vault = DocumentVault()
        let folder = try vault.createFolder(toolID: "json", name: "API")
        let first = try vault.createDocument(toolID: "json", name: "item2.json", content: "中文 needle", parent: folder)
        let second = try vault.createDocument(toolID: "json", name: "item10.json", content: "other", parent: folder)
        _ = try vault.createDocument(toolID: "quickNote", name: "needle.md", content: "private")
        var preferences = VaultPreferences()
        XCTAssertEqual(vault.rows(toolID: "json", preferences: preferences).map(\.id), [folder])
        preferences.expanded = [folder]
        XCTAssertEqual(vault.rows(toolID: "json", preferences: preferences).map(\.id), [folder, first, second])
        preferences.query = "NEEDLE"; preferences.expanded = []
        XCTAssertEqual(vault.rows(toolID: "json", preferences: preferences).map(\.id), [folder, first])
        preferences.includeContent = false
        XCTAssertTrue(vault.tree(toolID: "json", preferences: preferences).isEmpty)
        preferences.query = "API"
        XCTAssertEqual(vault.rows(toolID: "json", preferences: preferences).map(\.id), [folder, first, second])
        preferences.query = " "
        XCTAssertEqual(vault.rows(toolID: "json", preferences: preferences).map(\.id), [folder])
        preferences.query = ""; preferences.sort = .modified; preferences.expanded = [folder]
        vault.documents[0].modified = Date(timeIntervalSince1970: 1); vault.documents[1].modified = Date(timeIntervalSince1970: 2)
        XCTAssertEqual(vault.rows(toolID: "json", preferences: preferences).map(\.id), [folder, second, first])
    }
    func testVaultBatchImportIsAtomicAndPreservesPaths() throws {
        var vault = DocumentVault()
        let items = [DocumentImportItem(relativePath: "folder/a.json", content: "{}"), DocumentImportItem(relativePath: "folder/a.json", content: "[1]"), DocumentImportItem(relativePath: "folder/sub/b.json", content: "invalid draft is retained")]
        let ids = try vault.importDocuments(items, toolID: "json")
        XCTAssertEqual(ids.count, 3)
        XCTAssertEqual(vault.path(of: ids[0]), "folder/a.json")
        XCTAssertEqual(vault.path(of: ids[1]), "folder/a (2).json")
        XCTAssertEqual(vault.path(of: ids[2]), "folder/sub/b.json")
        let beforeFiles = vault.documents, beforeFolders = vault.folders
        XCTAssertThrowsError(try vault.importDocuments([DocumentImportItem(relativePath: "okay.json", content: "{}"), DocumentImportItem(relativePath: "../escape.json", content: "{}")] , toolID: "json"))
        XCTAssertEqual(vault.documents, beforeFiles); XCTAssertEqual(vault.folders, beforeFolders)
        XCTAssertThrowsError(try vault.importDocuments([DocumentImportItem(relativePath: "/absolute.json", content: "{}")], toolID: "json"))
        XCTAssertThrowsError(try vault.importDocuments(Array(repeating: DocumentImportItem(relativePath: "a.json", content: ""), count: 501), toolID: "json"))
    }
    func testVaultImportReaderUsesOnlySelectedUTF8Files() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let nested = directory.appendingPathComponent("选中的文档/sub")
        try FileManager.default.createDirectory(at: nested, withIntermediateDirectories: true)
        try Data("\u{FEFF}{\"中文\":true}".utf8).write(to: nested.appendingPathComponent("data.json"))
        try Data("# Note".utf8).write(to: nested.appendingPathComponent("note.md"))
        try Data("hidden".utf8).write(to: nested.appendingPathComponent(".hidden.json"))
        let outside = directory.appendingPathComponent("outside.json"); try Data("outside".utf8).write(to: outside)
        try FileManager.default.createSymbolicLink(at: nested.appendingPathComponent("link.json"), withDestinationURL: outside)
        let items = try DocumentImportReader.read([nested.deletingLastPathComponent()], toolID: "json")
        XCTAssertEqual(items.count, 1); XCTAssertEqual(items[0].relativePath, "选中的文档/sub/data.json")
        XCTAssertEqual(items[0].content, "{\"中文\":true}")
        XCTAssertThrowsError(try DocumentImportReader.read([nested.appendingPathComponent("link.json")], toolID: "json"))
        try Data([0xff, 0xfe, 0xff]).write(to: nested.appendingPathComponent("bad.json"))
        XCTAssertThrowsError(try DocumentImportReader.read([nested], toolID: "json"))
        let notes = try DocumentImportReader.read([nested], toolID: "quickNote")
        XCTAssertEqual(notes.count, 1); XCTAssertEqual(notes[0].content, "# Note")
    }
    func testEditorStateClampingAndVaultBackupCompatibility() throws {
        let clamped = EditorViewState(location: Int.max, length: Int.max, scrollX: -.infinity, scrollY: -1).clamped(toUTF16Length: 6)
        XCTAssertEqual(clamped, EditorViewState(location: 6))
        XCTAssertEqual(EditorViewState(location: -2, length: 8).clamped(toUTF16Length: 3), EditorViewState(location: 0, length: 3))
        var legacy = WorkspaceSnapshot(); legacy.documents = [SavedDocument(toolID: "json", title: "Legacy", content: "{}")]
        let oldData = try WorkspaceRepository.encode(legacy)
        XCTAssertFalse(String(decoding: oldData, as: UTF8.self).contains("vaultPreferences"))
        XCTAssertEqual(try WorkspaceRepository.decode(oldData), legacy)
        let folder = DocumentFolder(toolID: "json", name: "Folder")
        legacy.folders = [folder]; legacy.documents[0].parentID = folder.id
        legacy.documents[0].inputEditor = EditorViewState(location: 1, scrollY: 400)
        var preference = VaultPreferences(); preference.selectedEntryID = legacy.documents[0].id; preference.expanded = [folder.id]
        legacy.vaultPreferences = ["json": preference]
        legacy.scratchDrafts = ["json": DraftRecord()]
        XCTAssertEqual(try WorkspaceRepository.decode(WorkspaceRepository.encode(legacy)), legacy)
        legacy.documents[0].parentID = UUID(); XCTAssertThrowsError(try legacy.validated())
    }
    func testCatalogMatchesElectronToolIDs() {
        let ids = ["mootool", "quickNote", "textDiff", "reformat", "json", "java", "ymlProperties", "protobuf", "variables", "http", "host", "net", "uaParse", "encode", "crypto", "regex", "cron", "qrCode", "timeConvert", "messageBoard", "translation", "calculator", "colorBoard", "image", "pdf", "hardware"]
        XCTAssertEqual(Catalog.tools.map(\.id), ids)
        XCTAssertEqual(Set(Catalog.tools.map(\.id)).count, 26)
        XCTAssertTrue(Catalog.tool("json").matches("JSONPATH"))
        XCTAssertEqual(Catalog.tool("missing").id, "mootool")
        XCTAssertTrue(Product.dataDirectory.path.hasSuffix(Product.bundleID))
        XCTAssertFalse(Product.bundleID.contains("electron"))
    }
    func testJSONScalarsAndEscapedStrings() throws {
        for input in ["null", "true", "42", "\"hello\"", "[]", "{}"] { XCTAssertEqual(try TextServices.json(input, pretty: false), input) }
        XCTAssertThrowsError(try TextServices.json("{bad"))
        XCTAssertEqual(try TextServices.json("{\"z\":2,\"a\":\"你好\"}", pretty: false), "{\"a\":\"你好\",\"z\":2}")
    }
    func testJSONPathAndPointer() throws {
        let input = #"{"users":[{"name":"周"}],"a/b":{"~key":null}}"#
        XCTAssertEqual(try TextServices.jsonPath(input, path: "$.users[0].name"), "\"周\"")
        XCTAssertEqual(try TextServices.jsonPath(input, path: "/a~1b/~0key"), "null")
        XCTAssertThrowsError(try TextServices.jsonPath(input, path: "$.users[2]"))
        XCTAssertThrowsError(try TextServices.jsonPath(input, path: "$..name"))
        XCTAssertThrowsError(try TextServices.jsonPath(input, path: "/users/00"))
        XCTAssertThrowsError(try TextServices.jsonPath(input, path: "/a~2b"))
        XCTAssertEqual(try TextServices.jsonPath(input, path: ""), try TextServices.json(input))
    }
    func testJSONStructureTypesPathsAndLimits() throws {
        let input = #"{"a/b":{"~key":true,"":1},"array":[null,"中文",{}],"number":0}"#
        let tree = try JSONStructure(input)
        XCTAssertEqual(tree.root.kind, "Object"); XCTAssertEqual(tree.nodeCount, 9); XCTAssertEqual(tree.maxDepth, 2)
        func nodes(_ node: JSONTreeNode) -> [JSONTreeNode] { [node] + (node.children ?? []).flatMap(nodes) }
        let all = nodes(tree.root)
        XCTAssertEqual(Set(all.map(\.id)).count, 9)
        XCTAssertEqual(all.first { $0.pointer == "/a~1b/~0key" }?.kind, "Boolean")
        XCTAssertEqual(all.first { $0.pointer == "/a~1b/" }?.kind, "Number")
        XCTAssertEqual(all.first { $0.pointer == "/array/0" }?.kind, "Null")
        for node in all { _ = try TextServices.jsonPath(input, path: node.pointer) }
        let special = #"{"0":{"a/b":true,"quote\"'key":1,"bracket[0]":2,"line\nkey":3},"array":[false]}"#
        let specialNodes = nodes(try JSONStructure(special).root)
        XCTAssertEqual(specialNodes.first { $0.pointer == "/0" }?.queryPath, #"$["0"]"#)
        XCTAssertEqual(specialNodes.first { $0.pointer == "/array/0" }?.queryPath, "$.array[0]")
        for node in specialNodes {
            var request = JSONEngineRequest("query", input: special); request.path = node.queryPath
            let value = try JSONEngine.evaluateLocally(request).value!
            XCTAssertEqual(try TextServices.json(value), try TextServices.jsonPath(special, path: node.pointer))
        }
        XCTAssertEqual(try JSONStructure("false").root.summary, "false")
        XCTAssertEqual(try JSONStructure("1").root.kind, "Number")
        XCTAssertThrowsError(try JSONStructure(input, nodeLimit: 3))
        XCTAssertThrowsError(try JSONStructure(input, depthLimit: 1))
        XCTAssertThrowsError(try JSONStructure("bad JSON"))
    }
    func testJSONFormattingOptionsPreserveStringContent() throws {
        let input = #"{"z":{"line":"    spaces\n  next"},"a":true}"#
        let result = try TextServices.json(input, sorted: true, indent: 4)
        XCTAssertTrue(result.contains("\n    \"a\"")); XCTAssertTrue(result.contains("\n        \"line\""))
        XCTAssertEqual(try TextServices.json(result, pretty: false), try TextServices.json(input, pretty: false))
        XCTAssertThrowsError(try TextServices.json(input, indent: 3))
    }
    func testEncodingRoundTrips() throws {
        let text = "你好 🌍 &<>\"' /?=+#\n"
        XCTAssertEqual(try TextServices.encode("foo", format: "Base32", decode: false), "MZXW6===")
        for format in ["Base64", "Base32", "URL", "Hex", "Unicode", "HTML"] {
            XCTAssertEqual(try TextServices.encode(TextServices.encode(text, format: format, decode: false), format: format, decode: true), text, format)
        }
        XCTAssertEqual(try TextServices.encode("&#x1F600;&#39;", format: "HTML", decode: true), "😀'")
        XCTAssertThrowsError(try TextServices.encode("zz", format: "Hex", decode: true))
        XCTAssertThrowsError(try TextServices.encode("a", format: "Hex", decode: true))
        XCTAssertThrowsError(try TextServices.encode("%xx", format: "URL", decode: true))
        XCTAssertThrowsError(try TextServices.encode("%%%", format: "Base64", decode: true))
    }
    func testKnownDigests() throws {
        XCTAssertEqual(try TextServices.digest("abc", algorithm: "SHA-256"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad")
        XCTAssertEqual(try TextServices.digest("abc", algorithm: "MD5"), "900150983cd24fb0d6963f7d28e17f72")
        XCTAssertEqual(try TextServices.digest("abc", algorithm: "SM3"), "66c7f0f462eeedd9d1f2d46bdc10e4e24167c4875cf2f7a2297da02b8f4ba8e0")
        XCTAssertEqual(try TextServices.digest("The quick brown fox jumps over the lazy dog", algorithm: "HMAC-SHA256", key: "key"), "f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8")
    }
    func testRSACryptoRoundTrip() throws {
        let pair = try CryptoServices.rsaGenerateKeyPair(bits: 2048)
        let cipher = try CryptoServices.rsaEncrypt("MooTool Native", publicKeyBase64: pair.publicKey)
        XCTAssertEqual(try CryptoServices.rsaDecrypt(cipher, privateKeyBase64: pair.privateKey), "MooTool Native")
        let signature = try CryptoServices.rsaSign("payload", privateKeyBase64: pair.privateKey)
        XCTAssertEqual(try CryptoServices.rsaVerify("payload", signatureBase64: signature, publicKeyBase64: pair.publicKey), "验签通过")
        XCTAssertThrowsError(try CryptoServices.rsaVerify("tampered", signatureBase64: signature, publicKeyBase64: pair.publicKey))
        let privateCipher = try CryptoServices.rsaPrivateEncrypt("moo", privateKeyBase64: pair.privateKey)
        XCTAssertEqual(try CryptoServices.rsaPublicDecrypt(privateCipher, publicKeyBase64: pair.publicKey), "moo")
        let rsaPublic = "MFwwDQYJKoZIhvcNAQEBBQADSwAwSAJBAJxmdw437OuNcTuW2QmB3cZe5qFnn9z0BgzoKsxkFaIimxjbAUe92yHU/N4xIB4cNWooh5FkbeOmF1u0Q8fALskCAwEAAQ=="
        XCTAssertEqual(try CryptoServices.rsaPublicDecrypt("cuK3mq7ZcgMh52MA2firzCp1+EvvtOPOxFz06wvpRVHpnRzW3DfALV40AED1goAqoqQHa73TwWc2+HWMfaYliQ==", publicKeyBase64: rsaPublic), "moo")
    }
    func testSM2ElectronFixtures() throws {
        let sm2Public = "BKIlVD33k3zQPoXMFwbYCNlxMYbXkWuGTH95zjETCIP+sRSvl4776aFm2OQbJZUq/KGws7Og5M0kijj+AKlIPrM="
        let sm2Private = "gLwDampri1xBKCTE3NiipyOneBMZ/QxntuSCNoOYlqk="
        let cipher = "TBZTzJ/HFo1vuyucFmkDcwswEE9cDfPWsD6H22zmvYa1DQtqbkilfn6tlmgmGwfx0Aobx4S2leIFaYvgP9qpXHIyZLninIh/nMsiCV73AXyUd2WFR60T7gSv00x5rUXcpeUH"
        XCTAssertEqual(try CryptoServices.sm2Decrypt(cipher, privateKeyBase64: sm2Private), "moo")
        XCTAssertEqual(try CryptoServices.sm2Verify("moo", signatureBase64: "MEQCIBsBrgCe5e7uTx9g5lvc8/d+IMqKc4IZ8F6yQBpAEMytAiAwm32c1OVmneoL/li0abLEaB29bXHvK7TMHwas2UnL3w==", publicKeyBase64: sm2Public), "验签通过")
        let pair = try CryptoServices.sm2GenerateKeyPair()
        let encrypted = try CryptoServices.sm2Encrypt("moo", publicKeyBase64: pair.publicKey)
        XCTAssertEqual(try CryptoServices.sm2Decrypt(encrypted, privateKeyBase64: pair.privateKey), "moo")
    }
    func testSM2EntropyIsNativeAndFailureIsClosed() throws {
        XCTAssertThrowsError(try SM2JSCrypto.generateKeyPair(language:.enUS,random:{_ in nil}))
        var refuse=false
        var requests:[Int]=[]
        let (context,sm2)=try SM2JSCrypto.runtime(language:.enUS,random:{ count in
            requests.append(count)
            return refuse ? nil : SM2JSCrypto.systemRandom(count)
        })
        let initialized=requests.count
        let first=sm2.invokeMethod("generateKeyPairHex",withArguments:[])
        XCTAssertNotNil(first?.toDictionary())
        XCTAssertNil(context.exception)
        XCTAssertGreaterThan(requests.count,initialized,"every key generation must make a fresh native entropy request")
        refuse=true
        _=sm2.invokeMethod("generateKeyPairHex",withArguments:[])
        XCTAssertNotNil(context.exception,"failure after successful initialization must not fall back to a cached PRNG")
    }
    func testSM2RejectsMalformedAndTamperedData() throws {
        let pair=try CryptoServices.sm2GenerateKeyPair(), second=try CryptoServices.sm2GenerateKeyPair()
        XCTAssertNotEqual(pair.privateKey,second.privateKey)
        let plain="合成 sample"
        let a=try CryptoServices.sm2Encrypt(plain,publicKeyBase64:pair.publicKey)
        let b=try CryptoServices.sm2Encrypt(plain,publicKeyBase64:pair.publicKey)
        XCTAssertNotEqual(a,b)
        XCTAssertEqual(try CryptoServices.sm2Decrypt(a,privateKeyBase64:pair.privateKey),plain)
        var altered=Data(base64Encoded:a)!;altered[altered.startIndex+64] ^= 1
        XCTAssertThrowsError(try CryptoServices.sm2Decrypt(altered.base64EncodedString(),privateKeyBase64:pair.privateKey))
        XCTAssertThrowsError(try CryptoServices.sm2Decrypt(a,privateKeyBase64:second.privateKey))
        XCTAssertThrowsError(try CryptoServices.sm2Encrypt(plain,publicKeyBase64:"AA=="))
        XCTAssertThrowsError(try CryptoServices.sm2Sign(plain,privateKeyBase64:Data(repeating:0,count:32).base64EncodedString()))
        let sig=try CryptoServices.sm2Sign(plain,privateKeyBase64:pair.privateKey)
        XCTAssertTrue(try SM2JSCrypto.verify(content:plain,signatureBase64:sig,publicKeyBase64:pair.publicKey))
        XCTAssertFalse(try SM2JSCrypto.verify(content:plain+" changed",signatureBase64:sig,publicKeyBase64:pair.publicKey))
        XCTAssertFalse(try SM2JSCrypto.verify(content:plain,signatureBase64:sig,publicKeyBase64:"AA=="))
        var der=Data(base64Encoded:sig)!;der.append(0)
        XCTAssertFalse(try SM2JSCrypto.verify(content:plain,signatureBase64:der.base64EncodedString(),publicKeyBase64:pair.publicKey))
    }
    func testLegacySymmetricElectronFixtures() throws {
        let plain = "MooTool 加密"
        let key = "1234567890abcdef"
        XCTAssertEqual(try LegacySymmetricCrypto.encrypt(algorithm: .aesECB, plaintext: plain, key: key), "504a3eb1fee7af3af9561f37a6f12fa8")
        XCTAssertEqual(try LegacySymmetricCrypto.encrypt(algorithm: .desECB, plaintext: plain, key: key), "cc169541943882e354b03c72dbf8f8c8")
        XCTAssertEqual(try LegacySymmetricCrypto.encrypt(algorithm: .sm4ECB, plaintext: plain, key: key), "bced0ef937398d96aadf38aa5aa8e478")
        XCTAssertEqual(try LegacySymmetricCrypto.decrypt(algorithm: .aesECB, cipherHex: "504a3eb1fee7af3af9561f37a6f12fa8", key: key), plain)
        XCTAssertEqual(try LegacySymmetricCrypto.decrypt(algorithm: .desECB, cipherHex: "cc169541943882e354b03c72dbf8f8c8", key: key), plain)
        XCTAssertEqual(try LegacySymmetricCrypto.decrypt(algorithm: .sm4ECB, cipherHex: "bced0ef937398d96aadf38aa5aa8e478", key: key), plain)
        XCTAssertEqual(try LegacySymmetricCrypto.encrypt(algorithm: .aesECB, plaintext: "Moo", key: "abc"), "ad1d510fa78f8f8276e4f3ad541f1957")
    }
    func testSM4StandardBlockAndMalformedCiphertext() throws {
        let bytes: [UInt8] = [0x01, 0x23, 0x45, 0x67, 0x89, 0xab, 0xcd, 0xef, 0xfe, 0xdc, 0xba, 0x98, 0x76, 0x54, 0x32, 0x10]
        let data = Data(bytes), key = Data(bytes)
        let cipher = try SM4Cipher.ecb(operation: .encrypt, data: data, key: key)
        XCTAssertEqual(String(cipher.map { String(format: "%02x", $0) }.joined().prefix(32)), "681edf34d206965e86b3e94f536e4246")
        XCTAssertEqual(try SM4Cipher.ecb(operation: .decrypt, data: cipher, key: key), data)
        XCTAssertThrowsError(try SM4Cipher.ecb(operation: .decrypt, data: Data([1]), key: key))
        XCTAssertThrowsError(try SM4Cipher.ecb(operation: .decrypt, data: Data(), key: key))
    }
    func testAESGCMAuthenticatedRoundTrip() throws {
        let key = String(repeating: "01", count: 32)
        let sealed = try TextServices.digest("中文 secret", algorithm: "AES-GCM 加密", key: key)
        XCTAssertEqual(try TextServices.digest(sealed, algorithm: "AES-GCM 解密", key: key), "中文 secret")
        XCTAssertThrowsError(try TextServices.digest(sealed, algorithm: "AES-GCM 解密", key: String(repeating: "02", count: 32)))
        XCTAssertThrowsError(try TextServices.digest("hello", algorithm: "AES-GCM 加密", key: "01"))
        XCTAssertNotEqual(sealed, try TextServices.digest("中文 secret", algorithm: "AES-GCM 加密", key: key))
    }
    func testRegexUnicodeGroupsReplacementAndFlags() throws {
        let result = try TextServices.regex("🌍 hello@world.dev", pattern: #"(\w+)@([\w.]+)"#)
        XCTAssertTrue(result.contains("world.dev")); XCTAssertTrue(result.contains("utf16Offset"))
        XCTAssertEqual(try TextServices.regex("Hello HELLO", pattern: "hello", replacement: "hi", flags: "i"), "hi hi")
        XCTAssertEqual(try TextServices.regex("ab", pattern: "(a)(b)", replacement: "$2$1"), "ba")
        XCTAssertThrowsError(try TextServices.regex("text", pattern: "["))
    }
    func testConfigConversionsAndConflicts() throws {
        XCTAssertEqual(try TextServices.config("app:\n  name: MooTool\n  enabled: true", from: "YAML", to: "JSON"), try TextServices.json(#"{"app":{"name":"MooTool","enabled":true}}"#))
        XCTAssertTrue(try TextServices.config("app.name=MooTool\napp.port=8080", from: "Properties", to: "YAML").contains("MooTool"))
        XCTAssertEqual(try TextServices.config(#"{"a":{"b":"c"}}"#, from: "JSON", to: "Properties"), "a.b=c")
        XCTAssertEqual(try TextServices.config(#"{"enabled":true,"disabled":false,"count":1}"#, from: "JSON", to: "Properties"), "count=1\ndisabled=false\nenabled=true")
        XCTAssertThrowsError(try TextServices.config(#"{"value":" trailing "}"#, from: "JSON", to: "Properties"))
        XCTAssertThrowsError(try TextServices.config(#"path=C:\temp"#, from: "Properties", to: "JSON"))
        XCTAssertThrowsError(try TextServices.config("a=1\na.b=2", from: "Properties", to: "JSON"))
        XCTAssertThrowsError(try TextServices.config("a=1\na=2", from: "Properties", to: "JSON"))
        XCTAssertThrowsError(try TextServices.config(#"{"array":[1,2]}"#, from: "JSON", to: "Properties"))
        XCTAssertThrowsError(try TextServices.config(#"{"a.b":1}"#, from: "JSON", to: "Properties"))
    }
    func testXMLDoesNotReadExternalEntities() throws {
        let xml = try TextServices.formatXML("<root><value>hello</value></root>")
        XCTAssertTrue(xml.contains("hello"))
        let external = try TextServices.formatXML("<!DOCTYPE foo [<!ENTITY xxe SYSTEM 'file:///etc/hosts'>]><foo>&xxe;</foo>")
        XCTAssertFalse(external.contains("localhost"))
    }
    func testDiff() {
        let diff = TextServices.diff("a\nb\nc", "a\nx\nc\nd")
        XCTAssertTrue(diff.contains("− b")); XCTAssertTrue(diff.contains("+ x")); XCTAssertTrue(diff.contains("+ d")); XCTAssertTrue(diff.contains("  c"))
        XCTAssertTrue(TextServices.diff("same", "same").contains("新增 0 行"))
    }
    func testTimestampFractionsNegativeAndZones() throws {
        XCTAssertTrue(try DeveloperServices.timestamp("-1", zone: "UTC").contains("1969-12-31 23:59:59"))
        XCTAssertTrue(try DeveloperServices.timestamp("1700000000123", zone: "UTC").contains(".123"))
        XCTAssertTrue(try DeveloperServices.timestamp("1970-01-01 08:00:00", zone: "Asia/Shanghai").contains("秒      0"))
        XCTAssertThrowsError(try DeveloperServices.timestamp("NaN", zone: "UTC"))
        XCTAssertThrowsError(try DeveloperServices.timestamp("1e30", zone: "UTC"))
        XCTAssertThrowsError(try DeveloperServices.timestamp("0", zone: "invalid-zone"))
    }
    func testTimeConversionElectronParity() throws {
        let local = try TimeConversion.timestampToLocal("1700000000", unit: .second, zone: "UTC")
        XCTAssertEqual(local.localTime, "2023-11-14 22:13:20")
        XCTAssertEqual(local.unit, .second)
        let ms = try TimeConversion.timestampToLocal("1700000000123", unit: .second, zone: "UTC")
        XCTAssertEqual(ms.unit, .millisecond)
        XCTAssertEqual(ms.localTime, "2023-11-14 22:13:20")
        XCTAssertEqual(try TimeConversion.localToTimestamp("2023-11-14 22:13:20", unit: .second, zone: "UTC"), "1700000000")
        XCTAssertEqual(try TimeConversion.localToTimestamp("2023-11-14 22:13:20", unit: .millisecond, zone: "UTC"), "1700000000000")
        XCTAssertThrowsError(try TimeConversion.localToTimestamp("2023-11-14", unit: .second, zone: "UTC"))
        XCTAssertTrue(TimeConversion.formatTimezoneLabel(zone: "Asia/Shanghai").contains("Asia/Shanghai"))
    }
    func testURLSafeBase64CanonicalRoundtrip()throws{
        let source="😀 中文・日本語"
        let encoded=try TextServices.encode(source,format:"Base64 URL-safe",decode:false)
        XCTAssertFalse(encoded.contains("="));XCTAssertFalse(encoded.contains("+"));XCTAssertFalse(encoded.contains("/"))
        XCTAssertEqual(try TextServices.encode(encoded,format:"Base64 URL-safe",decode:true),source)
        XCTAssertEqual(try TextServices.encode("Zg==",format:"Base64 URL-safe",decode:true),"f")
        XCTAssertEqual(try TextServices.encode("Zg",format:"Base64 URL-safe",decode:true),"f")
        for invalid in ["Zg=","Zg===","A","Zh","A+","A/","Z g"]{XCTAssertThrowsError(try TextServices.encode(invalid,format:"Base64 URL-safe",decode:true),invalid)}
    }
    func testRegexBoundedExpansionAndInputs() throws {
        XCTAssertThrowsError(try TextServices.regex(String(repeating:"x",count:1024*1024+1),pattern:"x"))
        XCTAssertThrowsError(try TextServices.regex("x",pattern:String(repeating:"x",count:16*1024+1)))
        XCTAssertThrowsError(try TextServices.regex(String(repeating:"a",count:100_000),pattern:"(a+)",replacement:String(repeating:"$1",count:100)))
        XCTAssertThrowsError(try TextServices.regex(String(repeating:"x",count:12_000),pattern:"x"))
        XCTAssertEqual(try TextServices.regex("abc123",pattern:"(?<letters>[a-z]+)(?<digits>[0-9]+)",replacement:"$2-$1"),"123-abc")
    }
    func testTimeConversionTransitionSafety() throws {
        XCTAssertThrowsError(try TimeConversion.timestampToLocal("1700000000",unit:.second,zone:"Invalid/Zone"))
        XCTAssertThrowsError(try TimeConversion.timestampToLocal("9223372036854775807",unit:.second,zone:"UTC"))
        XCTAssertThrowsError(try TimeConversion.localToTimestamp("2026-03-08 02:30:00",unit:.second,zone:"America/New_York"))
        XCTAssertThrowsError(try TimeConversion.localToTimestamp("2026-11-01 01:30:00",unit:.second,zone:"America/New_York",language:.enUS)) { XCTAssertTrue($0.localizedDescription.contains("twice")) }
        XCTAssertThrowsError(try TimeConversion.localToTimestamp("2026-04-05 01:45:00",unit:.second,zone:"Australia/Lord_Howe"))
        XCTAssertEqual(try TimeConversion.localToTimestamp("1969-12-31 23:59:59",unit:.millisecond,zone:"UTC"),"-1000")
        XCTAssertEqual(try TimeConversion.localToTimestamp("2026-11-01 03:30:00",unit:.second,zone:"America/New_York"),"1793521800")
    }
    func testExactLargeRadixAndExpressionBounds()throws{
        let n=try RadixInteger("18446744073709551616",radix:10)
        XCTAssertEqual(try n.rendered(radix:16),"10000000000000000")
        XCTAssertEqual(try n.rendered(radix:2),"1"+String(repeating:"0",count:64))
        let negative=try RadixInteger("-0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF",radix:16)
        XCTAssertEqual(try negative.rendered(radix:10),"-340282366920938463463374607431768211455")
        XCTAssertEqual(try RadixInteger("-0000",radix:10).rendered(radix:2),"0")
        XCTAssertThrowsError(try RadixInteger("0xFG",radix:16))
        XCTAssertThrowsError(try RadixInteger(String(repeating:"1",count:2049),radix:10))
        var spaced=try Calculator("1 2");XCTAssertThrowsError(try spaced.evaluate())
        var deep=try Calculator(String(repeating:"(",count:200)+"1"+String(repeating:")",count:200));XCTAssertThrowsError(try deep.evaluate())
    }
    func testCalculatorPrecedenceAndFunctions() throws {
        for (input, expected) in [("2 + 3 * 4", 14.0), ("2^3^2", 512), ("-2^2", -4), ("2^-2", 0.25), ("sqrt(144)+sin(pi/2)", 13), ("1.2e3/2", 600)] {
            var calc = try Calculator(input); XCTAssertEqual(try calc.evaluate(), expected, accuracy: 0.000001)
        }
        for text in ["1/0", "sqrt(-1)", "2+", "(1", "", "pow(2,3)"] { var calc = try Calculator(text); XCTAssertThrowsError(try calc.evaluate(), text) }
        XCTAssertThrowsError(try Calculator("print('hello')"))
    }
    func testCronTimesAndValidation() throws {
        let zone = TimeZone(secondsFromGMT: 0)!
        let start = ISO8601DateFormatter().date(from: "2026-09-05T12:01:30Z")!
        let result = try CronExpression("*/15 * * * *").next(after: start, count: 3, timeZone: zone)
        XCTAssertEqual(ISO8601DateFormatter().string(from: result[0]), "2026-09-05T12:15:00Z")
        XCTAssertEqual(result[1].timeIntervalSince(result[0]), 900)
        XCTAssertThrowsError(try CronExpression("60 * * * *"))
        XCTAssertThrowsError(try CronExpression("*/0 * * * *"))
        let quartz = try CronExpression("0 0 9 ? * MON-FRI").next(after: start, count: 2, timeZone: TimeZone(identifier: "Asia/Shanghai")!)
        XCTAssertEqual(quartz.count, 2)
        XCTAssertTrue(CronExpression.describe("0 0 9 ? * MON-FRI")?.contains("工作日") == true)
        XCTAssertThrowsError(try CronExpression("0 0 31 2 *").next(after: start, count: 1))
        // Traditional cron ORs restricted day-of-month and day-of-week fields.
        let sunday = try CronExpression("0 0 1 * 0").next(after: start, count: 1, timeZone: zone)[0]
        XCTAssertEqual(ISO8601DateFormatter().string(from: sunday), "2026-09-06T00:00:00Z")
        let lastDay = try CronExpression("0 0 0 L * ?").next(after: start, count: 1, timeZone: zone)[0]
        XCTAssertEqual(ISO8601DateFormatter().string(from: lastDay), "2026-09-30T00:00:00Z")
        let nearest = try CronExpression("0 0 0 15W * ?").next(after: ISO8601DateFormatter().date(from: "2026-09-14T00:00:00Z")!, count: 1, timeZone: zone)[0]
        XCTAssertEqual(ISO8601DateFormatter().string(from: nearest), "2026-09-15T00:00:00Z")
        let firstFriday = try CronExpression("0 0 9 ? * FRI#1").next(after: start, count: 1, timeZone: zone)[0]
        XCTAssertEqual(ISO8601DateFormatter().string(from: firstFriday), "2026-10-02T09:00:00Z")
        XCTAssertTrue(CronExpression.describe("0 0 0 L * ?")?.contains("最后一天") == true)
        XCTAssertThrowsError(try CronExpression("0 0 0 ? * FRI#6"))
    }
    func testBinaryFileDigestAndSafeBoundedRead() throws {
        let root=FileManager.default.temporaryDirectory.appendingPathComponent("mootool-digest-"+UUID().uuidString,isDirectory:true);try FileManager.default.createDirectory(at:root,withIntermediateDirectories:false);defer{try? FileManager.default.removeItem(at:root)}
        let file=root.appendingPathComponent("fixture.bin");let data=Data([0,255,128,65,10,0]);try data.write(to:file)
        XCTAssertEqual(try TextServices.digestFile(file,algorithm:"SHA-256"),"c50d62ebb611841e127892202e94cc43be6300c38983d007661c2dffa1defede")
        XCTAssertEqual(try TextServices.digestFile(file,algorithm:"HMAC-SHA256",key:"fixture-key"),"dd74717f53854cb69c9153ec2f66fd5d5e9a7f4dbd51b852e398acdab919ef47")
        XCTAssertNotEqual(try TextServices.digestFile(file,algorithm:"SHA-256"),try TextServices.digest(String(decoding:data,as:UTF8.self),algorithm:"SHA-256"))
        for algorithm in ["MD5","SHA-1","SHA-384","SHA-512","SM3"]{XCTAssertEqual(try TextServices.digestFile(file,algorithm:algorithm),try TextServices.digestBytes(data,algorithm:algorithm))}
        let empty=root.appendingPathComponent("empty");try Data().write(to:empty);XCTAssertEqual(try TextServices.digestFile(empty,algorithm:"SHA-256"),"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855")
        let link=root.appendingPathComponent("link");try FileManager.default.createSymbolicLink(at:link,withDestinationURL:file);XCTAssertThrowsError(try TextServices.digestFile(link,algorithm:"SHA-256"));XCTAssertThrowsError(try TextServices.digestFile(root,algorithm:"SHA-256"))
        let large=root.appendingPathComponent("large");try Data().write(to:large);let handle=try FileHandle(forWritingTo:large);try handle.truncate(atOffset:10*1024*1024+1);try handle.close();XCTAssertThrowsError(try TextServices.digestFile(large,algorithm:"SHA-256"));XCTAssertThrowsError(try TextServices.digestFile(file,algorithm:"aesGcmEncrypt"))
    }
    func testCronDialectDSTAndSparseSchedule() throws {
        let iso=ISO8601DateFormatter();let utc=TimeZone(secondsFromGMT:0)!
        func date(_ text:String)->Date { iso.date(from:text)! }
        func next(_ expr:String,_ start:String,_ count:Int=1,_ zone:TimeZone=TimeZone(secondsFromGMT:0)!)throws->[String]{try CronExpression(expr).next(after:date(start),count:count,timeZone:zone).map(iso.string(from:))}
        XCTAssertEqual(try next("0 0 0 ? * 1", "2026-09-05T12:01:30Z"),["2026-09-06T00:00:00Z"])
        XCTAssertEqual(try next("0 0 0 ? * 4L", "2026-09-29T12:00:00Z"),["2026-09-30T00:00:00Z"])
        XCTAssertEqual(try next("0 0 0 31W * ?", "2026-02-01T00:00:00Z"),["2026-03-31T00:00:00Z"])
        XCTAssertEqual(try next("0 0 */2 * *", "2026-09-05T12:01:30Z"),["2026-09-07T00:00:00Z"])
        XCTAssertThrowsError(try CronExpression("0 0 0 * * *"))
        XCTAssertThrowsError(try CronExpression("0 0 0 ? * 0"))
        XCTAssertThrowsError(try CronExpression("0 ? * * *"))
        let zone=TimeZone(identifier:"America/New_York")!
        XCTAssertEqual(try next("30 2 * * *","2026-03-07T08:00:00Z",1,zone),["2026-03-09T06:30:00Z"])
        XCTAssertEqual(try next("30 1 * * *","2026-11-01T04:00:00Z",2,zone),["2026-11-01T05:30:00Z","2026-11-01T06:30:00Z"])
        let before=Date();XCTAssertThrowsError(try CronExpression("0 0 0 31 2 ?").next(after:date("2026-01-01T00:00:00Z"),count:1,timeZone:utc));XCTAssertLessThan(Date().timeIntervalSince(before),2)
    }
    func testProtobufBoundsAndTypes() throws {
        let decoded = try DeveloperServices.protobuf("08 96 01 12 07 4d 6f 6f 54 6f 6f 6c", base64: false)
        XCTAssertTrue(decoded.contains("150")); XCTAssertTrue(decoded.contains("MooTool"))
        XCTAssertThrowsError(try DeveloperServices.protobuf("12 ff ff", base64: false))
        XCTAssertThrowsError(try DeveloperServices.protobuf("00", base64: false))
        XCTAssertThrowsError(try DeveloperServices.protobuf("08 ffffffffffffffffffff", base64: false))
        XCTAssertThrowsError(try DeveloperServices.protobuf("0a05aabb", base64: false))
    }
    func testPDFPageRanges() throws {
        XCTAssertEqual(try DeveloperServices.pageIndices("1-3, 5", count: 6), [0, 1, 2, 4])
        XCTAssertEqual(try DeveloperServices.pageIndices("", count: 3), [0, 1, 2])
        XCTAssertEqual(try DeveloperServices.pageIndices("3,1,3", count: 3), [2, 0, 2])
        for input in ["0", "4", "3-1", "1,,2", "-1", "a"] { XCTAssertThrowsError(try DeveloperServices.pageIndices(input, count: 3)) }
    }
    func testHTTPRequestValidation() throws {
        let request = try NetworkServices.request(method: "POST", url: "https://example.com/api", headers: "Content-Type: application/json\nX-Token: a:b", body: "{}")
        XCTAssertEqual(request.httpBody, Data("{}".utf8)); XCTAssertEqual(request.value(forHTTPHeaderField: "X-Token"), "a:b")
        XCTAssertThrowsError(try NetworkServices.request(method: "GET", url: "file:///etc/hosts", headers: "", body: ""))
        XCTAssertThrowsError(try NetworkServices.request(method: "GET", url: "https://example.com", headers: "bad key: value", body: ""))
        XCTAssertNil(try NetworkServices.request(method: "GET", url: "https://example.com", headers: "", body: "ignored").httpBody)
    }
    func testNativePrivateNetworkAndLocalPortFixture() async throws {
        XCTAssertEqual(try NetworkDiagnostics.privateIPv4Target("localhost"),"127.0.0.1")
        XCTAssertEqual(try NetworkDiagnostics.privateIPv4Target("192.168.1.3"),"192.168.1.3")
        for value in ["192.0.2.1","example.invalid","8.8.8.8","1..2.3.4","١٢٣.1.2.3"] {XCTAssertThrowsError(try NetworkDiagnostics.privateIPv4Target(value))}
        for value in ["-HUP","@8.8.8.8","x --help","https://example.invalid"] {XCTAssertThrowsError(try NetworkDiagnostics.checkedTarget(value))}
        let fixture = try HTTPFixture()
        defer {close(fixture.listener)}
        let port=try XCTUnwrap(URL(string:fixture.url)?.port)
        let result=try await NetworkDiagnostics.scanPorts(host:"127.0.0.1",portSpec:String(port),timeoutMs:300,language:.enUS)
        XCTAssertTrue(result.contains("\(port)/tcp open"))
        let task=Task {try await NetworkDiagnostics.scanPorts(host:"127.0.0.1",portSpec:String(port),timeoutMs:300)}
        task.cancel()
        do{_=try await task.value;XCTFail("Cancelled scan completed")}catch{XCTAssertTrue(error is CancellationError)}
    }
    func testNativeProcessMinimalEnvironmentAndRealCancellation() async throws {
        let env=ProcessRunner.isolatedEnvironment(directory:URL(fileURLWithPath:"/tmp/synthetic"),explicit:["SYNTHETIC_EXPLICIT":"selected"])
        XCTAssertEqual(env["HOME"],"/tmp/synthetic")
        XCTAssertEqual(env["SYNTHETIC_EXPLICIT"],"selected")
        XCTAssertNil(env["SSH_AUTH_SOCK"])
        let output=try await ProcessRunner.run(executable:"/usr/bin/env",arguments:[],environment:["SYNTHETIC_EXPLICIT":"selected"])
        XCTAssertTrue(output.contains("SYNTHETIC_EXPLICIT=selected"))
        XCTAssertFalse(output.contains("SSH_AUTH_SOCK="))
        let start=ProcessInfo.processInfo.systemUptime
        let task=Task{try await ProcessRunner.run(executable:"/bin/sleep",arguments:["5"])}
        try await Task.sleep(for:.milliseconds(150));task.cancel()
        do{_=try await task.value;XCTFail("Cancelled process unexpectedly completed")}catch{XCTAssertTrue(error is CancellationError)}
        XCTAssertTrue(ProcessInfo.processInfo.systemUptime-start<2)
        do{_=try await ProcessRunner.run(executable:"/usr/bin/false",arguments:[],requireSuccess:true);XCTFail("Nonzero process returned success")}catch{}
    }
    func testHardwareAllowlistAndTranslationIdentity() throws {
        let profiler = #"{"SPHardwareDataType":[{"machine_model":"Mac-fixture","chip_type":"M-fixture","serial_number":"private-serial","platform_UUID":"private-uuid","_name":"private-host"}],"SPDisplaysDataType":[{"sppci_model":"Fixture GPU","spdisplays_ndrvs":[{"_spdisplays_resolution":"1920 x 1080","_name":"private-display"}]}]}"#
        let report=try HardwareDiagnostics.sanitizedProfiler(profiler,language:.enUS)
        XCTAssertTrue(report.contains("Mac-fixture"));XCTAssertTrue(report.contains("1920 x 1080"))
        for secret in ["private-serial","private-uuid","private-host","private-display"]{XCTAssertFalse(report.contains(secret))}
        let request=try TranslationRequestIdentity(text:"synthetic",target:"ja",revision:2,workspaceGeneration:3)
        XCTAssertTrue(request.matches(text:"synthetic",target:"ja",revision:2,generation:3))
        XCTAssertFalse(request.matches(text:"other",target:"ja",revision:2,generation:3))
        XCTAssertFalse(request.matches(text:"synthetic",target:"en",revision:2,generation:3))
        XCTAssertFalse(request.matches(text:"synthetic",target:"ja",revision:2,generation:4))
        XCTAssertThrowsError(try TranslationRequestIdentity(text:String(repeating:"a",count:64*1024+1),target:"ja",revision:0,workspaceGeneration:0))
    }
    func testHostsReadOnlyBoundsAndReview() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at:root,withIntermediateDirectories:true)
        defer { try? FileManager.default.removeItem(at:root) }
        let file=root.appendingPathComponent("hosts")
        let system="127.0.0.1 localhost\n"; try Data(system.utf8).write(to:file)
        XCTAssertEqual(try HostReadPreview.read(file),system)
        let proposed=system+"192.0.2.1 example.invalid\n192.0.2.2 example.invalid\n"
        let result=try HostReadPreview.review(system:system,proposed:proposed,language:.enUS)
        XCTAssertTrue(result.contains("Multiple-address hosts"))
        XCTAssertTrue(result.contains("192.0.2.2 example.invalid"))
        XCTAssertEqual(try String(contentsOf:file,encoding:.utf8),system)
        XCTAssertThrowsError(try HostReadPreview.exportNew(proposed,to:file))
        let exported=root.appendingPathComponent("export.txt")
        try HostReadPreview.exportNew(proposed,to:exported)
        XCTAssertEqual(try String(contentsOf:exported,encoding:.utf8),proposed)
        let link=root.appendingPathComponent("link");try FileManager.default.createSymbolicLink(at:link,withDestinationURL:file)
        XCTAssertThrowsError(try HostReadPreview.read(link))
        XCTAssertThrowsError(try DeveloperServices.validateHostsContent("192.0.2.1 invalid/host"))
        XCTAssertThrowsError(try DeveloperServices.validateHostsContent(String(repeating:"a",count:512*1024+1)))
    }
    func testHTTPOriginPlaintextAndTemplateBoundaries() throws {
        let good = try NetworkServices.request(method: "GET", url: "https://EXAMPLE.invalid/path?token=value", headers: "Authorization: Bearer synthetic-secret", body: "")
        let origin = try HTTPPrivacy.checkTransport(good, allowPlainHTTP: false)
        XCTAssertEqual(origin.value, "https://example.invalid:443")
        XCTAssertFalse(try HTTPPrivacy.summary(good).contains("synthetic-secret"))
        XCTAssertFalse(try HTTPPrivacy.summary(good).contains("token=value"))
        XCTAssertThrowsError(try NetworkServices.request(method: "GET", url: "https://user:pass@example.invalid", headers: "", body: ""))
        for header in ["Host: forged.invalid", "Content-Length: 5", "Transfer-Encoding: chunked", "Authorization: one\nAuthorization: two"] {
            XCTAssertThrowsError(try NetworkServices.request(method:"GET", url:"https://example.invalid", headers:header, body:""))
        }
        let remote = try NetworkServices.request(method:"POST", url:"http://example.invalid/", headers:"X-Test: plain", body:"sample")
        XCTAssertThrowsError(try HTTPPrivacy.checkTransport(remote, allowPlainHTTP:false))
        XCTAssertEqual(try HTTPPrivacy.checkTransport(remote, allowPlainHTTP:true).scheme, "http")
        let token = try NetworkServices.request(method:"GET", url:"http://example.invalid/", headers:"X-Token: secret", body:"")
        XCTAssertThrowsError(try HTTPPrivacy.checkTransport(token, allowPlainHTTP:true))
        let loop = try NetworkServices.request(method:"GET", url:"http://127.0.0.1:1234/", headers:"Cookie: local=yes", body:"")
        XCTAssertTrue(try HTTPPrivacy.checkTransport(loop, allowPlainHTTP:false).literalLoopback)
        let localhost = try NetworkServices.request(method:"GET", url:"http://localhost/", headers:"", body:"")
        XCTAssertThrowsError(try HTTPPrivacy.checkTransport(localhost, allowPlainHTTP:false))
        var draft = DraftRecord(); draft.option = "https://example.invalid/path?token=query-secret"; draft.mode = "POST"
        draft.input = "body-private"; draft.secondary = "Authorization: Bearer auth-secret\nContent-Type: application/json\nX-Token: hidden"
        draft.output = "response-private"; draft.http = HTTPOptions(); draft.http?.bodyKind = .json
        draft.http?.params = [HTTPField("query", "param-private")]; draft.http?.cookies = [HTTPField("session","cookie-secret")]
        draft.http?.credentialAlias = "fixture"
        let response = HTTPResultMetadata(status: 200, headers:"Set-Cookie: private", cookies:"another-secret", url:draft.option, elapsed:0.1, bytes:22)
        draft.httpResult = response
        let saved = HTTPPrivacy.collectionTemplate(draft, includeValues:false)
        let history = HTTPPrivacy.historyMetadata(draft,response:response)
        let session = HTTPPrivacy.sessionPreferences(draft)
        for record in [saved,history,session] {
            let serialized = String(decoding: try JSONEncoder().encode(record), as: UTF8.self)
            for secret in ["query-secret","body-private","auth-secret","response-private","param-private","cookie-secret","another-secret"] {
                XCTAssertFalse(serialized.contains(secret))
            }
        }
        XCTAssertEqual(saved.option,"https://example.invalid/path"); XCTAssertEqual(history.option,"https://example.invalid:443")
        XCTAssertEqual(saved.http?.credentialAlias, "fixture")
        XCTAssertNil(history.http?.credentialAlias)
        XCTAssertEqual(HTTPPrivacy.collectionTemplate(draft,includeValues:true).input,"body-private")
    }
    func testNativeCredentialExactOriginAndNoPlaintextProxyFallback() throws {
        let destination = try NativeHTTPOrigin(URL(string:"https://example.invalid/path")!)
        let exact = try NativeCredentialReference.bearer(origin:destination,alias:"work")
        let fake = FixtureNativeCredentials(reference: exact, value: "synthetic-only")
        let request = try NetworkServices.request(method:"GET",url:"https://example.invalid:443/other",headers:"",body:"")
        XCTAssertEqual(try HTTPPrivacy.authorize(request,alias:"work",credentials:fake).value(forHTTPHeaderField:"Authorization"),"Bearer synthetic-only")
        let wrong = try NetworkServices.request(method:"GET",url:"https://example.invalid:444/other",headers:"",body:"")
        XCTAssertThrowsError(try HTTPPrivacy.authorize(wrong,alias:"work",credentials:fake))
        let plain = try NetworkServices.request(method:"GET",url:"http://example.invalid/",headers:"",body:"")
        XCTAssertThrowsError(try HTTPPrivacy.authorize(plain,alias:"work",credentials:fake))
        let existing = try NetworkServices.request(method:"GET",url:"https://example.invalid/",headers:"Authorization: explicit",body:"")
        XCTAssertThrowsError(try HTTPPrivacy.authorize(existing,alias:"work",credentials:fake))
        let proxy = NetworkProxySettings(enabled:true,host:"127.0.0.1",port:9674,username:"synthetic")
        XCTAssertThrowsError(try proxy.resolvingCredentials(fake))
        let proxyRef = try NativeCredentialReference.proxy(host:"127.0.0.1",port:9674,username:"synthetic")
        XCTAssertEqual(try proxy.resolvingCredentials(FixtureNativeCredentials(reference:proxyRef,value:"proxy-fixture")).password,"proxy-fixture")
        XCTAssertNotEqual(proxyRef,try NativeCredentialReference.proxy(host:"127.0.0.1",port:9675,username:"synthetic"))
    }
    func testHTTPMultipartRegularBoundsAndNoBinaryCurl() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at:root,withIntermediateDirectories:true)
        defer { try? FileManager.default.removeItem(at:root) }
        let valid = root.appendingPathComponent("valid.bin"); try Data([0x00,0x41]).write(to:valid)
        let link = root.appendingPathComponent("link.bin"); try FileManager.default.createSymbolicLink(at:link,withDestinationURL:valid)
        XCTAssertThrowsError(try HTTPMultipartBuilder.encode([HTTPMultipartPart(name:"file",filePath:link.path,isFile:true)]))
        let fifo = root.appendingPathComponent("pipe"); XCTAssertEqual(mkfifo(fifo.path,0o600),0)
        XCTAssertThrowsError(try HTTPMultipartBuilder.encode([HTTPMultipartPart(name:"file",filePath:fifo.path,isFile:true)]))
        let big = root.appendingPathComponent("large.bin"); try Data([1]).write(to: big)
        let handle = try FileHandle(forWritingTo:big); try handle.truncate(atOffset:10*1024*1024+1); try handle.close()
        XCTAssertThrowsError(try HTTPMultipartBuilder.encode([HTTPMultipartPart(name:"file",filePath:big.path,isFile:true)]))
        var draft = DraftRecord(); draft.mode="POST"; draft.option="https://example.invalid/"; draft.http=HTTPOptions(); draft.http?.bodyKind = .multipart
        draft.http?.multipart=[HTTPMultipartPart(name:"file",filePath:valid.path,isFile:true)]
        XCTAssertThrowsError(try CurlCommand.export(draft))
        draft.secondary = "Content-Type: multipart/form-data; boundary=bogus"
        XCTAssertThrowsError(try NetworkServices.request(draft))
    }
    func testHTTPMultipartBody() throws {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".bin")
        try Data([0x00, 0x41, 0x42]).write(to: file)
        var options = HTTPOptions()
        options.bodyKind = .multipart
        options.multipart = [
            HTTPMultipartPart(name: "title", value: "hello", enabled: true, isFile: false),
            HTTPMultipartPart(name: "file", filePath: file.path, enabled: true, isFile: true)
        ]
        let encoded = try HTTPMultipartBuilder.encode(options.multipart)
        XCTAssertTrue(encoded.1.hasPrefix("multipart/form-data; boundary="))
        let text = String(decoding: encoded.0, as: UTF8.self)
        XCTAssertTrue(text.contains("name=\"title\""))
        XCTAssertTrue(text.contains("hello"))
        XCTAssertTrue(text.contains("filename=\"\(file.lastPathComponent)\""))
        var draft = DraftRecord()
        draft.mode = "POST"
        draft.option = "https://example.com/upload"
        draft.http = options
        let request = try NetworkServices.request(draft)
        defer { try? FileManager.default.removeItem(at: file) }
        // A fresh random boundary is deliberate for each independently encoded
        // multipart request. Verify its own boundary and normalized payload.
        let contentType = try XCTUnwrap(request.value(forHTTPHeaderField: "Content-Type"))
        let requestBody = try XCTUnwrap(request.httpBody)
        let boundary = try XCTUnwrap(contentType.components(separatedBy: "boundary=").last)
        let firstBoundary = try XCTUnwrap(encoded.1.components(separatedBy: "boundary=").last)
        XCTAssertTrue(contentType.hasPrefix("multipart/form-data; boundary="))
        XCTAssertNotEqual(boundary, firstBoundary)
        XCTAssertTrue(requestBody.starts(with: Data(("--" + boundary + "\r\n").utf8)))
        XCTAssertTrue(requestBody.suffix(Data(("--" + boundary + "--\r\n").utf8).count) == Data(("--" + boundary + "--\r\n").utf8))
        XCTAssertEqual(String(decoding: requestBody, as: UTF8.self).replacingOccurrences(of: boundary, with: "BOUNDARY"),
                       text.replacingOccurrences(of: firstBoundary, with: "BOUNDARY"))
        XCTAssertNotNil(requestBody.range(of: Data([0x00, 0x41, 0x42])))
    }

    func testHTTPParametersCookiesAndBodyModes() throws {
        var draft = DraftRecord(); draft.mode = "POST"; draft.option = "https://example.com/api?keep=a%2Bb#section"; draft.input = "raw"
        var options = HTTPOptions(); options.timeout = 5; options.bodyKind = .form
        options.params = [HTTPField("q", "你好 +&"), HTTPField("q", "two"), HTTPField("ignored", "x", enabled: false)]
        options.form = [HTTPField("a b", "x+y &"), HTTPField("empty", "")]
        options.cookies = [HTTPField("session", "abc=123"), HTTPField("off", "yes", enabled: false)]
        draft.http = options; draft.secondary = "X-Trace: one\r\nX-Trace: two\r\nCookie: original=yes"
        let request = try NetworkServices.request(draft)
        XCTAssertEqual(request.url?.absoluteString, "https://example.com/api?keep=a%2Bb&q=%E4%BD%A0%E5%A5%BD%20%2B%26&q=two#section")
        XCTAssertEqual(request.httpBody, Data("a%20b=x%2By%20%26&empty=".utf8))
        XCTAssertEqual(request.value(forHTTPHeaderField: "Content-Type"), "application/x-www-form-urlencoded")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Cookie"), "original=yes; session=abc=123")
        XCTAssertEqual(request.value(forHTTPHeaderField: "X-Trace"), "one,two")
        XCTAssertEqual(request.timeoutInterval, 5)
        draft.http?.bodyKind = .json
        XCTAssertEqual(try NetworkServices.request(draft).value(forHTTPHeaderField: "Content-Type"), "application/json")
        draft.secondary += "\ncontent-type: application/custom"
        XCTAssertEqual(try NetworkServices.request(draft).value(forHTTPHeaderField: "Content-Type"), "application/custom")
        draft.http?.bodyKind = .none; XCTAssertNil(try NetworkServices.request(draft).httpBody)
        draft.http?.cookies.append(HTTPField("bad", "value;inject=1")); XCTAssertThrowsError(try NetworkServices.request(draft))
        draft.http?.cookies = []; draft.http?.timeout = .infinity; XCTAssertThrowsError(try NetworkServices.request(draft))
        XCTAssertThrowsError(try HTTPFields.headerLines("A: value\rB: injected"))
        XCTAssertThrowsError(try HTTPFields.headerLines("A: value\u{0}"))
        XCTAssertThrowsError(try HTTPFields.appendingQuery("x=%zz", to: "https://example.com"))
        XCTAssertThrowsError(try HTTPFields.appendingQuery("x=unencoded space", to: "https://example.com"))
    }
    func testCurlImportExportPreservesRequest() throws {
        let body = "{\"name\":\"O'Reilly\",\"literal\":\"$(echo nope)\",\"text\":\"你好\"}\n"
        let command = "curl --location -XPOST 'https://example.com/api?a=1&a=2' \\\n -H 'Content-Type: application/json' -H \"X-Trace: a:b\" -b 'session=abc; theme=dark' --data-raw " + CurlCommand.quote(body)
        let imported = try CurlCommand.parse(command)
        XCTAssertEqual(imported.input, body); XCTAssertEqual(imported.mode, "POST"); XCTAssertEqual(imported.http?.followRedirects, true)
        XCTAssertEqual(imported.http?.cookies.count, 2)
        let original = try NetworkServices.request(imported)
        let exported = try CurlCommand.export(imported)
        let restored = try NetworkServices.request(CurlCommand.parse(exported))
        XCTAssertEqual(restored.url, original.url); XCTAssertEqual(restored.httpMethod, original.httpMethod)
        XCTAssertEqual(restored.httpBody, original.httpBody)
        XCTAssertEqual(restored.allHTTPHeaderFields, original.allHTTPHeaderFields)
        let json = try CurlCommand.parse("curl https://example.com --json '{\"a\":' --json '1}'")
        XCTAssertEqual(json.input, "{\"a\":1}"); XCTAssertEqual(json.mode, "POST")
        XCTAssertEqual(try NetworkServices.request(json).value(forHTTPHeaderField: "Accept"), "application/json")
        let basic = try CurlCommand.parse("curl --url=https://example.com -u 'user:pass' -m 7 -I")
        XCTAssertEqual(basic.mode, "HEAD"); XCTAssertEqual(basic.http?.timeout, 7)
        XCTAssertEqual(try NetworkServices.request(basic).value(forHTTPHeaderField: "Authorization"), "Basic dXNlcjpwYXNz")
    }
    func testCurlQueryEncodingAndUnsupportedSyntax() throws {
        let query = try CurlCommand.parse("curl -G 'https://example.com/?old=1' --data-urlencode 'q=你好 +&' -d 'page=2'")
        XCTAssertEqual(query.mode, "GET"); XCTAssertEqual(query.input, "")
        XCTAssertEqual(query.option, "https://example.com/?old=1&q=%E4%BD%A0%E5%A5%BD%20%2B%26&page=2")
        XCTAssertEqual(try CurlCommand.parse("curl https://example.com -d ''").mode, "POST")
        XCTAssertEqual(try CurlCommand.parse("curl https://example.com --data-raw '@literal'").input, "@literal")
        XCTAssertThrowsError(try CurlCommand.parse("curl https://example.com -A 'agent\nX-Injected: value'"))
        for command in ["echo curl https://example.com", "curl 'https://example.com", "curl https://example.com --unknown", "curl https://example.com --data-binary '@/etc/hosts'", "curl https://example.com -b cookies.txt", "curl https://example.com | sh", "curl \"https://example.com/$TOKEN\"", "curl https://example.com --data-urlencode 'q@file'", "curl -G https://example.com -d 'a=%zz'", "curl -XGET https://example.com -d body", "curl https://example.com https://other.example.com", "curl https://example.com -k", "curl https://example.com --max-time 121"] {
            XCTAssertThrowsError(try CurlCommand.parse(command), command)
        }
    }
    func testExtendedWorkspaceAndLegacyCompatibility() throws {
        var state = WorkspaceSnapshot()
        let legacy = try WorkspaceRepository.encode(state)
        XCTAssertFalse(String(decoding: legacy, as: UTF8.self).contains("httpRequests"))
        XCTAssertEqual(try WorkspaceRepository.decode(legacy), state)
        var draft = try CurlCommand.parse("curl https://example.com --json '{\"ok\":true}'")
        draft.httpResult = HTTPResultMetadata(status: 201, headers: "X-Test: yes", cookies: "", url: draft.option, elapsed: 0.2, bytes: 10)
        draft.json = JSONOptions(); draft.json?.indent = 4; draft.json?.showsTree = true
        state.drafts["http"] = draft; state.httpRequests = [SavedHTTPRequest(name: "测试请求", collection: "本地 API", draft: draft)]
        state.history = [HistoryRecord(toolID: "http", draft: draft)]
        XCTAssertEqual(try WorkspaceRepository.decode(WorkspaceRepository.encode(state)), state)
        var invalid = state; invalid.httpRequests?.append(state.httpRequests![0]); XCTAssertThrowsError(try invalid.validated())
        invalid = state; invalid.drafts["http"]?.http?.timeout = 0; XCTAssertThrowsError(try invalid.validated())
        invalid = state; let field = HTTPField("a", "b"); invalid.drafts["http"]?.http?.params = [field, field]; XCTAssertThrowsError(try invalid.validated())
        state.customGroups = [CustomToolGroup(id: "dev", name: "开发常用", toolIds: ["json", "http"])]
        state.hideNavigationTitles = true
        state.showRecent = true
        state.sidebarWidth = 248
        state.hiddenNavigationToolIds = ["json", "http"]
        state.drafts["messageBoard"] = DraftRecord()
        state.drafts["messageBoard"]?.messageBoard = MessageBoardOptions()
        state.drafts["messageBoard"]?.messageBoard?.fontSize = 96
        state.drafts["messageBoard"]?.messageBoard?.alignment = "left"
        XCTAssertEqual(try WorkspaceRepository.decode(WorkspaceRepository.encode(state)).customGroups, state.customGroups)
        XCTAssertTrue(try WorkspaceRepository.decode(WorkspaceRepository.encode(state)).hideNavigationTitles)
        XCTAssertTrue(try WorkspaceRepository.decode(WorkspaceRepository.encode(state)).showRecent)
        XCTAssertEqual(try WorkspaceRepository.decode(WorkspaceRepository.encode(state)).sidebarWidth, 248)
        XCTAssertEqual(try WorkspaceRepository.decode(WorkspaceRepository.encode(state)).drafts["messageBoard"]?.messageBoard?.fontSize, 96)
        XCTAssertEqual(
            Set(try WorkspaceRepository.decode(WorkspaceRepository.encode(state)).hiddenNavigationToolIds),
            Set(state.hiddenNavigationToolIds))
        invalid = state; invalid.hiddenNavigationToolIds = ["mootool"]; XCTAssertThrowsError(try invalid.validated())
        invalid = state; invalid.hiddenNavigationToolIds = ["json", "json"]; XCTAssertThrowsError(try invalid.validated())
        let panes = LayoutPaneSizes.withPane([:], toolId: "json", index: 0, value: 260, slots: 2)
        XCTAssertEqual(LayoutPaneSizes.pane(panes, toolId: "json", index: 0, default: 240, min: 200, max: 320), 260)
        let clamped = LayoutPaneSizes.withPane([:], toolId: "json", index: 0, value: 12, slots: 2)
        XCTAssertEqual(LayoutPaneSizes.pane(clamped, toolId: "json", index: 0, default: 240, min: 200, max: 320), 200)
        state.layoutPaneSizes = LayoutPaneSizes.withPane([:], toolId: "http", index: 0, value: 400, slots: 2)
        XCTAssertEqual(try WorkspaceRepository.decode(WorkspaceRepository.encode(state)).layoutPaneSizes["http"]?.first, 400)
        state.layoutPaneSizes = LayoutPaneSizes.withPane(state.layoutPaneSizes, toolId: "quick-note-editor-preview", index: 0, value: 480, slots: 2)
        state.layoutPaneSizes = LayoutPaneSizes.withPane(state.layoutPaneSizes, toolId: "quick-note-no-tree-replace", index: 0, value: 640, slots: 2)
        let decoded = try WorkspaceRepository.decode(WorkspaceRepository.encode(state))
        XCTAssertEqual(decoded.layoutPaneSizes["quick-note-editor-preview"]?.first, 480)
        XCTAssertEqual(decoded.layoutPaneSizes["quick-note-no-tree-replace"]?.first, 640)
        let proxy = NetworkProxySettings(enabled: true, host: "127.0.0.1", port: 3128, username: "user", password: "secret")
        XCTAssertEqual(proxy.connectionProxyDictionary()?["HTTPProxy"] as? String, "127.0.0.1")
        XCTAssertNil(NetworkProxySettings(enabled: false, host: "x", port: 1).connectionProxyDictionary())
        invalid = state; invalid.customGroups = [CustomToolGroup(name: "空", toolIds: [])]; XCTAssertThrowsError(try invalid.validated())
        invalid = state; invalid.customGroups = [CustomToolGroup(name: "坏", toolIds: ["not-a-tool"])]; XCTAssertThrowsError(try invalid.validated())
        let merged = ElectronPaneSizeImport.mergeElectronIntoNative(
            ["http-workspace": [0.35, 0.65], "json-three-pane": [0.2, 0.5, 0.3]],
            current: [:])
        XCTAssertEqual(merged["json"]?.count, 2)
        XCTAssertTrue((merged["http"]?.first ?? 0) > 150)
        let storeJSON = """
        {"settings":{"layout":{"showRecent":true,"hideNavigationTitles":true,"showSeparators":false,"customGroups":[{"id":"g1","name":"常用","toolIds":["json","http"]}],"hiddenNavigationToolIds":["pdf"],"paneSizes":{"http-workspace":[0.4,0.6]}},"network":{"proxyEnabled":true,"proxyHost":"127.0.0.1","proxyPort":"8888"},"editor":{"jsonFontSize":15,"softWrap":false}}}
        """
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("mootool-electron-import-\(UUID().uuidString).json")
        try storeJSON.write(to: url, atomically: true, encoding: .utf8)
        let known = Set(Catalog.tools.map(\.id))
        let patch = try ElectronStoreImport.loadPatch(at: url, knownToolIDs: known)
        XCTAssertEqual(patch.showRecent, true)
        XCTAssertEqual(patch.hideNavigationTitles, true)
        XCTAssertEqual(patch.showNavigationSeparators, false)
        XCTAssertEqual(patch.proxyPort, 8888)
        XCTAssertEqual(patch.customGroups?.first?.toolIds, ["json", "http"])
        var imported = WorkspaceSnapshot()
        try ElectronStoreImport.apply(patch, to: &imported)
        XCTAssertTrue(imported.showRecent)
        XCTAssertTrue(imported.hideNavigationTitles)
        XCTAssertFalse(imported.showNavigationSeparators)
        XCTAssertEqual(imported.hiddenNavigationToolIds, ["pdf"])
        try? FileManager.default.removeItem(at: url)
        XCTAssertEqual(LegacyJavaDataPaths.defaultDirectory.lastPathComponent, ".MooTool")
        let legacyRoot = FileManager.default.temporaryDirectory.appendingPathComponent("mootool-java-legacy-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: legacyRoot, withIntermediateDirectories: true)
        XCTAssertFalse(LegacyJavaDataPaths.hasLegacyInstall(at: legacyRoot))
        FileManager.default.createFile(atPath: legacyRoot.appendingPathComponent("MooTool.db").path, contents: Data())
        XCTAssertTrue(LegacyJavaDataPaths.hasLegacyInstall(at: legacyRoot))
        try? FileManager.default.removeItem(at: legacyRoot)
        let httpDB = FileManager.default.temporaryDirectory.appendingPathComponent("mootool-http-\(UUID().uuidString).db")
        let sql = """
        CREATE TABLE t_msg_http (id INTEGER PRIMARY KEY, msg_name TEXT, method TEXT, url TEXT, params TEXT, headers TEXT, cookies TEXT, body TEXT, body_type TEXT, create_time TEXT, modified_time TEXT);
        INSERT INTO t_msg_http VALUES (1, 'Demo', 'POST', 'https://example.com/api', '[{"name":"q","value":"1","enabled":true}]', '[{"name":"X-Test","value":"v","enabled":true}]', '[]', '{"a":1}', 'application/json', '2024-01-01', '2024-01-02');
        """
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/sqlite3")
        process.arguments = [httpDB.path]
        let pipe = Pipe()
        process.standardInput = pipe
        try process.run()
        pipe.fileHandleForWriting.write(Data(sql.utf8))
        pipe.fileHandleForWriting.closeFile()
        process.waitUntilExit()
        XCTAssertEqual(process.terminationStatus, 0)
        let preview = try ElectronHttpImport.preview(at: httpDB)
        XCTAssertEqual(preview.requestCount, 1)
        XCTAssertEqual(preview.historyCount, 0)
        let loaded = try ElectronHttpImport.loadRequests(at: httpDB)
        XCTAssertEqual(loaded.first?.name, "Demo")
        XCTAssertEqual(loaded.first?.draft.mode, "POST")
        XCTAssertEqual(loaded.first?.draft.http?.bodyKind, .json)
        XCTAssertTrue(loaded.first?.draft.secondary.contains("X-Test: v") ?? false)
        let httpMerge = ElectronHttpImport.merge(importing: loaded, into: [loaded[0]])
        XCTAssertEqual(httpMerge.added, 0)
        XCTAssertEqual(httpMerge.skipped, 1)
        let historyDB = FileManager.default.temporaryDirectory.appendingPathComponent("mootool-http-history-\(UUID().uuidString).db")
        let historySQL = """
        CREATE TABLE t_http_request_history (id INTEGER PRIMARY KEY, request_id INTEGER, title TEXT, method TEXT, url TEXT, params TEXT, headers TEXT, cookies TEXT, body TEXT, body_type TEXT, response_body TEXT, response_headers TEXT, response_cookies TEXT, status TEXT, cost_time INTEGER, create_time TEXT, modified_time TEXT);
        INSERT INTO t_http_request_history VALUES (1, NULL, 'Call', 'GET', 'https://example.com/h', '[]', '[]', '[]', '', 'none', '{"ok":true}', 'HTTP/1.1 200', '[]', '200 OK', 42, '2024-03-01T10:00:00', '2024-03-01T10:00:00');
        """
        let historyProcess = Process()
        historyProcess.executableURL = URL(fileURLWithPath: "/usr/bin/sqlite3")
        historyProcess.arguments = [historyDB.path]
        let historyPipe = Pipe()
        historyProcess.standardInput = historyPipe
        try historyProcess.run()
        historyPipe.fileHandleForWriting.write(Data(historySQL.utf8))
        historyPipe.fileHandleForWriting.closeFile()
        historyProcess.waitUntilExit()
        let history = try ElectronHttpImport.loadHttpHistory(at: historyDB)
        XCTAssertEqual(history.first?.toolID, "http")
        XCTAssertEqual(history.first?.draft.httpResult?.status, 200)
        XCTAssertTrue(history.first?.draft.output.contains("ok") ?? false)
        var imageDraft = DraftRecord()
        imageDraft.media = MediaWorkspaceState()
        imageDraft.media?.filePaths = ["/tmp/demo.png"]
        imageDraft.media?.exportWidth = "800"
        imageDraft.media?.jpegQuality = 0.7
        imageDraft.media?.watermark = "Moo"
        state.drafts["image"] = imageDraft
        XCTAssertEqual(try WorkspaceRepository.decode(WorkspaceRepository.encode(state)).drafts["image"]?.media?.exportWidth, "800")
        try? FileManager.default.removeItem(at: httpDB)
        try? FileManager.default.removeItem(at: historyDB)
        let hostDB = FileManager.default.temporaryDirectory.appendingPathComponent("mootool-host-\(UUID().uuidString).db")
        let hostSQL = """
        CREATE TABLE t_host (id INTEGER PRIMARY KEY, name TEXT, content TEXT, create_time TEXT, modified_time TEXT);
        INSERT INTO t_host VALUES (1, 'Dev', '127.0.0.1 api.local', '2024-01-01', '2024-01-02');
        """
        let hostProcess = Process()
        hostProcess.executableURL = URL(fileURLWithPath: "/usr/bin/sqlite3")
        hostProcess.arguments = [hostDB.path]
        let hostPipe = Pipe()
        hostProcess.standardInput = hostPipe
        try hostProcess.run()
        hostPipe.fileHandleForWriting.write(Data(hostSQL.utf8))
        hostPipe.fileHandleForWriting.closeFile()
        hostProcess.waitUntilExit()
        let hosts = try ElectronHostImport.loadProfiles(at: hostDB)
        XCTAssertEqual(hosts.first?.name, "Dev")
        state.hostProfiles = hosts
        XCTAssertEqual(try WorkspaceRepository.decode(WorkspaceRepository.encode(state)).hostProfiles?.count, 1)
        try? FileManager.default.removeItem(at: hostDB)
        let translationDB = FileManager.default.temporaryDirectory.appendingPathComponent("mootool-translation-\(UUID().uuidString).db")
        let translationSQL = """
        CREATE TABLE t_translation_word (id INTEGER PRIMARY KEY, source_text TEXT, target_text TEXT, source_lang TEXT, target_lang TEXT, remark TEXT, create_time TEXT, modified_time TEXT);
        INSERT INTO t_translation_word VALUES (1, 'hello', '你好', 'en', 'zh-CN', '', '2024-01-01', '2024-01-02');
        CREATE TABLE t_translation_history (id INTEGER PRIMARY KEY, source_text TEXT, target_text TEXT, source_lang TEXT, target_lang TEXT, translator_type TEXT, create_time TEXT);
        INSERT INTO t_translation_history VALUES (1, 'world', '世界', 'en', 'zh-CN', 'SYSTEM', '2024-03-01T10:00:00');
        """
        let translationProcess = Process()
        translationProcess.executableURL = URL(fileURLWithPath: "/usr/bin/sqlite3")
        translationProcess.arguments = [translationDB.path]
        let translationPipe = Pipe()
        translationProcess.standardInput = translationPipe
        try translationProcess.run()
        translationPipe.fileHandleForWriting.write(Data(translationSQL.utf8))
        translationPipe.fileHandleForWriting.closeFile()
        translationProcess.waitUntilExit()
        let words = try ElectronTranslationImport.loadWords(at: translationDB)
        XCTAssertEqual(words.first?.targetLang, "zh-Hans")
        let translationHistory = try ElectronTranslationImport.loadHistory(at: translationDB)
        XCTAssertEqual(translationHistory.first?.toolID, "translation")
        state.translationWords = words
        XCTAssertEqual(try WorkspaceRepository.decode(WorkspaceRepository.encode(state)).translationWords?.first?.sourceText, "hello")
        try? FileManager.default.removeItem(at: translationDB)
        let favoriteDB = FileManager.default.temporaryDirectory.appendingPathComponent("mootool-favorite-\(UUID().uuidString).db")
        let favoriteSQL = """
        CREATE TABLE t_next_favorite_folder (id INTEGER PRIMARY KEY, kind TEXT, title TEXT, create_time TEXT);
        INSERT INTO t_next_favorite_folder VALUES (1, 'regex', 'Work', '2024-01-01');
        CREATE TABLE t_next_favorite (id INTEGER PRIMARY KEY, kind TEXT, folder_id INTEGER, name TEXT, value TEXT, description TEXT, create_time TEXT, UNIQUE(kind, folder_id, name));
        INSERT INTO t_next_favorite VALUES (1, 'regex', 1, 'Digits', '[0-9]+', '', '2024-01-01');
        """
        let favoriteProcess = Process()
        favoriteProcess.executableURL = URL(fileURLWithPath: "/usr/bin/sqlite3")
        favoriteProcess.arguments = [favoriteDB.path]
        let favoritePipe = Pipe()
        favoriteProcess.standardInput = favoritePipe
        try favoriteProcess.run()
        favoritePipe.fileHandleForWriting.write(Data(favoriteSQL.utf8))
        favoritePipe.fileHandleForWriting.closeFile()
        favoriteProcess.waitUntilExit()
        let favorites = try ElectronFavoriteImport.loadFavorites(at: favoriteDB)
        XCTAssertEqual(favorites.first?.kind, .regex)
        state.toolFavorites = favorites
        XCTAssertEqual(try WorkspaceRepository.decode(WorkspaceRepository.encode(state)).toolFavorites?.first?.value, "[0-9]+")
        try? FileManager.default.removeItem(at: favoriteDB)
        XCTAssertEqual(LegacyToolIdMapper.normalize("JsonBeauty"), "json")
        XCTAssertEqual(LegacyToolIdMapper.normalize("qr"), "qrCode")
        let funcDB = FileManager.default.temporaryDirectory.appendingPathComponent("mootool-func-history-\(UUID().uuidString).db")
        let funcSQL = """
        CREATE TABLE t_func_history (id INTEGER PRIMARY KEY, func_type TEXT, summary TEXT, input_text TEXT, output_text TEXT, extra_data TEXT, create_time TEXT);
        INSERT INTO t_func_history VALUES (1, 'regex', 'Digits', '^[0-9]+$', 'match', NULL, '2024-03-01T10:00:00');
        """
        let funcProcess = Process()
        funcProcess.executableURL = URL(fileURLWithPath: "/usr/bin/sqlite3")
        funcProcess.arguments = [funcDB.path]
        let funcPipe = Pipe()
        funcProcess.standardInput = funcPipe
        try funcProcess.run()
        funcPipe.fileHandleForWriting.write(Data(funcSQL.utf8))
        funcPipe.fileHandleForWriting.closeFile()
        funcProcess.waitUntilExit()
        let funcHistory = try ElectronFuncHistoryImport.load(at: funcDB)
        XCTAssertEqual(funcHistory.first?.toolID, "regex")
        XCTAssertEqual(funcHistory.first?.draft.option, "t_func_history:1")
        let funcMerge = ElectronFuncHistoryImport.merge(importing: funcHistory, into: funcHistory)
        XCTAssertEqual(funcMerge.added, 0)
        XCTAssertEqual(funcMerge.skipped, 1)
        try? FileManager.default.removeItem(at: funcDB)
        let contentDB = FileManager.default.temporaryDirectory.appendingPathComponent("mootool-func-content-\(UUID().uuidString).db")
        let contentSQL = """
        CREATE TABLE t_func_content (id INTEGER PRIMARY KEY, func TEXT, content TEXT, remark TEXT, create_time TEXT, modified_time TEXT);
        INSERT INTO t_func_content VALUES (1, 'regex', '^draft$', 'Legacy draft', '2024-01-01', '2024-01-02');
        """
        let contentProcess = Process()
        contentProcess.executableURL = URL(fileURLWithPath: "/usr/bin/sqlite3")
        contentProcess.arguments = [contentDB.path]
        let contentPipe = Pipe()
        contentProcess.standardInput = contentPipe
        try contentProcess.run()
        contentPipe.fileHandleForWriting.write(Data(contentSQL.utf8))
        contentPipe.fileHandleForWriting.closeFile()
        contentProcess.waitUntilExit()
        let contentRows = try ElectronFuncContentImport.load(at: contentDB)
        XCTAssertEqual(contentRows.first?.dedupeKey, "t_func_content:1")
        let applied = LegacyToolDraftApplier.apply(rows: contentRows, merging: [:])
        XCTAssertEqual(applied.drafts["regex"]?.input, "^draft$")
        XCTAssertEqual(applied.applied, 1)
        try? FileManager.default.removeItem(at: contentDB)
        let vaultDB = FileManager.default.temporaryDirectory.appendingPathComponent("mootool-vault-\(UUID().uuidString).db")
        let vaultSQL = """
        CREATE TABLE t_quick_note (id INTEGER PRIMARY KEY, name TEXT, content TEXT, create_time TEXT, modified_time TEXT, color TEXT, style TEXT, font_name TEXT, font_size TEXT, syntax TEXT, line_wrap TEXT);
        INSERT INTO t_quick_note VALUES (1, 'Database Note', 'Database note body', '2024-01-01', '2024-01-02', 'blue', '', 'Monaco', '15', 'text/plain', '1');
        CREATE TABLE t_json_beauty (id INTEGER PRIMARY KEY, name TEXT, content TEXT);
        INSERT INTO t_json_beauty VALUES (1, 'api.json', '{"ok":true}');
        """
        let vaultProcess = Process()
        vaultProcess.executableURL = URL(fileURLWithPath: "/usr/bin/sqlite3")
        vaultProcess.arguments = [vaultDB.path]
        let vaultPipe = Pipe()
        vaultProcess.standardInput = vaultPipe
        try vaultProcess.run()
        vaultPipe.fileHandleForWriting.write(Data(vaultSQL.utf8))
        vaultPipe.fileHandleForWriting.closeFile()
        vaultProcess.waitUntilExit()
        let notes = try ElectronVaultSqliteImport.loadQuickNotes(at: vaultDB)
        XCTAssertEqual(notes.first?.options.color, .blue)
        XCTAssertEqual(try ElectronVaultSqliteImport.loadJsonDocuments(at: vaultDB).first?.content, "{\"ok\":true}")
        let existing = [SavedDocument(toolID: "quickNote", title: "Database Note.md", content: "Database note body")]
        XCTAssertTrue(ElectronVaultSqliteImport.filterNewQuickNotes(notes, existing: existing).isEmpty)
        try? FileManager.default.removeItem(at: vaultDB)
        let folderRoot = FileManager.default.temporaryDirectory.appendingPathComponent("mootool-electron-vault-\(UUID().uuidString)", isDirectory: true)
        let quickRoot = folderRoot.appendingPathComponent("quick-notes", isDirectory: true)
        let jsonRoot = folderRoot.appendingPathComponent("json-vault", isDirectory: true)
        try FileManager.default.createDirectory(at: quickRoot.appendingPathComponent("attachments"), withIntermediateDirectories: true)
        try FileManager.default.createDirectory(at: jsonRoot, withIntermediateDirectories: true)
        try noteImageData().write(to: quickRoot.appendingPathComponent("attachments/pixel.png"))
        let noteBody = "---\ntitle: Disk\ncolor: blue\nsyntax: text/markdown\n---\n# Hello\n\n![pic](attachments/pixel.png)\n"
        try noteBody.write(to: quickRoot.appendingPathComponent("Disk.md"), atomically: true, encoding: .utf8)
        try "{\"a\":1}".write(to: jsonRoot.appendingPathComponent("api.json"), atomically: true, encoding: .utf8)
        let diskNotes = try ElectronVaultFolderImport.loadQuickNotes(at: quickRoot)
        XCTAssertEqual(diskNotes.first?.options.color, .blue)
        let rewritten = try ElectronVaultFolderImport.rewriteElectronAttachments(in: diskNotes[0].content, quickNoteRoot: quickRoot, existingManifest: [])
        XCTAssertTrue(rewritten.content.contains("attachments/"))
        XCTAssertFalse(rewritten.content.contains("attachments/pixel.png"))
        XCTAssertEqual(rewritten.payloads.count, 1)
        XCTAssertEqual(try ElectronVaultFolderImport.loadJsonItems(at: jsonRoot).count, 1)
        try? FileManager.default.removeItem(at: folderRoot)
        XCTAssertEqual(GitHubUpdateService.compare("0.8.0", "0.9.0"), .orderedAscending)
        XCTAssertEqual(GitHubUpdateService.compare("1.0.0", "0.9.9"), .orderedDescending)
        XCTAssertEqual(GitHubUpdateService.normalizeTag("next-macos-native-v0.8.0"), "0.8.0")
        let nativeReleases: [[String: Any]] = [
            ["tag_name": "next-electron-v1.2.0", "draft": false, "prerelease": false, "html_url": "https://github.com/rememberber/MooTool/releases/tag/next-electron-v1.2.0"],
            ["tag_name": "v1.8.6", "draft": false, "html_url": "https://github.com/rememberber/MooTool/releases/tag/v1.8.6"],
            ["tag_name": "next-macos-native-v0.7.0", "draft": false, "prerelease": true, "html_url": "https://github.com/rememberber/MooTool/releases/tag/next-macos-native-v0.7.0"],
            ["tag_name": "next-macos-native-v0.8.0", "draft": false, "prerelease": true, "html_url": "https://github.com/rememberber/MooTool/releases/tag/next-macos-native-v0.8.0"],
            ["tag_name": "next-macos-native-v0.9.0", "draft": true, "prerelease": true, "html_url": "https://github.com/rememberber/MooTool/releases/tag/next-macos-native-v0.9.0"]
        ]
        let nativeUpdate = GitHubUpdateService.latestNative(from: nativeReleases, currentVersion: "0.7.0")
        XCTAssertEqual(nativeUpdate.status, .available)
        XCTAssertEqual(nativeUpdate.latestVersion, "0.8.0")
        XCTAssertEqual(nativeUpdate.releaseURL?.absoluteString, "https://github.com/rememberber/MooTool/releases/tag/next-macos-native-v0.8.0")
        XCTAssertEqual(GitHubUpdateService.latestNative(from: nativeReleases, currentVersion: "0.8.0").status, .upToDate)
        XCTAssertEqual(GitHubUpdateService.latestNative(from: [], currentVersion: "0.8.0").status, .failed)
        XCTAssertEqual(AppLocalization.toolTitle("quickNote", language: .enUS), "Quick Note")
        XCTAssertEqual(AppLocalization.string("http.tab.params", language: .enUS), "Params")
        XCTAssertEqual(AppLocalization.string("tool.send", language: .jaJP), "送信")
        XCTAssertEqual(AppLanguage.normalized("en-US"), .enUS)
        let javaRoot = FileManager.default.temporaryDirectory.appendingPathComponent("mootool-java-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: javaRoot.appendingPathComponent("config"), withIntermediateDirectories: true)
        try """
        [func.quickNote]
        quickNoteVaultPath=notes-custom
        [func.jsonBeauty]
        jsonBeautyVaultPath=json-custom
        """.write(to: javaRoot.appendingPathComponent("config/config.setting"), atomically: true, encoding: .utf8)
        let roots = try LegacyJavaVaultPaths.vaultDirectoryRoots(at: javaRoot)
        XCTAssertEqual(roots.quickNote.lastPathComponent, "notes-custom")
        XCTAssertEqual(roots.json.lastPathComponent, "json-custom")
        try? FileManager.default.removeItem(at: javaRoot)
        XCTAssertEqual(ElectronShortcutFormat.display("CommandOrControl+K"), "⌘K")
        XCTAssertEqual(ElectronShortcutFormat.display("CommandOrControl+,"), "⌘,")
    }
    func testHTTPRedirectPolicyAndSessionIsolation() async throws {
        let fixture = try HTTPFixture()
        defer { close(fixture.listener) }
        let server = Task.detached { try fixture.serve(count: 5) }
        var draft = DraftRecord(); draft.mode = "GET"; draft.option = fixture.url + "/redirect"
        let stopped = try await NetworkServices.send(NetworkServices.request(draft), followRedirects: false)
        XCTAssertEqual(stopped.status, 302); XCTAssertTrue(stopped.cookies.contains("session=native"))
        let followed = try await NetworkServices.send(NetworkServices.request(draft), followRedirects: true)
        XCTAssertEqual(followed.status, 200); XCTAssertEqual(followed.url, fixture.url + "/echo")
        XCTAssertTrue(followed.body.lowercased().contains("cookie: session=native"))
        draft.option = fixture.url + "/echo"
        let fresh = try await NetworkServices.send(NetworkServices.request(draft))
        XCTAssertFalse(fresh.body.lowercased().contains("cookie:"))
        draft.mode = "POST"; draft.http = HTTPOptions(); draft.http?.bodyKind = .form
        draft.http?.form = [HTTPField("q", "中文 +")]; draft.http?.params = [HTTPField("a", "1"), HTTPField("a", "2")]
        let post = try await NetworkServices.send(NetworkServices.request(draft))
        XCTAssertTrue(post.body.hasPrefix("POST /echo?a=1&a=2 HTTP/1.1"))
        XCTAssertTrue(post.body.hasSuffix("q=%E4%B8%AD%E6%96%87%20%2B"))
        let requests = try await server.value; XCTAssertEqual(requests.count, 5)
    }
    func testActualHTTPCrossOriginAndPostReplayRefused() async throws {
        let first = try HTTPFixture(), other = try HTTPFixture()
        defer { close(first.listener); close(other.listener) }
        let server = Task.detached { try first.serve(count:2, crossOrigin:other.url + "/echo") }
        var draft = DraftRecord(); draft.mode = "GET"; draft.option = first.url + "/cross"
        draft.secondary = "Authorization: Bearer synthetic-token"
        let redirected = try await NetworkServices.send(NetworkServices.request(draft), followRedirects:true)
        XCTAssertEqual(redirected.status,302)
        draft.mode = "POST"; draft.option = first.url + "/redirect"; draft.input = "synthetic-body"
        let post = try await NetworkServices.send(NetworkServices.request(draft), followRedirects:true)
        XCTAssertEqual(post.status,307)
        let requests = try await server.value
        XCTAssertEqual(requests.count,2)
        XCTAssertTrue(requests[0].contains("synthetic-token"))
        XCTAssertTrue(requests[1].contains("synthetic-body"))
        var pollOther = pollfd(fd:other.listener,events:Int16(POLLIN),revents:0)
        XCTAssertEqual(poll(&pollOther,1,0),0)
    }
    func testHTTPRealTimeoutAndCancellation() async throws {
        for cancel in [false,true] {
            let fixture = try HTTPFixture()
            let server = Task.detached {
                var pfd = pollfd(fd:fixture.listener,events:Int16(POLLIN),revents:0)
                guard poll(&pfd,1,3000)>0 else { throw ToolError("Fixture did not receive connection") }
                let client=accept(fixture.listener,nil,nil); guard client>=0 else { throw ToolError("Fixture accept failed") }
                defer { close(client) }
                Thread.sleep(forTimeInterval:1.3)
            }
            var request=try NetworkServices.request(method:"GET",url:fixture.url+"/stall",headers:"",body:"")
            request.timeoutInterval=1
            let sending=Task { try await NetworkServices.send(request) }
            if cancel { try await Task.sleep(for:.milliseconds(150)); sending.cancel() }
            do { _=try await sending.value; XCTFail("Stalled HTTP unexpectedly succeeded") }
            catch { if cancel { XCTAssertTrue(error is CancellationError) } else { XCTAssertTrue(error.localizedDescription.lowercased().contains("timed out")) } }
            try await server.value
            close(fixture.listener)
        }
    }
    func testLocalHTTPResponse() async throws {
        let listener = socket(AF_INET, SOCK_STREAM, 0)
        guard listener >= 0 else { throw ToolError("Cannot create local HTTP fixture") }
        defer { close(listener) }
        var address = sockaddr_in(); address.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        address.sin_family = sa_family_t(AF_INET); address.sin_addr.s_addr = inet_addr("127.0.0.1")
        let bound = withUnsafePointer(to: &address) { pointer in
            pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) { Darwin.bind(listener, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) }
        }
        guard bound == 0, listen(listener, 1) == 0 else { throw ToolError("Cannot bind local fixture") }
        var size = socklen_t(MemoryLayout<sockaddr_in>.size)
        _ = withUnsafeMutablePointer(to: &address) { pointer in pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) { getsockname(listener, $0, &size) } }
        let port = UInt16(bigEndian: address.sin_port)
        let server = Task.detached {
            let client = accept(listener, nil, nil); guard client >= 0 else { return }
            defer { close(client) }
            var buffer = [UInt8](repeating: 0, count: 4096); _ = read(client, &buffer, buffer.count)
            let body = Data("{\"message\":\"你好\"}".utf8)
            let header = Data("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: \(body.count)\r\nConnection: close\r\n\r\n".utf8)
            let payload = header + body
            payload.withUnsafeBytes { bytes in _ = write(client, bytes.baseAddress, bytes.count) }
        }
        let request = try NetworkServices.request(method: "GET", url: "http://127.0.0.1:\(port)/echo", headers: "", body: "")
        let response = try await NetworkServices.send(request)
        await server.value
        XCTAssertEqual(response.status, 200); XCTAssertTrue(response.body.contains("你好"))
        XCTAssertEqual(response.bytes, Data(response.body.utf8).count)
        XCTAssertTrue(response.headers.lowercased().contains("application/json"))
    }
    func testWorkspaceRoundTripAndProductIsolation() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: dir) }
        let repository = WorkspaceRepository(directory: dir)
        XCTAssertEqual(try repository.load(), WorkspaceSnapshot())
        var state = WorkspaceSnapshot(); state.documents.append(SavedDocument(toolID: "quickNote", title: "中文", content: "hello"))
        try repository.save(state); XCTAssertEqual(try repository.load(), state)
        let permissions = try FileManager.default.attributesOfItem(atPath: repository.file.path)[.posixPermissions] as? Int
        XCTAssertEqual(permissions, 0o600)
        var foreign = state; foreign.product = "next-electron"
        XCTAssertThrowsError(try repository.save(foreign)); XCTAssertEqual(try repository.load(), state)
        foreign = state; foreign.schema = 2
        XCTAssertThrowsError(try WorkspaceRepository.decode(WorkspaceRepository.encode(foreign)))
        var duplicate = state; duplicate.documents.append(state.documents[0])
        XCTAssertThrowsError(try repository.save(duplicate))
        try Data("broken".utf8).write(to: repository.file)
        XCTAssertThrowsError(try repository.load())
        XCTAssertEqual(try String(contentsOf: repository.file, encoding: .utf8), "broken")
    }
    func testProcessRapidOutputLimitNeverReturnsTruncatedSuccess() async throws {
        // A fast child can finish before the next 25ms sampling tick.
        for _ in 0..<3 {
            do {
                _=try await ProcessRunner.run(executable:"/bin/dd",arguments:["if=/dev/zero","bs=2200000","count=1"],timeout:3,language:.enUS)
                XCTFail("Over-limit output returned as success")
            } catch {XCTAssertTrue(error.localizedDescription.lowercased().contains("output") || error.localizedDescription.contains("2 MiB"),error.localizedDescription)}
        }
        let safe=try await ProcessRunner.run(executable:"/usr/bin/printf",arguments:["safe synthetic"],timeout:3,language:.enUS)
        XCTAssertTrue(safe.contains("safe synthetic"))
    }

    func testProcessCapturesOutputAndTimeout() async throws {
        let text = try await ProcessRunner.run(executable: "/usr/bin/printf", arguments: ["hello %s", "MooTool"])
        XCTAssertTrue(text.contains("hello MooTool")); XCTAssertTrue(text.contains("退出码：0"))
        let cwd = try await ProcessRunner.run(executable: "/bin/pwd", arguments: [])
        XCTAssertTrue(cwd.contains(Product.id + "-process-"))
        let argument = "$(echo must-not-run); literal"
        let literal = try await ProcessRunner.run(executable: "/usr/bin/printf", arguments: ["%s", argument])
        XCTAssertTrue(literal.contains(argument))
        do { _ = try await ProcessRunner.run(executable: "/bin/sleep", arguments: ["5"], timeout: 0.1); XCTFail("Expected timeout") }
        catch { XCTAssertTrue(error.localizedDescription.contains("已停止")) }
    }
}

/// Loopback-only fixture; bounded accept/read operations keep a failing test from hanging.
private struct HTTPFixture: @unchecked Sendable {
    let listener: Int32
    let url: String
    init() throws {
        let descriptor = socket(AF_INET, SOCK_STREAM, 0)
        guard descriptor >= 0 else { throw ToolError("Cannot create fixture socket") }
        var address = sockaddr_in(); address.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        address.sin_family = sa_family_t(AF_INET); address.sin_addr.s_addr = inet_addr("127.0.0.1")
        let bound = withUnsafePointer(to: &address) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { Darwin.bind(descriptor, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) } }
        guard bound == 0, listen(descriptor, 4) == 0 else { close(descriptor); throw ToolError("Cannot bind fixture") }
        var size = socklen_t(MemoryLayout<sockaddr_in>.size)
        _ = withUnsafeMutablePointer(to: &address) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { getsockname(descriptor, $0, &size) } }
        listener = descriptor; url = "http://127.0.0.1:\(UInt16(bigEndian: address.sin_port))"
    }
    func serve(count: Int, crossOrigin: String? = nil) throws -> [String] {
        var requests: [String] = []
        for _ in 0..<count {
            var descriptor = pollfd(fd: listener, events: Int16(POLLIN), revents: 0)
            guard poll(&descriptor, 1, 5000) > 0 else { throw ToolError("Fixture accept timed out") }
            let client = accept(listener, nil, nil); guard client >= 0 else { throw ToolError("Fixture accept failed") }
            defer { close(client) }
            var timeout = timeval(tv_sec: 3, tv_usec: 0); var noSignal: Int32 = 1
            setsockopt(client, SOL_SOCKET, SO_RCVTIMEO, &timeout, socklen_t(MemoryLayout<timeval>.size))
            setsockopt(client, SOL_SOCKET, SO_NOSIGPIPE, &noSignal, socklen_t(MemoryLayout<Int32>.size))
            var data = Data(), buffer = [UInt8](repeating: 0, count: 4096)
            while data.count < 1024 * 1024 {
                let received = read(client, &buffer, buffer.count)
                guard received > 0 else { throw ToolError("Fixture read failed") }
                data.append(contentsOf: buffer.prefix(received))
                if let separator = data.range(of: Data("\r\n\r\n".utf8)) {
                    let headers = String(decoding: data[..<separator.lowerBound], as: UTF8.self)
                    let length = headers.components(separatedBy: "\r\n").first { $0.lowercased().hasPrefix("content-length:") }.flatMap { Int($0.dropFirst(15).trimmingCharacters(in: .whitespaces)) } ?? 0
                    if data.count - separator.upperBound >= length { break }
                }
            }
            let request = String(decoding: data, as: UTF8.self); requests.append(request)
            let cross = request.hasPrefix("GET /cross ")
            let postRedirect = request.hasPrefix("POST /redirect ")
            let redirect = request.hasPrefix("GET /redirect ") || cross || postRedirect
            let body = redirect ? Data() : data
            let code = postRedirect ? "307 Temporary Redirect" : redirect ? "302 Found" : "200 OK"
            let location = cross ? (crossOrigin ?? "/echo") : "/echo"
            let header = "HTTP/1.1 \(code)\r\nContent-Type: text/plain\r\nContent-Length: \(body.count)\r\nConnection: close\r\n" + (redirect ? "Location: \(location)\r\nSet-Cookie: session=native; Path=/; HttpOnly\r\n" : "") + "\r\n"
            let payload = Data(header.utf8) + body
            try payload.withUnsafeBytes { bytes in
                var sent = 0
                while sent < bytes.count { let n = write(client, bytes.baseAddress!.advanced(by: sent), bytes.count - sent); guard n > 0 else { throw ToolError("Fixture write failed") }; sent += n }
            }
        }
        return requests
    }
}


private struct FixtureNativeCredentials: NativeCredentialStorage {
    let reference: NativeCredentialReference
    let value: String
    func read(_ ref: NativeCredentialReference) throws -> String? { ref == reference ? value : nil }
    func save(_ value: String, for reference: NativeCredentialReference) throws { throw ToolError("Read-only synthetic credential") }
    func delete(_ reference: NativeCredentialReference) throws { throw ToolError("Read-only synthetic credential") }
}
