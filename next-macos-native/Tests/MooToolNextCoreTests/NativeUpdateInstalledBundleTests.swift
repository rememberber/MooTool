import XCTest
import Foundation
import CryptoKit
@testable import MooToolNextCore

final class NativeUpdateInstalledBundleTests:XCTestCase{
    func testActualOldSealedBundleAndExactHelperCopy()throws{
        guard let fixture=ProcessInfo.processInfo.environment["MOOTOOL_NATIVE_OLD_APP_FIXTURE"]else{throw XCTSkip("Explicit sealed synthetic old bundle required")}
        let root=URL(fileURLWithPath:"/private/tmp",isDirectory:true).appendingPathComponent("native-old-bundle-"+UUID().uuidString,isDirectory:true)
        try FileManager.default.createDirectory(at:root,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700]);defer{try? FileManager.default.removeItem(at:root)}
        let app=root.appendingPathComponent("Old Native.app",isDirectory:true)
        try FileManager.default.copyItem(at:URL(fileURLWithPath:fixture),to:app)
        let old=try NativeUpdateInstalledBundle.inspect(app:app,version:.init("0.13.0"))
        let helper=try old.stageOldHelper()
        XCTAssertEqual(try old.verifyStagedHelper(leaf:helper.directory.lastPathComponent,expectedSHA256:helper.sha256),helper.executable)
        XCTAssertThrowsError(try old.verifyStagedHelper(leaf:helper.directory.lastPathComponent,expectedSHA256:String(repeating:"0",count:64)))
        XCTAssertThrowsError(try old.verifyStagedHelper(leaf:"../foreign",expectedSHA256:helper.sha256))
        XCTAssertEqual(helper.directory.deletingLastPathComponent(),root)
        let original=try Data(contentsOf:old.worker),copy=try Data(contentsOf:helper.executable)
        XCTAssertEqual(original,copy);XCTAssertEqual(helper.sha256,SHA256.hash(data:copy).map{String(format:"%02x",$0)}.joined())
        XCTAssertThrowsError(try NativeUpdateInstalledBundle.inspect(app:app,version:.init("0.14.0")))
        let link=root.appendingPathComponent("Linked.app");try FileManager.default.createSymbolicLink(at:link,withDestinationURL:app)
        XCTAssertThrowsError(try NativeUpdateInstalledBundle.inspect(app:link,version:.init("0.13.0")))
        // Tampered old bundle must never be used to stage another helper.
        let plist=app.appendingPathComponent("Contents/Info.plist");try Data("broken".utf8).write(to:plist)
        XCTAssertThrowsError(try old.stageOldHelper())
    }
}
