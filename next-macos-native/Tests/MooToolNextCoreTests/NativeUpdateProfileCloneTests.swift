import XCTest
import Foundation
@testable import MooToolNextCore

final class NativeUpdateProfileCloneTests:XCTestCase{
    func testExactProfileCloneIncludesUnknownAndExecutableBits()throws{
        let parent=FileManager.default.temporaryDirectory.appendingPathComponent("native-profile-clone-"+UUID().uuidString)
        let profile=parent.appendingPathComponent("profile")
        defer{try? FileManager.default.removeItem(at:parent)}
        let lease=try WorkspaceLease(directory:profile)
        let nested=profile.appendingPathComponent("unknown/nested",isDirectory:true)
        try FileManager.default.createDirectory(at:nested,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
        for (relative,bytes) in [("workspace.json",Data("{fixture}".utf8)),("unknown/nested/attachment.bin",Data([0,1,255,14])),("empty",Data())]{
            try bytes.write(to:profile.appendingPathComponent(relative))
        }
        let runnable=nested.appendingPathComponent("local-fixture")
        try Data("not executable by app".utf8).write(to:runnable)
        try FileManager.default.setAttributes([.posixPermissions:0o700],ofItemAtPath:runnable.path)
        let result=try NativeUpdateProfileClone.prepare(lease:lease)
        try NativeUpdateProfileClone.validate(result,lease:lease)
        let second=try NativeUpdateProfileClone.prepare(lease:lease)
        try NativeUpdateProfileClone.validate(second,lease:lease)
        XCTAssertEqual(try Data(contentsOf:result.candidate.appendingPathComponent("unknown/nested/attachment.bin")),Data([0,1,255,14]))
        XCTAssertEqual((try FileManager.default.attributesOfItem(atPath:result.candidate.appendingPathComponent("unknown/nested/local-fixture").path)[.posixPermissions] as? NSNumber)?.intValue,0o700)
        try Data("changed after snapshot".utf8).write(to:profile.appendingPathComponent("workspace.json"))
        XCTAssertThrowsError(try NativeUpdateProfileClone.validate(result,lease:lease))
        XCTAssertEqual(try String(contentsOf:result.candidate.appendingPathComponent("workspace.json"),encoding:.utf8),"{fixture}")
    }
    func testLinksRejectOriginalUntouched()throws{
        let parent=FileManager.default.temporaryDirectory.appendingPathComponent("native-profile-clone-"+UUID().uuidString)
        let profile=parent.appendingPathComponent("profile")
        defer{try? FileManager.default.removeItem(at:parent)}
        let lease=try WorkspaceLease(directory:profile),file=profile.appendingPathComponent("note")
        try Data("untouched".utf8).write(to:file)
        let link=profile.appendingPathComponent("link")
        try FileManager.default.createSymbolicLink(at:link,withDestinationURL:file)
        XCTAssertThrowsError(try NativeUpdateProfileClone.prepare(lease:lease))
        XCTAssertEqual(try String(contentsOf:file,encoding:.utf8),"untouched")
    }
}
