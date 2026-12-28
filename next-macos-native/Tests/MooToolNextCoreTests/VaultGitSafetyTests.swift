import Foundation
import XCTest
@testable import MooToolNextCore

final class VaultGitSafetyTests:XCTestCase{
    private func fixture() throws -> (URL,URL,VaultGitService) {
        let root=FileManager.default.temporaryDirectory.appendingPathComponent("MooToolVaultGitTest-"+UUID().uuidString,isDirectory:true)
        let repo=root.appendingPathComponent("repo",isDirectory:true)
        try FileManager.default.createDirectory(at:repo,withIntermediateDirectories:true)
        let service=VaultGitService(rootDirectory:repo)
        return(root,repo,service)
    }
    func testLargeBlobAndBinaryPreview()throws{
        let (root,repo,service)=try fixture()
        defer{try? FileManager.default.removeItem(at:root)}
        let before=String(repeating:"A Unicode 文 line\n",count:12000)
        let after=before+"tail"
        let file=repo.appendingPathComponent("note.md")
        try Data(before.utf8).write(to:file)
        XCTAssertTrue(try service.perform(.init(action:.initRepo)).success)
        try Data(after.utf8).write(to:file)
        let diff=try XCTUnwrap(service.diff(path:"note.md").files.first)
        XCTAssertEqual(diff.before,before);XCTAssertEqual(diff.after,after)
        try Data([0xff,0xfe,0xfd]).write(to:file)
        let binary=try XCTUnwrap(service.diff(path:"note.md").files.first)
        XCTAssertEqual(binary.kind,"binary");XCTAssertEqual(binary.after,"")
        try Data(repeating:65,count:512*1024+1).write(to:file)
        let large=try XCTUnwrap(service.diff(path:"note.md").files.first)
        XCTAssertEqual(large.kind,"too-large")
    }
    func testExternalSymbolicLinkAndTraversalAreNotRead()throws{
        let (root,repo,service)=try fixture()
        defer{try? FileManager.default.removeItem(at:root)}
        XCTAssertTrue(try service.perform(.init(action:.initRepo)).success)
        let external=root.appendingPathComponent("outside.md")
        try Data("synthetic outside bytes".utf8).write(to:external)
        let link=repo.appendingPathComponent("linked.md")
        try FileManager.default.createSymbolicLink(at:link,withDestinationURL:external)
        let diff=try XCTUnwrap(service.diff(path:"linked.md").files.first)
        XCTAssertEqual(diff.after,"")
        XCTAssertFalse(diff.before.contains("synthetic outside bytes"))
        XCTAssertThrowsError(try service.perform(.init(action:.discard,path:"sub\\..\\outside.md")))
        XCTAssertEqual(try String(contentsOf:external,encoding:.utf8),"synthetic outside bytes")
    }
    func testStagedRenameReturnsDestinationAndOriginal()throws{
        let (root,repo,service)=try fixture()
        defer{try? FileManager.default.removeItem(at:root)}
        try Data("rename fixture".utf8).write(to:repo.appendingPathComponent("old.md"))
        XCTAssertTrue(try service.perform(.init(action:.initRepo)).success)
        let process=Process();process.executableURL=URL(fileURLWithPath:"/usr/bin/git");process.currentDirectoryURL=repo
        process.arguments=["mv","old.md","new.md"];try process.run();process.waitUntilExit()
        XCTAssertEqual(process.terminationStatus,0)
        let renamed=try XCTUnwrap(service.status().changes.first(where:{$0.status.contains("R")}))
        XCTAssertEqual(renamed.path,"new.md");XCTAssertEqual(renamed.originalPath,"old.md")
        let diff=try XCTUnwrap(service.diff(path:"new.md").files.first)
        XCTAssertEqual(diff.before,"rename fixture");XCTAssertEqual(diff.after,"rename fixture")
    }
}
