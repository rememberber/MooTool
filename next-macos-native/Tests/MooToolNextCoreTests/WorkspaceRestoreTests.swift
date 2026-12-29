import XCTest
import Foundation
@testable import MooToolNextCore

final class WorkspaceRestoreTests:XCTestCase {
    func testRestoreRetainsCompleteOriginalAndStableLock()throws{
        let parent=FileManager.default.temporaryDirectory.appendingPathComponent("native-restore-"+UUID().uuidString)
        let root=parent.appendingPathComponent("profile")
        defer{try? FileManager.default.removeItem(at:parent)}
        var lease:WorkspaceLease?=try WorkspaceLease(directory:root)
        let repo=WorkspaceRepository(directory:root)
        var original=WorkspaceSnapshot();original.selectedTool="json"
        original.documents=[SavedDocument(toolID:"quickNote",title:"Original",content:"original bytes")]
        try repo.save(original);let bytes=try Data(contentsOf:repo.file)
        let extra=root.appendingPathComponent("unexported.txt");try Data("retain independent file".utf8).write(to:extra)
        var incoming=WorkspaceSnapshot();incoming.selectedTool="quickNote"
        incoming.documents=[SavedDocument(toolID:"quickNote",title:"Restored",content:"restored text")]
        let pending=try WorkspaceRestore.prepare(incoming,lease:try XCTUnwrap(lease))
        XCTAssertEqual(try Data(contentsOf:repo.file),bytes)
        XCTAssertEqual(try Data(contentsOf:extra),Data("retain independent file".utf8))
        try WorkspaceRestore.commit(pending,lease:try XCTUnwrap(lease))
        XCTAssertEqual(try repo.load(),incoming)
        XCTAssertEqual(try Data(contentsOf:pending.retainedOriginalURL.appendingPathComponent("workspace.json")),bytes)
        XCTAssertEqual(try Data(contentsOf:pending.retainedOriginalURL.appendingPathComponent("unexported.txt")),Data("retain independent file".utf8))
        XCTAssertTrue(FileManager.default.fileExists(atPath:pending.journalURL.path))
        XCTAssertFalse(try XCTUnwrap(lease).isCurrent())
        XCTAssertThrowsError(try WorkspaceLease(directory:root))
        lease=nil
        let newLease=try WorkspaceLease(directory:root)
        XCTAssertTrue(newLease.isCurrent());XCTAssertEqual(try repo.load(),incoming)
    }
    func testTamperedOrInvalidCandidateNeverChangesOriginal()throws{
        let parent=FileManager.default.temporaryDirectory.appendingPathComponent("native-restore-"+UUID().uuidString)
        let root=parent.appendingPathComponent("profile")
        defer{try? FileManager.default.removeItem(at:parent)}
        let lease=try WorkspaceLease(directory:root),repo=WorkspaceRepository(directory:root)
        var original=WorkspaceSnapshot();original.selectedTool="json";try repo.save(original)
        let bytes=try Data(contentsOf:repo.file)
        var invalid=WorkspaceSnapshot();invalid.product="other-product"
        XCTAssertThrowsError(try WorkspaceRestore.prepare(invalid,lease:lease))
        let pending=try WorkspaceRestore.prepare(WorkspaceSnapshot(),lease:lease)
        var changed=WorkspaceSnapshot();changed.selectedTool="quickNote"
        try WorkspaceRepository(directory:pending.retainedOriginalURL).save(changed)
        XCTAssertThrowsError(try WorkspaceRestore.commit(pending,lease:lease))
        XCTAssertEqual(try Data(contentsOf:repo.file),bytes);XCTAssertTrue(lease.isCurrent())
        XCTAssertFalse(FileManager.default.fileExists(atPath:pending.journalURL.path))
        let another=try WorkspaceRestore.prepare(WorkspaceSnapshot(),lease:lease)
        try Data("unrecognized file".utf8).write(to:another.retainedOriginalURL.appendingPathComponent("unexpected"))
        XCTAssertThrowsError(try WorkspaceRestore.commit(another,lease:lease))
        XCTAssertEqual(try Data(contentsOf:repo.file),bytes)
        let linked=try WorkspaceRestore.prepare(WorkspaceSnapshot(),lease:lease)
        try FileManager.default.createSymbolicLink(at:linked.retainedOriginalURL.appendingPathComponent("link"),withDestinationURL:repo.file)
        XCTAssertThrowsError(try WorkspaceRestore.commit(linked,lease:lease))
        XCTAssertEqual(try Data(contentsOf:repo.file),bytes)
    }
}
