import Foundation
import XCTest
@testable import MooToolNextCore

final class VaultMirrorSafetyTests: XCTestCase {
    private func workspace() throws -> URL {
        let url=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString,isDirectory:true)
        try FileManager.default.createDirectory(at:url,withIntermediateDirectories:true)
        return url
    }
    func testOnlyPreviouslyOwnedUnchangedFilesCanBeRemoved() throws {
        let root=try workspace()
        var vault=DocumentVault()
        let id=try vault.createDocument(toolID:"json",name:"a.json",content:"original",parent:nil)
        try VaultFilesystemSync.sync(vault:vault,workspace:root)
        let managed=try XCTUnwrap(VaultFilesystemSync.entryURL(entryID:id,vault:vault,workspace:root))
        let unknown=VaultFilesystemSync.root(toolID:"json",workspace:root).appendingPathComponent("extra.json")
        try Data("outside".utf8).write(to:unknown)
        let baseline=["json":VaultFilesystemSync.baseline(for:"json",vault:vault)]
        try VaultFilesystemSync.sync(vault:vault,workspace:root,previous:baseline)
        XCTAssertEqual(try String(contentsOf:unknown,encoding:.utf8),"outside")
        _=vault.delete(id)
        try VaultFilesystemSync.sync(vault:vault,workspace:root,previous:baseline)
        XCTAssertFalse(FileManager.default.fileExists(atPath:managed.path))
        XCTAssertEqual(try String(contentsOf:unknown,encoding:.utf8),"outside")
    }
    func testExternalChangesNotOverwrittenOrPruned()throws{
        let root=try workspace()
        var vault=DocumentVault()
        let id=try vault.createDocument(toolID:"json",name:"a.json",content:"before",parent:nil)
        try VaultFilesystemSync.sync(vault:vault,workspace:root)
        let file=try XCTUnwrap(VaultFilesystemSync.entryURL(entryID:id,vault:vault,workspace:root))
        let baseline=["json":VaultFilesystemSync.baseline(for:"json",vault:vault)]
        try Data("external".utf8).write(to:file)
        vault.documents[0].content="local"
        XCTAssertThrowsError(try VaultFilesystemSync.sync(vault:vault,workspace:root,previous:baseline))
        XCTAssertEqual(try String(contentsOf:file,encoding:.utf8),"external")
        _=vault.delete(id)
        XCTAssertThrowsError(try VaultFilesystemSync.sync(vault:vault,workspace:root,previous:baseline))
        XCTAssertEqual(try String(contentsOf:file,encoding:.utf8),"external")
    }
    func testSymlinkIsNeverFollowedOrDeleted()throws{
        let root=try workspace()
        let base=VaultFilesystemSync.root(toolID:"json",workspace:root)
        try FileManager.default.createDirectory(at:base,withIntermediateDirectories:true)
        let outside=root.appendingPathComponent("outside.txt")
        try Data("outside".utf8).write(to:outside)
        let link=base.appendingPathComponent("linked.json")
        try FileManager.default.createSymbolicLink(at:link,withDestinationURL:outside)
        var vault=DocumentVault()
        try VaultFilesystemSync.sync(vault:vault,workspace:root)
        XCTAssertEqual(try String(contentsOf:outside,encoding:.utf8),"outside")
        XCTAssertEqual(try FileManager.default.attributesOfItem(atPath:link.path)[.type] as? FileAttributeType,.typeSymbolicLink)
        _=try vault.createDocument(toolID:"json",name:"linked.json",content:"bad overwrite",parent:nil)
        XCTAssertThrowsError(try VaultFilesystemSync.sync(vault:vault,workspace:root))
        XCTAssertEqual(try String(contentsOf:outside,encoding:.utf8),"outside")
    }
    func testCaseOnlyRenameDoesNotRemoveFile()throws{
        let root=try workspace()
        var vault=DocumentVault()
        let id=try vault.createDocument(toolID:"json",name:"sample.json",content:"preserve",parent:nil)
        try VaultFilesystemSync.sync(vault:vault,workspace:root)
        let before=["json":VaultFilesystemSync.baseline(for:"json",vault:vault)]
        try vault.rename(id,to:"Sample.json")
        try VaultFilesystemSync.sync(vault:vault,workspace:root,previous:before)
        let url=try XCTUnwrap(VaultFilesystemSync.entryURL(entryID:id,vault:vault,workspace:root))
        XCTAssertEqual(try String(contentsOf:url,encoding:.utf8),"preserve")
    }
}
